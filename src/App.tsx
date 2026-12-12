import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import {
  AlertCircle,
  FileUp,
  Lock,
  PackageCheck,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import {
  extractAllPagesText,
  openPdfDocument,
  PdfPasswordError,
} from './core/pdfExtractor';
import { detectRepeatedLines } from './core/cleanup';
import {
  runLocalOcrOnPages,
  type CustomTrainedData,
  type OcrProgressUpdate,
} from './core/ocrEngine';
import { formatPassageCitation, isPageFlaggedForQueue, makePageId } from './core/review';
import type {
  DocumentRecord,
  HighlightTarget,
  PageRecord,
  PageReviewStatus,
  RepeatedLineCandidate,
  SavedCrop,
  TextSourceMode,
} from './core/types';
import { QualityDashboardPanel } from './components/QualityDashboardPanel';
import { PageSidebar } from './components/PageSidebar';
import { PagePreviewCropper } from './components/PagePreviewCropper';
import { PageInspectorPanel } from './components/PageInspectorPanel';
import { SearchFilterPanel } from './components/SearchFilterPanel';
import { CleanupTablesPanel } from './components/CleanupTablesPanel';
import { ExportPanel } from './components/ExportPanel';

type WorkspaceTab = 'dashboard' | 'review' | 'search' | 'cleanup' | 'export';

interface PendingEncryptedPdf {
  filename: string;
  sizeBytes: number;
  buffer: ArrayBuffer;
  incorrectAttempt: boolean;
}

function makeDocumentId(): string {
  return `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export default function App() {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pdfDocsRef = useRef<Map<string, PDFDocumentProxy>>(new Map());
  const extractionAbortsRef = useRef<Map<string, AbortController>>(new Map());
  const ocrAbortRef = useRef<AbortController | null>(null);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('dashboard');
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [pages, setPages] = useState<PageRecord[]>([]);
  const [activePageId, setActivePageId] = useState<string>('');
  const [highlightTarget, setHighlightTarget] = useState<HighlightTarget | null>(null);
  const [preparedBannerCount, setPreparedBannerCount] = useState<number | null>(null);

  const [loadingCount, setLoadingCount] = useState<number>(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);

  // Queue of password-protected PDFs waiting for password entry
  const [pendingEncryptedQueue, setPendingEncryptedQueue] = useState<PendingEncryptedPdf[]>([]);
  const [passwordInput, setPasswordInput] = useState<string>('');

  // Repeated header/footer cleanup candidates
  const [cleanupCandidates, setCleanupCandidates] = useState<RepeatedLineCandidate[]>([]);

  // Local OCR state
  const [ocrLanguage, setOcrLanguage] = useState<string>('eng');
  const [customLangData, setCustomLangData] = useState<CustomTrainedData | null>(null);
  const [ocrRunning, setOcrRunning] = useState<boolean>(false);
  const [ocrProgress, setOcrProgress] = useState<OcrProgressUpdate | null>(null);

  // Prepared session PNG crops
  const [savedCrops, setSavedCrops] = useState<SavedCrop[]>([]);

  const disposeAllDocuments = useCallback(async () => {
    for (const controller of extractionAbortsRef.current.values()) {
      controller.abort();
    }
    extractionAbortsRef.current.clear();
    ocrAbortRef.current?.abort();
    ocrAbortRef.current = null;

    for (const doc of pdfDocsRef.current.values()) {
      try {
        await doc.cleanup();
      } catch {
        // Ignore cleanup errors on unmount
      }
    }
    pdfDocsRef.current.clear();
  }, []);

  useEffect(() => {
    return () => {
      disposeAllDocuments();
    };
  }, [disposeAllDocuments]);

  const refreshCleanupCandidates = useCallback((currentPages: PageRecord[]) => {
    const inputs = currentPages.map((p) => ({
      pageId: p.id,
      label: formatPassageCitation(p.sourceDocument, p.pageNumber),
      text: p.activeSource === 'ocr' ? p.ocrText : p.nativeText,
    }));
    const detected = detectRepeatedLines(inputs);
    setCleanupCandidates((prev) => {
      const prevApproval = new Map(prev.map((c) => [c.id, c.approved]));
      return detected.map((cand) => ({
        ...cand,
        approved: prevApproval.get(cand.id) ?? false,
      }));
    });
  }, []);

  const loadPdfFromBuffer = useCallback(
    async (
      filename: string,
      sizeBytes: number,
      buffer: ArrayBuffer,
      password?: string
    ): Promise<'loaded' | 'password_required' | 'error'> => {
      setLoadingCount((c) => c + 1);
      setLoadError(null);

      try {
        const pdfDoc = await openPdfDocument(buffer, password);
        const documentId = makeDocumentId();
        pdfDocsRef.current.set(documentId, pdfDoc);

        const newDoc: DocumentRecord = {
          id: documentId,
          filename,
          fileSizeBytes: sizeBytes,
          pageCount: pdfDoc.numPages,
          isEncrypted: Boolean(password),
          extractionStatus: 'extracting',
          addedAt: new Date().toISOString(),
        };

        const initialPages: PageRecord[] = Array.from({ length: pdfDoc.numPages }, (_, idx) => {
          const pageNumber = idx + 1;
          return {
            id: makePageId(documentId, pageNumber),
            documentId,
            sourceDocument: filename,
            pageNumber,
            width: 612,
            height: 792,
            extractionStatus: 'pending',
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
          };
        });

        setDocuments((prev) => [...prev, newDoc]);
        setPages((prev) => [...prev, ...initialPages]);
        setActivePageId((prevActive) => prevActive || initialPages[0]?.id || '');
        setLoadingCount((c) => Math.max(0, c - 1));

        const controller = new AbortController();
        extractionAbortsRef.current.set(documentId, controller);

        await extractAllPagesText(pdfDoc, {
          documentId,
          sourceDocument: filename,
          signal: controller.signal,
          onPageUpdate: (updatedPage) => {
            setPages((prev) => {
              const idx = prev.findIndex((p) => p.id === updatedPage.id);
              if (idx === -1) return prev;
              const next = [...prev];
              next[idx] = updatedPage;
              return next;
            });
          },
        });

        extractionAbortsRef.current.delete(documentId);

        setDocuments((prev) =>
          prev.map((d) =>
            d.id === documentId
              ? {
                  ...d,
                  extractionStatus: controller.signal.aborted ? 'cancelled' : 'done',
                }
              : d
          )
        );

        if (!controller.signal.aborted) {
          setPages((current) => {
            refreshCleanupCandidates(current);
            return current;
          });
        }
        return 'loaded';
      } catch (err: unknown) {
        setLoadingCount((c) => Math.max(0, c - 1));
        if (err instanceof PdfPasswordError) {
          setPendingEncryptedQueue((prev) => [
            ...prev,
            {
              filename,
              sizeBytes,
              buffer,
              incorrectAttempt: err.code === 'INCORRECT_PASSWORD',
            },
          ]);
          return 'password_required';
        }
        const message = err instanceof Error ? err.message : `Unable to open ${filename}.`;
        setLoadError(`${filename}: ${message}`);
        return 'error';
      }
    },
    [refreshCleanupCandidates]
  );

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;

    const validFiles: File[] = [];
    for (let i = 0; i < fileList.length; i++) {
      const f = fileList[i];
      if (!f.name.toLowerCase().endsWith('.pdf') && f.type !== 'application/pdf') {
        setLoadError(`Skipped "${f.name}": only .pdf files are supported.`);
        continue;
      }
      validFiles.push(f);
    }

    for (const file of validFiles) {
      try {
        const buffer = await file.arrayBuffer();
        await loadPdfFromBuffer(file.name, file.size, buffer);
      } catch (err: unknown) {
        setLoadError(
          `${file.name}: ${err instanceof Error ? err.message : 'Failed to read selected file.'}`
        );
      }
    }
  };

  const activeEncryptedPdf = pendingEncryptedQueue[0] ?? null;

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeEncryptedPdf) return;
    const current = activeEncryptedPdf;
    const entered = passwordInput;
    setPendingEncryptedQueue((prev) => prev.slice(1));
    setPasswordInput('');
    await loadPdfFromBuffer(current.filename, current.sizeBytes, current.buffer, entered);
  };

  const handleRemoveDocument = useCallback(
    async (documentId: string) => {
      const controller = extractionAbortsRef.current.get(documentId);
      if (controller) {
        controller.abort();
        extractionAbortsRef.current.delete(documentId);
      }

      const docProxy = pdfDocsRef.current.get(documentId);
      if (docProxy) {
        pdfDocsRef.current.delete(documentId);
        try {
          await docProxy.cleanup();
        } catch {
          // Ignore cleanup failure
        }
      }

      setDocuments((prev) => prev.filter((d) => d.id !== documentId));
      setSavedCrops((prev) => prev.filter((c) => c.documentId !== documentId));
      setHighlightTarget((prev) =>
        prev && prev.pageId.startsWith(`${documentId}::`) ? null : prev
      );

      setPages((prev) => {
        const remaining = prev.filter((p) => p.documentId !== documentId);
        setActivePageId((currentActive) =>
          remaining.some((p) => p.id === currentActive) ? currentActive : remaining[0]?.id || ''
        );
        refreshCleanupCandidates(remaining);
        return remaining;
      });
    },
    [refreshCleanupCandidates]
  );

  const handleRunOcr = async (targetPageIds: string[]) => {
    if (targetPageIds.length === 0 || ocrRunning) return;

    const targetPages = pages.filter((p) => targetPageIds.includes(p.id));
    if (targetPages.length === 0) return;

    const controller = new AbortController();
    ocrAbortRef.current = controller;
    setOcrRunning(true);

    const targetIdSet = new Set(targetPageIds);
    setPages((prev) =>
      prev.map((p) => (targetIdSet.has(p.id) ? { ...p, ocrStatus: 'queued', ocrError: undefined } : p))
    );

    const grouped = new Map<string, number[]>();
    for (const p of targetPages) {
      const arr = grouped.get(p.documentId) ?? [];
      arr.push(p.pageNumber);
      grouped.set(p.documentId, arr);
    }

    let processedOffset = 0;
    const totalBatchPages = targetPages.length;

    for (const [docId, pageNums] of grouped.entries()) {
      if (controller.signal.aborted) break;
      const pdfDoc = pdfDocsRef.current.get(docId);
      if (!pdfDoc) continue;

      setOcrProgress({
        pageNumber: pageNums[0],
        currentIndex: processedOffset,
        totalPages: totalBatchPages,
        status: 'Loading local Tesseract worker',
        progress: 0,
      });

      await runLocalOcrOnPages(pdfDoc, pageNums, {
        language: ocrLanguage,
        customLangData,
        signal: controller.signal,
        onProgress: (update) => {
          setOcrProgress({
            ...update,
            currentIndex: processedOffset + update.currentIndex,
            totalPages: totalBatchPages,
          });
          const pid = makePageId(docId, update.pageNumber);
          setPages((prev) =>
            prev.map((p) => (p.id === pid ? { ...p, ocrStatus: 'running' } : p))
          );
        },
        onPageComplete: ({ pageNumber, text, confidence }) => {
          const pid = makePageId(docId, pageNumber);
          setPages((prev) =>
            prev.map((p) => {
              if (p.id !== pid) return p;
              const nextSource: TextSourceMode = p.likelyScanned ? 'ocr' : p.activeSource;
              const needsCheck = confidence < 75 || p.reviewStatus === 'reviewed';
              return {
                ...p,
                ocrText: text,
                ocrConfidence: confidence,
                ocrStatus: 'done',
                ocrError: undefined,
                activeSource: nextSource,
                reviewStatus: needsCheck ? 'needs_review' : p.reviewStatus,
                reviewedAt: needsCheck ? undefined : p.reviewedAt,
              };
            })
          );
        },
        onPageError: (pageNumber, message) => {
          const pid = makePageId(docId, pageNumber);
          setPages((prev) =>
            prev.map((p) => (p.id === pid ? { ...p, ocrStatus: 'error', ocrError: message } : p))
          );
        },
      });

      processedOffset += pageNums.length;
    }

    setOcrRunning(false);
    setOcrProgress(null);
    setPages((current) => {
      refreshCleanupCandidates(current);
      return current;
    });
  };

  const handleCancelOcr = () => {
    ocrAbortRef.current?.abort();
    setOcrRunning(false);
    setOcrProgress(null);
    setPages((prev) =>
      prev.map((p) =>
        p.ocrStatus === 'queued' || p.ocrStatus === 'running'
          ? { ...p, ocrStatus: 'cancelled' }
          : p
      )
    );
  };

  const handlePrepareForLlm = useCallback(() => {
    if (pages.length === 0) return;
    if (cleanupCandidates.length === 0) {
      refreshCleanupCandidates(pages);
    }
    setPreparedBannerCount(pages.filter((p) => p.selected).length);
    setActiveTab('export');
  }, [pages, cleanupCandidates.length, refreshCleanupCandidates]);

  const activePage = useMemo(
    () => pages.find((p) => p.id === activePageId) ?? pages[0] ?? null,
    [pages, activePageId]
  );

  const activePdfDoc = activePage ? pdfDocsRef.current.get(activePage.documentId) ?? null : null;
  const activeDocRecord = activePage
    ? documents.find((d) => d.id === activePage.documentId) ?? null
    : null;

  const approvedRemovals = useMemo(
    () => cleanupCandidates.filter((c) => c.approved),
    [cleanupCandidates]
  );

  const summary = useMemo(() => {
    const totalPages = pages.length;
    const done = pages.filter((p) => p.extractionStatus === 'done').length;
    const errors = pages.filter((p) => p.extractionStatus === 'error').length;
    const selected = pages.filter((p) => p.selected).length;
    const reviewed = pages.filter((p) => p.reviewStatus === 'reviewed').length;
    const flagged = pages.filter((p) => isPageFlaggedForQueue(p, approvedRemovals)).length;
    const selectedCrops = savedCrops.filter((c) => c.selected).length;
    return { totalPages, done, errors, selected, reviewed, flagged, selectedCrops };
  }, [pages, approvedRemovals, savedCrops]);

  const openPageInReview = (pageId: string, target?: HighlightTarget) => {
    setActivePageId(pageId);
    if (target) {
      setHighlightTarget(target);
    } else if (highlightTarget && highlightTarget.pageId !== pageId) {
      setHighlightTarget(null);
    }
    setActiveTab('review');
  };

  const handleToggleCropSelected = (cropId: string) => {
    setSavedCrops((prev) =>
      prev.map((c) => (c.id === cropId ? { ...c, selected: !c.selected } : c))
    );
  };

  const handleRemoveSavedCrop = (cropId: string) => {
    setSavedCrops((prev) => prev.filter((c) => c.id !== cropId));
  };

  const hasDocuments = documents.length > 0;

  return (
    <div
      className="min-h-screen flex flex-col bg-slate-50 text-slate-900"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDragging(true);
      }}
      onDragLeave={() => setIsDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setIsDragging(false);
        handleFilesSelected(e.dataTransfer.files);
      }}
    >
      {/* Hidden global multi-PDF input */}
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept=".pdf,application/pdf"
        className="sr-only"
        onChange={(e) => {
          handleFilesSelected(e.target.files);
          e.target.value = '';
        }}
      />

      {/* Top Navigation Bar (Strict 3-zone contract) */}
      <header className="bg-white border-b border-slate-200 px-6 py-3.5 flex items-center justify-between gap-8">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            if (hasDocuments) setActiveTab('dashboard');
          }}
          className="text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
        >
          Local PDF Prep
        </a>

        <nav
          aria-label="Workspace sections"
          className="hidden md:flex items-center gap-6 text-sm font-medium"
        >
          {(
            [
              ['dashboard', 'Dashboard'],
              ['review', 'Review & Crop'],
              ['search', 'Search'],
              ['cleanup', 'Cleanup'],
              ['export', 'Package'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              disabled={!hasDocuments}
              onClick={() => setActiveTab(key)}
              className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 disabled:opacity-40 ${
                activeTab === key && hasDocuments
                  ? 'border-blue-700 text-blue-700'
                  : 'border-transparent text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2 shrink-0">
          {hasDocuments && (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Add PDF(s)</span>
            </button>
          )}
          <button
            type="button"
            onClick={hasDocuments ? handlePrepareForLlm : () => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
          >
            {hasDocuments ? (
              <PackageCheck className="w-3.5 h-3.5" aria-hidden="true" />
            ) : (
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{hasDocuments ? 'Prepare for LLM' : 'Select PDF(s)'}</span>
          </button>
        </div>
      </header>

      {/* Mobile stage switcher */}
      {hasDocuments && (
        <div className="md:hidden bg-white border-b border-slate-200 px-4 py-2 flex items-center gap-2 overflow-x-auto">
          {(
            [
              ['dashboard', 'Dashboard'],
              ['review', 'Review & Crop'],
              ['search', 'Search'],
              ['cleanup', 'Cleanup'],
              ['export', 'Package'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setActiveTab(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 ${
                activeTab === key
                  ? 'bg-blue-700 text-white'
                  : 'bg-slate-100 text-slate-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      )}

      {/* Password prompt modal (non-blocking, queued per encrypted PDF) */}
      {activeEncryptedPdf && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handlePasswordSubmit}
            className="w-full max-w-md bg-white border border-slate-200 rounded-lg p-6 space-y-4 shadow-lg"
          >
            <div className="flex items-start gap-3">
              <Lock className="w-5 h-5 text-slate-700 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h2 className="text-base font-semibold text-slate-900">Password Required</h2>
                <p className="text-xs text-slate-600 mt-1">
                  <span className="font-medium">{activeEncryptedPdf.filename}</span> is
                  password-protected. Enter the document password to unlock and extract it locally.
                </p>
              </div>
            </div>

            {activeEncryptedPdf.incorrectAttempt && (
              <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded p-2.5">
                The password you entered was incorrect. Please try again.
              </p>
            )}

            <div>
              <label htmlFor="pdf-password" className="block text-xs font-medium text-slate-700 mb-1">
                PDF Password
              </label>
              <input
                id="pdf-password"
                type="password"
                autoFocus
                required
                value={passwordInput}
                onChange={(e) => setPasswordInput(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-md focus-visible:outline-2 focus-visible:outline-blue-700"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPendingEncryptedQueue((prev) => prev.slice(1));
                  setPasswordInput('');
                }}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md"
              >
                Skip File
              </button>
              <button
                type="submit"
                className="px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md"
              >
                Unlock PDF
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-5 space-y-4">
        {loadError && (
          <div className="p-3.5 bg-red-50 border border-red-200 rounded-md flex items-start gap-2.5 text-sm text-red-800">
            <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" aria-hidden="true" />
            <div className="flex-1">{loadError}</div>
            <button
              type="button"
              onClick={() => setLoadError(null)}
              className="text-xs underline text-red-900"
            >
              Dismiss
            </button>
          </div>
        )}

        {!hasDocuments ? (
          <div className="max-w-3xl mx-auto py-8 space-y-6">
            <div className="space-y-2">
              <h1 className="text-3xl font-bold tracking-tight text-slate-900 text-balance">
                Prepare PDFs locally for a single LLM request
              </h1>
              <p className="text-sm text-slate-600 leading-relaxed max-w-2xl">
                Extract text, run optional local OCR, search across multiple documents, capture
                chart/table image crops, and bundle selected text, citations, warnings, and images
                in one click—without calling an LLM API.
              </p>
            </div>

            <div
              className={`bg-white border-2 border-dashed rounded-lg p-10 text-center transition-colors ${
                isDragging ? 'border-blue-700 bg-blue-50/40' : 'border-slate-300'
              }`}
            >
              <FileUp className="w-9 h-9 text-slate-400 mx-auto mb-3" aria-hidden="true" />
              <p className="text-base font-semibold text-slate-900">
                {loadingCount > 0
                  ? 'Opening PDF(s) locally...'
                  : 'Drop one or more PDF files here, or choose from your computer'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Everything runs in browser memory using local PDF.js and Tesseract.js assets. No
                files leave your device or persist across sessions unless exported.
              </p>
              <button
                type="button"
                disabled={loadingCount > 0}
                onClick={() => fileInputRef.current?.click()}
                className="mt-5 inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-50"
              >
                <Upload className="w-4 h-4" aria-hidden="true" />
                <span>Select PDF File(s)</span>
              </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-lg p-5 grid grid-cols-1 md:grid-cols-2 gap-5 text-xs text-slate-600">
              <div className="space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900 text-sm">
                  <ShieldCheck className="w-4 h-4 text-green-700" aria-hidden="true" />
                  <span>Offline &amp; Session Privacy</span>
                </div>
                <p className="leading-relaxed">
                  PDF contents, search queries, OCR text, and image crops stay inside browser
                  session memory only. Zero telemetry, zero analytics, and zero LLM API calls.
                </p>
              </div>
              <div className="space-y-1.5">
                <h2 className="font-semibold text-slate-900 text-sm">Optional Review &amp; Warnings</h2>
                <p className="leading-relaxed">
                  Manual review is strictly optional. Uncertain tables, likely scans, and OCR
                  confidence warnings are preserved and clearly flagged in the single-request
                  export package.
                </p>
              </div>
            </div>
          </div>
        ) : (
          <>
            {/* Multi-Document Summary Strip */}
            <div className="bg-white border border-slate-200 rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 tabular-nums">
                <span className="text-sm font-semibold text-slate-900">
                  {documents.length} PDF{documents.length === 1 ? '' : 's'} loaded
                </span>
                <span aria-hidden="true">·</span>
                <span>{summary.totalPages} pages</span>
                <span aria-hidden="true">·</span>
                <span>
                  {summary.done}/{summary.totalPages} extracted
                </span>
                {summary.flagged > 0 && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-amber-800 font-medium">
                      {summary.flagged} flagged warnings
                    </span>
                  </>
                )}
                <span aria-hidden="true">·</span>
                <span className="text-blue-800 font-medium">
                  {summary.selected} selected · {summary.selectedCrops} image crops
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-green-800">{summary.reviewed} reviewed (optional)</span>
              </div>

              {summary.done + summary.errors < summary.totalPages && (
                <div className="flex items-center gap-2 text-xs text-blue-700 tabular-nums">
                  <span>
                    Extracting {summary.done}/{summary.totalPages}
                  </span>
                  <div className="w-24 h-1.5 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-700 transition-all"
                      style={{
                        width: `${Math.round(
                          ((summary.done + summary.errors) / Math.max(1, summary.totalPages)) * 100
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              )}
            </div>

            {activeTab === 'dashboard' ? (
              <QualityDashboardPanel
                documents={documents}
                pages={pages}
                approvedRemovals={approvedRemovals}
                savedCrops={savedCrops}
                onAddFiles={() => fileInputRef.current?.click()}
                onRemoveDocument={handleRemoveDocument}
                onOpenPageInReview={(pageId) => openPageInReview(pageId)}
                onJumpToTab={(tab) => setActiveTab(tab)}
                onPrepareForLlm={handlePrepareForLlm}
              />
            ) : (
              <div className="flex flex-col lg:flex-row gap-4 items-start">
                <PageSidebar
                  documents={documents}
                  pages={pages}
                  approvedRemovals={approvedRemovals}
                  activePageId={activePage?.id ?? ''}
                  onSelectActivePage={(pageId) => {
                    setActivePageId(pageId);
                    if (highlightTarget && highlightTarget.pageId !== pageId) {
                      setHighlightTarget(null);
                    }
                  }}
                  onTogglePageIncluded={(pageId) =>
                    setPages((prev) =>
                      prev.map((p) => (p.id === pageId ? { ...p, selected: !p.selected } : p))
                    )
                  }
                  onSelectAll={() =>
                    setPages((prev) => prev.map((p) => ({ ...p, selected: true })))
                  }
                  onSelectNone={() =>
                    setPages((prev) => prev.map((p) => ({ ...p, selected: false })))
                  }
                  onSelectNativeOnly={() =>
                    setPages((prev) =>
                      prev.map((p) => ({ ...p, selected: !p.likelyScanned }))
                    )
                  }
                  onSelectLikelyScanned={() =>
                    setPages((prev) =>
                      prev.map((p) => ({ ...p, selected: p.likelyScanned }))
                    )
                  }
                />

                <div className="flex-1 min-w-0 w-full">
                  {activeTab === 'review' && activePdfDoc && activePage && activeDocRecord && (
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-stretch">
                      <PagePreviewCropper
                        pdfDoc={activePdfDoc}
                        page={activePage}
                        pageCount={activeDocRecord.pageCount}
                        savedCrops={savedCrops}
                        highlightTarget={highlightTarget}
                        onClearHighlight={() => setHighlightTarget(null)}
                        onChangePage={(pageNum) => {
                          const targetId = makePageId(activePage.documentId, pageNum);
                          setActivePageId(targetId);
                          setHighlightTarget(null);
                        }}
                        onAddSavedCrop={(crop) => setSavedCrops((prev) => [crop, ...prev])}
                        onToggleCropSelected={handleToggleCropSelected}
                        onRemoveSavedCrop={handleRemoveSavedCrop}
                      />
                      <PageInspectorPanel
                        page={activePage}
                        allPages={pages}
                        approvedRemovals={approvedRemovals}
                        ocrLanguage={ocrLanguage}
                        customLangData={customLangData}
                        ocrRunning={ocrRunning}
                        ocrProgress={ocrProgress}
                        onHighlightPassage={(target) => setHighlightTarget(target)}
                        onChangeOcrLanguage={setOcrLanguage}
                        onLoadCustomLangFile={(data) => setCustomLangData(data)}
                        onRunOcrForPages={handleRunOcr}
                        onCancelOcr={handleCancelOcr}
                        onChangePageSource={(pageId, source: TextSourceMode) =>
                          setPages((prev) => {
                            const next = prev.map((p) =>
                              p.id === pageId ? { ...p, activeSource: source } : p
                            );
                            refreshCleanupCandidates(next);
                            return next;
                          })
                        }
                        onSaveManualEdit={(pageId, text) =>
                          setPages((prev) =>
                            prev.map((p) =>
                              p.id === pageId ? { ...p, manualEdit: text } : p
                            )
                          )
                        }
                        onClearManualEdit={(pageId) =>
                          setPages((prev) =>
                            prev.map((p) =>
                              p.id === pageId ? { ...p, manualEdit: undefined } : p
                            )
                          )
                        }
                        onSetReviewStatus={(pageId, status: PageReviewStatus) =>
                          setPages((prev) =>
                            prev.map((p) =>
                              p.id === pageId
                                ? {
                                    ...p,
                                    reviewStatus: status,
                                    reviewedAt:
                                      status === 'reviewed'
                                        ? new Date().toISOString()
                                        : undefined,
                                  }
                                : p
                            )
                          )
                        }
                        onSetReviewNote={(pageId, note) =>
                          setPages((prev) =>
                            prev.map((p) =>
                              p.id === pageId ? { ...p, reviewNote: note } : p
                            )
                          )
                        }
                        onJumpToPage={(pageId) => openPageInReview(pageId)}
                      />
                    </div>
                  )}

                  {activeTab === 'search' && (
                    <SearchFilterPanel
                      documents={documents}
                      pages={pages}
                      approvedRemovals={approvedRemovals}
                      onInspectPage={(pageId, target) => openPageInReview(pageId, target)}
                      onTogglePageSelected={(pageId) =>
                        setPages((prev) =>
                          prev.map((p) =>
                            p.id === pageId ? { ...p, selected: !p.selected } : p
                          )
                        )
                      }
                      onApplySelectedPageIds={(selectedIds) => {
                        const set = new Set(selectedIds);
                        setPages((prev) =>
                          prev.map((p) => ({ ...p, selected: set.has(p.id) }))
                        );
                      }}
                      onSelectAllPages={() =>
                        setPages((prev) => prev.map((p) => ({ ...p, selected: true })))
                      }
                    />
                  )}

                  {activeTab === 'cleanup' && (
                    <CleanupTablesPanel
                      pages={pages}
                      activePageId={activePage?.id ?? ''}
                      candidates={cleanupCandidates}
                      onToggleCandidateApproved={(id) =>
                        setCleanupCandidates((prev) =>
                          prev.map((c) => (c.id === id ? { ...c, approved: !c.approved } : c))
                        )
                      }
                      onRefreshCandidates={() => refreshCleanupCandidates(pages)}
                      onClearAllApprovals={() =>
                        setCleanupCandidates((prev) =>
                          prev.map((c) => ({ ...c, approved: false }))
                        )
                      }
                      onSelectActivePage={(pageId) => setActivePageId(pageId)}
                      onSaveManualEdit={(pageId, text) =>
                        setPages((prev) =>
                          prev.map((p) =>
                            p.id === pageId ? { ...p, manualEdit: text } : p
                          )
                        )
                      }
                      onClearManualEdit={(pageId) =>
                        setPages((prev) =>
                          prev.map((p) =>
                            p.id === pageId ? { ...p, manualEdit: undefined } : p
                          )
                        )
                      }
                    />
                  )}

                  {activeTab === 'export' && (
                    <ExportPanel
                      documents={documents}
                      pages={pages}
                      approvedRemovals={approvedRemovals}
                      savedCrops={savedCrops}
                      preparedBannerCount={preparedBannerCount}
                      onDismissPreparedBanner={() => setPreparedBannerCount(null)}
                      onOpenPageInReview={(pageId) => openPageInReview(pageId)}
                      onToggleCropSelected={handleToggleCropSelected}
                      onRemoveSavedCrop={handleRemoveSavedCrop}
                    />
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}
