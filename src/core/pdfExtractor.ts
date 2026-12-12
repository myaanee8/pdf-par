import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy, PDFPageProxy, PageViewport, RenderTask } from 'pdfjs-dist';
import type { TextItem, TextMarkedContent } from 'pdfjs-dist/types/src/display/api';
import type { PageRecord, TextSpanBox } from './types';
import { deriveInitialReviewStatus, makePageId } from './review';

function resolveLocalAssetUrl(relativePath: string): string {
  if (typeof window === 'undefined') {
    return relativePath;
  }
  return new URL(relativePath, window.location.href).href;
}

let workerConfigured = false;
export function ensurePdfWorkerConfigured(): void {
  if (workerConfigured) return;
  pdfjsLib.GlobalWorkerOptions.workerSrc = resolveLocalAssetUrl('./vendor/pdfjs/pdf.worker.min.mjs');
  workerConfigured = true;
}

export class PdfPasswordError extends Error {
  readonly code: 'NEED_PASSWORD' | 'INCORRECT_PASSWORD';

  constructor(code: 'NEED_PASSWORD' | 'INCORRECT_PASSWORD') {
    super(
      code === 'INCORRECT_PASSWORD'
        ? 'The password provided for this PDF is incorrect.'
        : 'This PDF is password-protected. Enter the password to open it.'
    );
    this.name = 'PdfPasswordError';
    this.code = code;
  }
}

export async function openPdfDocument(
  buffer: ArrayBuffer,
  password?: string
): Promise<PDFDocumentProxy> {
  ensurePdfWorkerConfigured();

  // Pass a fresh copy because PDF.js transfers the underlying TypedArray buffer to its worker.
  const dataCopy = new Uint8Array(buffer.slice(0));

  const loadingTask = pdfjsLib.getDocument({
    data: dataCopy,
    password: password || undefined,
    cMapUrl: resolveLocalAssetUrl('./vendor/pdfjs/cmaps/'),
    cMapPacked: true,
    iccUrl: resolveLocalAssetUrl('./vendor/pdfjs/iccs/'),
    standardFontDataUrl: resolveLocalAssetUrl('./vendor/pdfjs/standard_fonts/'),
    wasmUrl: resolveLocalAssetUrl('./vendor/pdfjs/wasm/'),
    useSystemFonts: true,
  });

  loadingTask.onPassword = (_updateCallback: (password: string) => void, reason: number) => {
    const code = reason === 2 ? 'INCORRECT_PASSWORD' : 'NEED_PASSWORD';
    loadingTask.destroy().catch(() => {});
    throw new PdfPasswordError(code);
  };

  try {
    return await loadingTask.promise;
  } catch (err: unknown) {
    if (err instanceof PdfPasswordError) {
      throw err;
    }
    const maybeErr = err as { name?: string; code?: number; message?: string };
    if (maybeErr?.name === 'PasswordException') {
      const code = maybeErr.code === 2 ? 'INCORRECT_PASSWORD' : 'NEED_PASSWORD';
      throw new PdfPasswordError(code);
    }
    throw err;
  }
}

function isTextItem(item: TextItem | TextMarkedContent): item is TextItem {
  return typeof (item as TextItem).str === 'string';
}

interface PositionedSpan {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  hasEOL: boolean;
}

function stripInvisiblePdfArtifacts(str: string): string {
  return str.replace(/[\u00AD\u200B\u200C\u200D\uFEFF]/g, '');
}

/**
 * Reconstructs approximate reading order and table-like horizontal gaps from PDF.js TextContent items.
 * Preserves explicit whitespace spans without accidentally inserting spaces inside single words
 * split across font/kerning fragments.
 */
