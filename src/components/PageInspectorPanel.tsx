import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Crosshair,
  FileText,
  Flag,
  Loader2,
  RotateCcw,
  ScanText,
  StopCircle,
  Upload,
} from 'lucide-react';
import type {
  HighlightTarget,
  PageRecord,
  PageReviewStatus,
  RepeatedLineCandidate,
  TextSourceMode,
} from '../core/types';
import type { CustomTrainedData, OcrProgressUpdate } from '../core/ocrEngine';
import { extractLanguageCodeFromFilename } from '../core/ocrEngine';
import { applyApprovedLineRemovals } from '../core/cleanup';
import {
  evaluatePageReviewFlags,
  extractPassagesWithCitations,
  formatPassageCitation,
  isPageFlaggedForQueue,
} from '../core/review';

interface PageInspectorPanelProps {
  page: PageRecord;
  allPages: PageRecord[];
  approvedRemovals: RepeatedLineCandidate[];
  ocrLanguage: string;
  customLangData: CustomTrainedData | null;
  ocrRunning: boolean;
  ocrProgress: OcrProgressUpdate | null;
  onHighlightPassage: (target: HighlightTarget) => void;
  onChangeOcrLanguage: (lang: string) => void;
  onLoadCustomLangFile: (data: CustomTrainedData) => void;
  onRunOcrForPages: (pageIds: string[]) => void;
  onCancelOcr: () => void;
  onChangePageSource: (pageId: string, source: TextSourceMode) => void;
  onSaveManualEdit: (pageId: string, text: string) => void;
  onClearManualEdit: (pageId: string) => void;
  onSetReviewStatus: (pageId: string, status: PageReviewStatus) => void;
  onSetReviewNote: (pageId: string, note: string) => void;
  onJumpToPage: (pageId: string) => void;
}

