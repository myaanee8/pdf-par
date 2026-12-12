import type { PDFDocumentProxy } from 'pdfjs-dist';
import { renderPdfPageToOffscreenCanvas } from './pdfExtractor';

export interface CustomTrainedData {
  code: string;
  data: Uint8Array;
  filename: string;
}

export interface OcrProgressUpdate {
  pageNumber: number;
  currentIndex: number;
  totalPages: number;
  status: string;
  progress: number;
}

export interface OcrPageResult {
  pageNumber: number;
  text: string;
  confidence: number;
}

function resolveLocalAssetUrl(relativePath: string): string {
  if (typeof window === 'undefined') {
    return relativePath;
  }
  return new URL(relativePath, window.location.href).href;
}

export function extractLanguageCodeFromFilename(filename: string): string {
  const base = filename.replace(/\.(traineddata\.gz|traineddata)$/i, '').trim();
  return base || 'custom';
}

export async function runLocalOcrOnPages(
  pdfDoc: PDFDocumentProxy,
  pageNumbers: number[],
  options: {
    language: string;
    customLangData?: CustomTrainedData | null;
    signal: AbortSignal;
    onProgress: (update: OcrProgressUpdate) => void;
    onPageComplete: (result: OcrPageResult) => void;
    onPageError: (pageNumber: number, message: string) => void;
  }
): Promise<void> {
  const { language, customLangData, signal, onProgress, onPageComplete, onPageError } = options;
  if (pageNumbers.length === 0 || signal.aborted) return;

  // Lazy-load Tesseract.js only when OCR is explicitly requested by the user.
  const tesseractModule = await import('tesseract.js');
  const { createWorker, OEM } = tesseractModule;

  if (signal.aborted) return;

  let activePageNumber = pageNumbers[0];
  let activeIndex = 0;

  const langArg =
    customLangData && customLangData.code === language
      ? [{ code: customLangData.code, data: new Uint8Array(customLangData.data) }]
      : language.trim() || 'eng';

  const worker = await createWorker(langArg, OEM.LSTM_ONLY, {
    workerPath: resolveLocalAssetUrl('./vendor/tesseract/worker.min.js'),
    corePath: resolveLocalAssetUrl('./vendor/tesseract/core'),
    langPath: resolveLocalAssetUrl('./vendor/tesseract/lang'),
    workerBlobURL: false,
    gzip: true,
    cacheMethod: customLangData ? 'none' : 'write',
    logger: (msg) => {
      if (signal.aborted) return;
      onProgress({
        pageNumber: activePageNumber,
        currentIndex: activeIndex,
        totalPages: pageNumbers.length,
        status: msg.status || 'Processing OCR',
        progress: typeof msg.progress === 'number' ? msg.progress : 0,
      });
    },
    errorHandler: () => {
      // Handled by per-page try/catch and worker termination
    },
  });

  const handleAbort = () => {
    worker.terminate().catch(() => {});
  };
  signal.addEventListener('abort', handleAbort, { once: true });

  try {
    for (let i = 0; i < pageNumbers.length; i++) {
      if (signal.aborted) break;

      const pageNumber = pageNumbers[i];
      activePageNumber = pageNumber;
      activeIndex = i;

      onProgress({
        pageNumber,
        currentIndex: i,
        totalPages: pageNumbers.length,
        status: 'Rendering page for local OCR',
        progress: 0,
      });

      let offscreenCanvas: HTMLCanvasElement | null = null;
      try {
        offscreenCanvas = await renderPdfPageToOffscreenCanvas(pdfDoc, pageNumber, 2.0);
        if (signal.aborted) break;

        const result = await worker.recognize(offscreenCanvas);
        if (signal.aborted) break;

        onPageComplete({
          pageNumber,
          text: (result.data.text || '').trim(),
          confidence: Math.round(result.data.confidence || 0),
        });
      } catch (err: unknown) {
        if (signal.aborted) break;
        const rawMsg = err instanceof Error ? err.message : String(err);
        const friendlyMsg =
          rawMsg.includes('Network error') || rawMsg.includes('404')
            ? `Local language data for "${language}" was not found in ./vendor/tesseract/lang/. Load a local .traineddata.gz file or use "eng".`
            : rawMsg;
        onPageError(pageNumber, friendlyMsg);
      } finally {
        if (offscreenCanvas) {
          offscreenCanvas.width = 0;
          offscreenCanvas.height = 0;
          offscreenCanvas = null;
        }
      }
    }
  } finally {
    signal.removeEventListener('abort', handleAbort);
    await worker.terminate().catch(() => {});
  }
}