export function assembleReadingOrderText(items: Array<TextItem | TextMarkedContent>): string {
  const spans: PositionedSpan[] = [];
  for (const item of items) {
    if (!isTextItem(item)) continue;
    const cleanedStr = stripInvisiblePdfArtifacts(item.str);
    if (!cleanedStr && !item.hasEOL) continue;
    const tx = item.transform;
    const x = tx[4] ?? 0;
    const y = tx[5] ?? 0;
    const fontHeight = Math.abs(tx[3] ?? 0) || Math.abs(item.height) || 10;
    spans.push({
      str: cleanedStr,
      x,
      y,
      width: item.width || 0,
      height: fontHeight,
      hasEOL: Boolean(item.hasEOL),
    });
  }

  if (spans.length === 0) return '';

  const sortedByY = [...spans].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { avgY: number; avgHeight: number; spans: PositionedSpan[] }[] = [];

  for (const span of sortedByY) {
    if (!span.str && !span.hasEOL) continue;
    const tolerance = Math.max(3, span.height * 0.45);
    const existingLine = lines.find((line) => Math.abs(line.avgY - span.y) <= tolerance);
    if (existingLine) {
      existingLine.spans.push(span);
      const count = existingLine.spans.length;
      existingLine.avgY = (existingLine.avgY * (count - 1) + span.y) / count;
    } else {
      lines.push({ avgY: span.y, avgHeight: span.height, spans: [span] });
    }
  }

  lines.sort((a, b) => b.avgY - a.avgY);

  const outputLines: string[] = [];
  let prevLineY: number | null = null;

  for (const line of lines) {
    line.spans.sort((a, b) => a.x - b.x);

    if (prevLineY !== null) {
      const verticalGap = prevLineY - line.avgY;
      if (verticalGap > line.avgHeight * 1.95) {
        outputLines.push('');
      }
    }

    let lineText = '';
    let prevRightX: number | null = null;
    let pendingExplicitSpace = false;

    for (const span of line.spans) {
      const raw = span.str;
      if (!raw) continue;

      if (raw.trim().length === 0) {
        if (lineText.length > 0) {
          pendingExplicitSpace = true;
        }
        continue;
      }

      if (prevRightX !== null) {
        const gap = span.x - prevRightX;
        const spaceWidth = Math.max(2.0, span.height * 0.30);
        if (gap > span.height * 1.35) {
          lineText += '  \t  ';
        } else if (
          (pendingExplicitSpace || gap > spaceWidth) &&
          !lineText.endsWith(' ') &&
          !/^\s/.test(raw)
        ) {
          lineText += ' ';
        }
      }

      pendingExplicitSpace = false;
      lineText += raw;
      prevRightX = span.x + span.width;
    }

    const trimmedEnd = lineText.replace(/[ \t]+$/g, '');
    if (trimmedEnd.length > 0) {
      outputLines.push(trimmedEnd);
      prevLineY = line.avgY;
    }
  }

  return outputLines.join('\n').trim();
}

export function extractNormalizedSpanBoxes(
  items: Array<TextItem | TextMarkedContent>,
  viewport: PageViewport
): { spans: TextSpanBox[]; reliable: boolean } {
  if (viewport.width <= 0 || viewport.height <= 0) {
    return { spans: [], reliable: false };
  }

  const spans: TextSpanBox[] = [];
  let rotatedCount = 0;

  for (const item of items) {
    if (!isTextItem(item) || !item.str.trim()) continue;
    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    const skewA = Math.abs(tx[1] ?? 0);
    const skewB = Math.abs(tx[2] ?? 0);
    if (skewA > 0.35 || skewB > 0.35) {
      rotatedCount += 1;
    }

    const fontHeight = Math.max(4, Math.hypot(tx[2] ?? 0, tx[3] ?? 0) || item.height || 10);
    const boxWidth = Math.max(2, (item.width || fontHeight * 0.5) * viewport.scale);
    const xPx = tx[4] ?? 0;
    const yTopPx = (tx[5] ?? 0) - fontHeight * 0.85;

    const x = Math.max(0, Math.min(1, xPx / viewport.width));
    const y = Math.max(0, Math.min(1, yTopPx / viewport.height));
    const width = Math.max(0.002, Math.min(1 - x, boxWidth / viewport.width));
    const height = Math.max(0.004, Math.min(1 - y, (fontHeight * 1.15) / viewport.height));

    spans.push({
      text: item.str,
      x,
      y,
      width,
      height,
    });
  }

  const reliable = spans.length > 0 && rotatedCount <= spans.length * 0.25;
  return { spans, reliable };
}

export function detectLikelyScannedHeuristic(nativeText: string): boolean {
  const nonWhitespaceCount = nativeText.replace(/\s+/g, '').length;
  return nonWhitespaceCount < 40;
}

export function detectTableLikeLinesHeuristic(text: string): boolean {
  const lines = text.split(/\r?\n/);
  let tabularLineCount = 0;
  for (const line of lines) {
    if (line.includes('\t') || /\S+\s{3,}\S+/.test(line)) {
      tabularLineCount += 1;
      if (tabularLineCount >= 2) return true;
    }
  }
  return false;
}

export function detectDenseLayoutHeuristic(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  const lines = trimmed.split(/\r?\n/);
  return trimmed.length >= 3500 || lines.length >= 70;
}

async function inspectPageVisualContent(page: PDFPageProxy): Promise<{
  hasSubstantialVisuals: boolean;
  visualStats: { imageOps: number; vectorOps: number };
}> {
  try {
    const opList = await page.getOperatorList();
    const { OPS } = pdfjsLib;
    let imageOps = 0;
    let vectorOps = 0;

    for (const fn of opList.fnArray) {
      if (
        fn === OPS.paintImageXObject ||
        fn === OPS.paintInlineImageXObject ||
        fn === OPS.paintImageXObjectRepeat ||
        fn === OPS.paintImageMaskXObject
      ) {
        imageOps += 1;
      } else if (
        fn === OPS.constructPath ||
        fn === OPS.shadingFill ||
        fn === OPS.paintFormXObjectBegin
      ) {
        vectorOps += 1;
      }
    }

    return {
      hasSubstantialVisuals: imageOps >= 1 || vectorOps >= 40,
      visualStats: { imageOps, vectorOps },
    };
  } catch {
    return {
      hasSubstantialVisuals: false,
      visualStats: { imageOps: 0, vectorOps: 0 },
    };
  }
}