export function PageInspectorPanel({
  page,
  allPages,
  approvedRemovals,
  ocrLanguage,
  customLangData,
  ocrRunning,
  ocrProgress,
  onHighlightPassage,
  onChangeOcrLanguage,
  onLoadCustomLangFile,
  onRunOcrForPages,
  onCancelOcr,
  onChangePageSource,
  onSaveManualEdit,
  onClearManualEdit,
  onSetReviewStatus,
  onSetReviewNote,
  onJumpToPage,
}: PageInspectorPanelProps) {
  const [viewTab, setViewTab] = useState<'editable' | 'native' | 'ocr' | 'passages'>('editable');
  const [showLimitations, setShowLimitations] = useState<boolean>(false);

  const likelyScannedPageIds = allPages.filter((p) => p.likelyScanned).map((p) => p.id);
  const selectedPageIds = allPages.filter((p) => p.selected).map((p) => p.id);

  const warningFlags = useMemo(
    () => evaluatePageReviewFlags(page, approvedRemovals),
    [page, approvedRemovals]
  );

  const passages = useMemo(
    () => extractPassagesWithCitations(page, approvedRemovals),
    [page, approvedRemovals]
  );

  const nextFlaggedPage = useMemo(() => {
    const currentIdx = allPages.findIndex((p) => p.id === page.id);
    const flagged = allPages
      .map((p, idx) => ({ page: p, idx }))
      .filter(({ page: p }) => p.id !== page.id && isPageFlaggedForQueue(p, approvedRemovals));

    const afterCurrent = flagged.find(({ idx }) => idx > currentIdx);
    return (afterCurrent ?? flagged[0])?.page ?? null;
  }, [allPages, page.id, approvedRemovals]);

  const handleTrainedDataUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const buffer = await file.arrayBuffer();
    const code = extractLanguageCodeFromFilename(file.name);
    onLoadCustomLangFile({
      code,
      data: new Uint8Array(buffer),
      filename: file.name,
    });
    onChangeOcrLanguage(code);
    e.target.value = '';
  };

  const cleanedDefaultText = applyApprovedLineRemovals(
    page.activeSource === 'ocr' ? page.ocrText : page.nativeText,
    approvedRemovals
  );

  const editableValue =
    typeof page.manualEdit === 'string' ? page.manualEdit : cleanedDefaultText;

  const citation = formatPassageCitation(page.sourceDocument, page.pageNumber);

  return (
    <section
      aria-label="Editable extracted text and page review panel"
      className="bg-white border border-slate-200 rounded-lg flex flex-col min-w-0"
    >
      {/* Header: Source Citation & Active Source Switch */}
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-slate-900 truncate">
            Source: [{citation}]
          </h2>
          <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
            Active output: {page.activeSource === 'ocr' ? 'Local OCR' : 'Native PDF.js'}
            {typeof page.manualEdit === 'string' ? ' · Edited' : ' · Original extraction'}
            {' · '}
            {page.reviewStatus === 'reviewed'
              ? 'Reviewed'
              : page.reviewStatus === 'needs_review'
                ? 'Flagged for review'
                : 'Unreviewed'}
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md shrink-0">
          <button
            type="button"
            onClick={() => onChangePageSource(page.id, 'native')}
            className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              page.activeSource === 'native'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Use Native
          </button>
          <button
            type="button"
            disabled={!page.ocrText}
            onClick={() => onChangePageSource(page.id, 'ocr')}
            className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap disabled:opacity-40 disabled:pointer-events-none ${
              page.activeSource === 'ocr'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Use OCR
          </button>
        </div>
      </div>

      {/* Review Status & Heuristic Warnings */}
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50/70 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {page.reviewStatus === 'reviewed' ? (
              <button
                type="button"
                onClick={() => onSetReviewStatus(page.id, 'unreviewed')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-green-800 bg-green-50 border border-green-300 hover:bg-green-100 rounded-md whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Reviewed (Click to Unmark)</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onSetReviewStatus(page.id, 'reviewed')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Mark Page Reviewed</span>
              </button>
            )}

            {page.reviewStatus !== 'needs_review' && (
              <button
                type="button"
                onClick={() => onSetReviewStatus(page.id, 'needs_review')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
              >
                <Flag className="w-3.5 h-3.5 text-amber-700" aria-hidden="true" />
                <span>Flag for Review</span>
              </button>
            )}
          </div>

          {nextFlaggedPage && (
            <button
              type="button"
              onClick={() => onJumpToPage(nextFlaggedPage.id)}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
            >
              <span>
                Next flagged ({formatPassageCitation(nextFlaggedPage.sourceDocument, nextFlaggedPage.pageNumber)})
              </span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <label htmlFor={`review-note-${page.id}`} className="sr-only">
            Reviewer note for {citation}
          </label>
          <input
            id={`review-note-${page.id}`}
            type="text"
            value={page.reviewNote ?? ''}
            onChange={(e) => onSetReviewNote(page.id, e.target.value)}
            placeholder="Optional review note (e.g. verified figures against page image)..."
            className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded focus-visible:outline-2 focus-visible:outline-blue-700"
          />
        </div>

        {warningFlags.length > 0 && (
          <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-md space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-900">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-hidden="true" />
                <span>
                  Review Flags (Heuristics): {warningFlags.map((f) => f.label).join(' · ')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowLimitations((v) => !v)}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-900 underline whitespace-nowrap"
              >
                <span>{showLimitations ? 'Hide limitations' : 'Warning limitations'}</span>
                {showLimitations ? (
                  <ChevronUp className="w-3 h-3" aria-hidden="true" />
                ) : (
                  <ChevronDown className="w-3 h-3" aria-hidden="true" />
                )}
              </button>
            </div>

            <ul className="space-y-1 text-xs text-amber-900">
              {warningFlags.map((flag) => (
                <li key={flag.kind}>
                  <span className="font-medium">{flag.label}:</span> {flag.reason}
                  {showLimitations && (
                    <span className="block text-[11px] text-amber-800 mt-0.5">
                      Limitation: {flag.limitation}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Local OCR Controls */}
      <div className="p-4 border-b border-slate-200 bg-white space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ScanText className="w-4 h-4 text-slate-700 shrink-0" aria-hidden="true" />
            <span className="text-xs font-semibold text-slate-900">
              Optional Local OCR (Tesseract.js)
            </span>
          </div>

          <div className="flex items-center gap-2">
            <label htmlFor="ocr-lang-input" className="text-xs text-slate-600 whitespace-nowrap">
              Language:
            </label>
            <input
              id="ocr-lang-input"
              type="text"
              value={ocrLanguage}
              onChange={(e) => onChangeOcrLanguage(e.target.value)}
              disabled={ocrRunning}
              placeholder="eng"
              className="w-16 px-2 py-1 text-xs font-mono bg-white border border-slate-300 rounded focus-visible:outline-2 focus-visible:outline-blue-700"
            />
            <label className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded hover:bg-slate-50 cursor-pointer whitespace-nowrap">
              <Upload className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Load .traineddata</span>
              <input
                type="file"
                accept=".traineddata,.gz"
                onChange={handleTrainedDataUpload}
                disabled={ocrRunning}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        {customLangData && (
          <p className="text-xs text-green-800">
            Loaded local language file: <span className="font-mono">{customLangData.filename}</span> (code{' '}
            <span className="font-mono">{customLangData.code}</span>)
          </p>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={ocrRunning}
            onClick={() => onRunOcrForPages([page.id])}
            className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-50 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-700"
          >
            OCR Page {page.pageNumber}
          </button>

          <button
            type="button"
            disabled={ocrRunning || likelyScannedPageIds.length === 0}
            onClick={() => onRunOcrForPages(likelyScannedPageIds)}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md disabled:opacity-50 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-700"
          >
            OCR Likely Scanned ({likelyScannedPageIds.length})
          </button>

          <button
            type="button"
            disabled={ocrRunning || selectedPageIds.length === 0}
            onClick={() => onRunOcrForPages(selectedPageIds)}
            className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md disabled:opacity-50 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-700"
          >
            OCR Selected ({selectedPageIds.length})
          </button>

          {ocrRunning && (
            <button
              type="button"
              onClick={onCancelOcr}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-md whitespace-nowrap"
            >
              <StopCircle className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Cancel OCR</span>
            </button>
          )}
        </div>

        {ocrRunning && ocrProgress && (
          <div className="space-y-1.5 pt-1">
            <div className="flex items-center justify-between text-xs text-slate-700">
              <span className="inline-flex items-center gap-1.5">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-700" aria-hidden="true" />
                <span>
                  Page {ocrProgress.pageNumber} ({ocrProgress.currentIndex + 1} of{' '}
                  {ocrProgress.totalPages}) · {ocrProgress.status}
                </span>
              </span>
              <span className="font-mono tabular-nums">
                {Math.round(ocrProgress.progress * 100)}%
              </span>
            </div>
            <div className="w-full h-1.5 bg-slate-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-700 transition-all"
                style={{ width: `${Math.min(100, Math.round(ocrProgress.progress * 100))}%` }}
              />
            </div>
          </div>
        )}

        {page.ocrError && (
          <div className="p-2.5 bg-red-50 border border-red-200 rounded text-xs text-red-800">
            OCR Error on {citation}: {page.ocrError}
          </div>
        )}
      </div>

      {/* View Mode Tabs */}
      <div className="px-4 py-2 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-4 text-xs font-medium">
          <button
            type="button"
            onClick={() => setViewTab('editable')}
            className={`py-1.5 border-b-2 transition-colors whitespace-nowrap ${
              viewTab === 'editable'
                ? 'border-blue-700 text-blue-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            Editable Active Text
          </button>
          <button
            type="button"
            onClick={() => setViewTab('passages')}
            className={`py-1.5 border-b-2 transition-colors whitespace-nowrap ${
              viewTab === 'passages'
                ? 'border-blue-700 text-blue-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            Passages ({passages.length})
          </button>
          <button
            type="button"
            onClick={() => setViewTab('native')}
            className={`py-1.5 border-b-2 transition-colors whitespace-nowrap ${
              viewTab === 'native'
                ? 'border-blue-700 text-blue-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            Original Native ({page.nativeText.length} chars)
          </button>
          <button
            type="button"
            onClick={() => setViewTab('ocr')}
            className={`py-1.5 border-b-2 transition-colors whitespace-nowrap ${
              viewTab === 'ocr'
                ? 'border-blue-700 text-blue-700'
                : 'border-transparent text-slate-600 hover:text-slate-900'
            }`}
          >
            Original OCR {page.ocrText ? `(${page.ocrConfidence ?? 0}% conf)` : '(Not run)'}
          </button>
        </div>

        {typeof page.manualEdit === 'string' && (
          <button
            type="button"
            onClick={() => onClearManualEdit(page.id)}
            className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline whitespace-nowrap"
          >
            <RotateCcw className="w-3 h-3" aria-hidden="true" />
            <span>Revert to Original</span>
          </button>
        )}
      </div>

      {/* Editor, Passages Locator, or Read-Only Original Text */}
      <div className="p-4 flex-1 flex flex-col min-h-[340px] max-h-[540px]">
        {page.extractionStatus === 'error' && viewTab !== 'ocr' ? (
          <div className="p-3 bg-red-50 border border-red-200 rounded text-xs text-red-800">
            Extraction failed for {citation}: {page.extractionError}
          </div>
        ) : viewTab === 'editable' ? (
          <div className="flex-1 flex flex-col gap-2">
            <label htmlFor={`page-text-editor-${page.id}`} className="sr-only">
              Editable extracted text for {citation}
            </label>
            <textarea
              id={`page-text-editor-${page.id}`}
              value={editableValue}
              onChange={(e) => onSaveManualEdit(page.id, e.target.value)}
              placeholder="No text extracted yet. Type corrections here or run local OCR above."
              className="flex-1 w-full min-h-[300px] p-3 text-xs leading-relaxed font-mono text-slate-900 bg-white border border-slate-300 rounded-md focus-visible:outline-2 focus-visible:outline-blue-700 resize-y"
            />
            <p className="text-[11px] text-slate-500">
              Edits apply to output and preserve [{citation}]. Original Native and Original OCR text
              remain untouched in the tabs above.
            </p>
          </div>
        ) : viewTab === 'passages' ? (
          <div className="flex-1 overflow-y-auto space-y-2">
            {passages.length === 0 ? (
              <p className="text-xs text-slate-500 py-6 text-center">
                No passages available on this page.
              </p>
            ) : (
              passages.map((p) => (
                <button
                  key={p.passageIndex}
                  type="button"
                  onClick={() =>
                    onHighlightPassage({
                      pageId: page.id,
                      queryText: p.text,
                      label: `${p.citation} · Passage ${p.passageIndex}`,
                    })
                  }
                  className="w-full text-left p-2.5 border border-slate-200 hover:border-blue-300 hover:bg-blue-50/40 rounded-md transition-colors space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-blue-800">
                    <span>
                      [{p.citation}] · Passage {p.passageIndex}
                    </span>
                    <span className="inline-flex items-center gap-1">
                      <Crosshair className="w-3 h-3" aria-hidden="true" />
                      Locate on page
                    </span>
                  </div>
                  <p className="text-xs text-slate-800 whitespace-pre-wrap break-words line-clamp-4">
                    {p.text}
                  </p>
                </button>
              ))
            )}
          </div>
        ) : (
          <div className="flex-1 overflow-auto">
            {(viewTab === 'native' ? page.nativeText : page.ocrText).trim().length > 0 ? (
              <pre className="text-xs leading-relaxed font-mono text-slate-800 whitespace-pre-wrap break-words">
                {viewTab === 'native' ? page.nativeText : page.ocrText}
              </pre>
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-center py-10 px-4 text-slate-500">
                <FileText className="w-7 h-7 text-slate-400 mb-2" aria-hidden="true" />
                <p className="text-sm font-medium text-slate-700">
                  {viewTab === 'ocr'
                    ? 'No OCR text recorded for this page yet.'
                    : 'No native text extracted on this page.'}
                </p>
                <p className="text-xs text-slate-500 mt-1 max-w-sm">
                  {viewTab === 'ocr'
                    ? 'Use "OCR Page" above to run local Tesseract recognition in your browser.'
                    : 'This page may be a scanned image or graphic. Run local OCR or export the page as PNG.'}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="px-4 py-2.5 border-t border-slate-200 bg-slate-50 text-xs text-slate-600">
        Native extraction preserves page numbers and approximate reading order; complex multi-column
        layouts may extract imperfectly, and local OCR may misread numbers, tables, or handwriting.
      </div>
    </section>
  );
}