export async function extractAllPagesText(
  pdfDoc: PDFDocumentProxy,
  options: {
    documentId: string;
    sourceDocument: string;
    signal?: AbortSignal;
    onPageUpdate: (page: PageRecord) => void;
  }
): Promise<void> {
  const { documentId, sourceDocument, signal, onPageUpdate } = options;
  const total = pdfDoc.numPages;

  for (let pageNumber = 1; pageNumber <= total; pageNumber++) {
    if (signal?.aborted) return;

    const id = makePageId(documentId, pageNumber);
    let page: PDFPageProxy | null = null;
    try {
      page = await pdfDoc.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      onPageUpdate({
        id,
        documentId,
        sourceDocument,
        pageNumber,
        width: viewport.width,
        height: viewport.height,
        extractionStatus: 'processing',
        nativeText: '',
        ocrText: '',
        ocrStatus: 'idle',
        activeSource: 'native',
        likelyScanned: false,
        hasTableLikeLines: false,
        isDenseLayout: false,
        hasSubstantialVisuals: false,
        reviewStatus: 'unreviewed',
        selected: true,
      });

      const textContent = await page.getTextContent();
      if (signal?.aborted) return;

      const nativeText = assembleReadingOrderText(textContent.items);
      const { spans, reliable } = extractNormalizedSpanBoxes(textContent.items, viewport);
      const visualCheck = await inspectPageVisualContent(page);
      if (signal?.aborted) return;

      const likelyScanned = detectLikelyScannedHeuristic(nativeText);
      const hasTableLikeLines = detectTableLikeLinesHeuristic(nativeText);
      const isDenseLayout = detectDenseLayoutHeuristic(nativeText);

      const baseRecord: PageRecord = {
        id,
        documentId,
        sourceDocument,
        pageNumber,
        width: viewport.width,
        height: viewport.height,
        extractionStatus: 'done',
        nativeText,
        ocrText: '',
        ocrStatus: 'idle',
        activeSource: 'native',
        textSpans: spans,
        coordinatesReliable: reliable,
        likelyScanned,
        hasTableLikeLines,
        isDenseLayout,
        hasSubstantialVisuals: visualCheck.hasSubstantialVisuals,
        visualStats: visualCheck.visualStats,
        reviewStatus: 'unreviewed',
        selected: true,
      };
      baseRecord.reviewStatus = deriveInitialReviewStatus(baseRecord);

      onPageUpdate(baseRecord);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to extract page text.';
      onPageUpdate({
        id,
        documentId,
        sourceDocument,
        pageNumber,
        width: 612,
        height: 792,
        extractionStatus: 'error',
        extractionError: message,
        nativeText: '',
        ocrText: '',
        ocrStatus: 'idle',
        activeSource: 'native',
        likelyScanned: true,
        hasTableLikeLines: false,
        isDenseLayout: false,
        hasSubstantialVisuals: false,
        reviewStatus: 'needs_review',
        selected: true,
      });
    } finally {
      if (page) {
        page.cleanup();
      }
    }

    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

export interface RenderedPageResult {
  canvasWidth: number;
  canvasHeight: number;
  cssWidth: number;
  cssHeight: number;
}

export async function renderPdfPageToCanvas(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  canvas: HTMLCanvasElement,
  scale: number,
  activeRenderTaskRef: { current: RenderTask | null }
): Promise<RenderedPageResult> {
  if (activeRenderTaskRef.current) {
    try {
      activeRenderTaskRef.current.cancel();
    } catch {
      // Ignore cancellation errors on stale render tasks
    }
    activeRenderTaskRef.current = null;
  }

  const page = await pdfDoc.getPage(pageNumber);
  try {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const viewport = page.getViewport({ scale });
    const renderViewport = page.getViewport({ scale: scale * dpr });

    canvas.width = Math.floor(renderViewport.width);
    canvas.height = Math.floor(renderViewport.height);
    canvas.style.width = `${Math.floor(viewport.width)}px`;
    canvas.style.height = `${Math.floor(viewport.height)}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize 2D canvas context.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const renderTask = page.render({
      canvasContext: ctx,
      canvas,
      viewport: renderViewport,
    });
    activeRenderTaskRef.current = renderTask;

    await renderTask.promise;
    activeRenderTaskRef.current = null;

    return {
      canvasWidth: canvas.width,
      canvasHeight: canvas.height,
      cssWidth: Math.floor(viewport.width),
      cssHeight: Math.floor(viewport.height),
    };
  } finally {
    page.cleanup();
  }
}

export async function renderPdfPageToOffscreenCanvas(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number,
  scale = 2.0
): Promise<HTMLCanvasElement> {
  const page = await pdfDoc.getPage(pageNumber);
  try {
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.floor(viewport.width);
    canvas.height = Math.floor(viewport.height);

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Could not initialize offscreen canvas context for OCR.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvasContext: ctx,
      canvas,
      viewport,
    }).promise;

    return canvas;
  } finally {
    page.cleanup();
  }
}
