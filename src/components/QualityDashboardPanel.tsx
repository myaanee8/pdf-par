import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FilePlus2,
  FileText,
  Info,
  PackageCheck,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  DocumentRecord,
  PageRecord,
  PageWarningKind,
  RepeatedLineCandidate,
  SavedCrop,
} from '../core/types';
import { evaluatePageReviewFlags, formatPassageCitation, isPageFlaggedForQueue } from '../core/review';

interface QualityDashboardPanelProps {
  documents: DocumentRecord[];
  pages: PageRecord[];
  approvedRemovals: RepeatedLineCandidate[];
  savedCrops: SavedCrop[];
  onAddFiles: () => void;
  onRemoveDocument: (documentId: string) => void;
  onOpenPageInReview: (pageId: string) => void;
  onJumpToTab: (tab: 'search' | 'review' | 'cleanup' | 'export') => void;
  onPrepareForLlm: () => void;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}

const FLAG_FILTER_OPTIONS: { value: 'all' | PageWarningKind; label: string }[] = [
  { value: 'all', label: 'All heuristic flags' },
  { value: 'likely_scanned', label: 'May need OCR (low native text)' },
  { value: 'table_spacing', label: 'Table-like spacing' },
  { value: 'dense_layout', label: 'Dense text / layout' },
  { value: 'visual_content', label: 'Substantial visual content' },
  { value: 'low_ocr_confidence', label: 'Low OCR confidence' },
  { value: 'extraction_error', label: 'Extraction errors' },
  { value: 'empty_text', label: 'Empty active text' },
];

export function QualityDashboardPanel({
  documents,
  pages,
  approvedRemovals,
  savedCrops,
  onAddFiles,
  onRemoveDocument,
  onOpenPageInReview,
  onJumpToTab,
  onPrepareForLlm,
}: QualityDashboardPanelProps) {
  const [docFilter, setDocFilter] = useState<string>('all');
  const [flagFilter, setFlagFilter] = useState<'all' | PageWarningKind>('all');
  const [includeReviewed, setIncludeReviewed] = useState<boolean>(false);

  const pageFlagsById = useMemo(() => {
    const map = new Map<string, ReturnType<typeof evaluatePageReviewFlags>>();
    for (const page of pages) {
      map.set(page.id, evaluatePageReviewFlags(page, approvedRemovals));
    }
    return map;
  }, [pages, approvedRemovals]);

  const metrics = useMemo(() => {
    const extracted = pages.filter((p) => p.extractionStatus === 'done').length;
    const flagged = pages.filter((p) => isPageFlaggedForQueue(p, approvedRemovals)).length;
    const reviewed = pages.filter((p) => p.reviewStatus === 'reviewed').length;
    const selected = pages.filter((p) => p.selected).length;
    const selectedCrops = savedCrops.filter((c) => c.selected).length;
    const likelyScanned = pages.filter((p) => p.likelyScanned).length;
    const visualPages = pages.filter((p) => p.hasSubstantialVisuals).length;
    const tablePages = pages.filter((p) => p.hasTableLikeLines).length;

    return {
      extracted,
      flagged,
      reviewed,
      selected,
      selectedCrops,
      likelyScanned,
      visualPages,
      tablePages,
    };
  }, [pages, approvedRemovals, savedCrops]);

  const attentionRows = useMemo(() => {
    return pages
      .map((page) => ({
        page,
        flags: pageFlagsById.get(page.id) ?? [],
      }))
      .filter(({ page, flags }) => {
        if (docFilter !== 'all' && page.documentId !== docFilter) return false;
        if (!includeReviewed && page.reviewStatus === 'reviewed') return false;
        const hasFlagOrManual = flags.length > 0 || page.reviewStatus === 'needs_review';
        if (!hasFlagOrManual) return false;
        if (flagFilter !== 'all' && !flags.some((f) => f.kind === flagFilter)) return false;
        return true;
      });
  }, [pages, pageFlagsById, docFilter, flagFilter, includeReviewed]);

  return (
    <div className="space-y-5">
      {/* One-Click Single-Request Workflow Banner */}
      <section
        aria-label="Prepare single-request LLM package"
        className="bg-white border border-slate-200 rounded-lg p-4 flex flex-wrap items-center justify-between gap-4"
      >
        <div className="min-w-0 space-y-1">
          <h2 className="text-sm font-semibold text-slate-900">
            Ready to Package Locally for a Single LLM Request
          </h2>
          <p className="text-xs text-slate-600">
            Manual review is strictly optional. One click bundles selected text,{' '}
            <span className="font-mono">[filename.pdf, page N]</span> citations, extraction warnings
            for uncertain tables/OCR, and {metrics.selectedCrops} selected image crop
            {metrics.selectedCrops === 1 ? '' : 's'}—while keeping original extractions intact.
          </p>
        </div>
        <button
          type="button"
          onClick={onPrepareForLlm}
          className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-700"
        >
          <PackageCheck className="w-4 h-4" aria-hidden="true" />
          <span>Prepare for LLM</span>
        </button>
      </section>

      {/* Top KPI Summary */}
      <section
        aria-label="Extraction quality summary"
        className="grid grid-cols-2 lg:grid-cols-5 gap-3"
      >
        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Loaded Documents</div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {documents.length}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {pages.length} total pages
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Extraction Progress</div>
          <div className="text-2xl font-bold text-slate-900 tabular-nums mt-1">
            {metrics.extracted}/{pages.length}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            Local PDF.js in-browser
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Heuristic Flags</div>
          <div
            className={`text-2xl font-bold tabular-nums mt-1 ${
              metrics.flagged > 0 ? 'text-amber-700' : 'text-slate-900'
            }`}
          >
            {metrics.flagged}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            {metrics.likelyScanned} scan · {metrics.tablePages} table · {metrics.visualPages} visual
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4">
          <div className="text-xs font-medium text-slate-500">Optional Manual Review</div>
          <div className="text-2xl font-bold text-green-700 tabular-nums mt-1">
            {metrics.reviewed}/{pages.length}
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            Non-blocking · optional check
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg p-4 col-span-2 lg:col-span-1">
          <div className="text-xs font-medium text-slate-500">Ready in Package</div>
          <div className="text-2xl font-bold text-blue-700 tabular-nums mt-1">
            {metrics.selected}p · {metrics.selectedCrops}img
          </div>
          <div className="text-xs text-slate-500 mt-1 tabular-nums">
            Selected pages &amp; image crops
          </div>
        </div>
      </section>

      {/* Loaded Documents Table */}
      <section
        aria-label="Loaded PDF documents"
        className="bg-white border border-slate-200 rounded-lg overflow-hidden"
      >
        <div className="px-4 py-3.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">Loaded PDF Documents</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              All documents share one local workspace and remain in memory for this browser session
              only.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onAddFiles}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap focus-visible:outline-2 focus-visible:outline-blue-700"
            >
              <FilePlus2 className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Add PDF(s)</span>
            </button>
            <button
              type="button"
              onClick={() => onJumpToTab('search')}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
            >
              Search Across All
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-200">
          {documents.map((doc) => {
            const docPages = pages.filter((p) => p.documentId === doc.id);
            const docExtracted = docPages.filter((p) => p.extractionStatus === 'done').length;
            const docFlagged = docPages.filter((p) =>
              isPageFlaggedForQueue(p, approvedRemovals)
            ).length;
            const docReviewed = docPages.filter((p) => p.reviewStatus === 'reviewed').length;
            const docSelected = docPages.filter((p) => p.selected).length;

            return (
              <div
                key={doc.id}
                className="px-4 py-3 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50/70"
              >
                <div className="min-w-0 flex items-start gap-2.5">
                  <FileText className="w-4 h-4 text-slate-500 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-slate-900 truncate">
                      {doc.filename}
                    </div>
                    <div className="text-xs text-slate-500 tabular-nums mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>{formatBytes(doc.fileSizeBytes)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{doc.pageCount} pages</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {docExtracted}/{doc.pageCount} extracted
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={docFlagged > 0 ? 'text-amber-800 font-medium' : ''}>
                        {docFlagged} flagged
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="text-green-800">{docReviewed} reviewed</span>
                      <span aria-hidden="true">·</span>
                      <span>{docSelected} selected</span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {docPages[0] && (
                    <button
                      type="button"
                      onClick={() => onOpenPageInReview(docPages[0].id)}
                      className="px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50/70 hover:bg-blue-100/70 rounded-md whitespace-nowrap"
                    >
                      Inspect / Crop Page 1
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => onRemoveDocument(doc.id)}
                    aria-label={`Remove ${doc.filename}`}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-red-700 border border-slate-200 hover:border-red-200 hover:bg-red-50 rounded-md whitespace-nowrap"
                  >
                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Remove</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Flagged Pages (Optional Review Queue) */}
      <section
        aria-label="Pages flagged by quality heuristics"
        className="bg-white border border-slate-200 rounded-lg overflow-hidden"
      >
        <div className="px-4 py-3.5 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Extraction Warnings &amp; Optional Review Queue ({attentionRows.length})
              </h2>
              <p className="text-xs text-slate-600 mt-0.5">
                Heuristics highlight likely scans, dense pages, uncertain tables, or visual
                elements. Reviewing them manually is optional—flags are automatically included in
                your exported LLM package.
              </p>
            </div>

            <button
              type="button"
              onClick={() => onJumpToTab('review')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
            >
              <span>Open Optional Review Queue</span>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="p-2.5 bg-amber-50 border border-amber-200 rounded-md flex items-start gap-2 text-xs text-amber-900">
            <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              Notice: Every flag below is an automated heuristic, not a guarantee. Clean pages may
              still be flagged, and subtle extraction issues may not raise a flag.
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div>
              <label htmlFor="dash-doc-filter" className="sr-only">
                Filter flagged pages by document
              </label>
              <select
                id="dash-doc-filter"
                value={docFilter}
                onChange={(e) => setDocFilter(e.target.value)}
                className="text-xs bg-white border border-slate-300 rounded-md px-2.5 py-1.5"
              >
                <option value="all">All documents ({documents.length})</option>
                {documents.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.filename}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="dash-flag-filter" className="sr-only">
                Filter by flag type
              </label>
              <select
                id="dash-flag-filter"
                value={flagFilter}
                onChange={(e) => setFlagFilter(e.target.value as 'all' | PageWarningKind)}
                className="text-xs bg-white border border-slate-300 rounded-md px-2.5 py-1.5"
              >
                {FLAG_FILTER_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeReviewed}
                onChange={(e) => setIncludeReviewed(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
              />
              <span>Show already reviewed pages</span>
            </label>
          </div>
        </div>

        <div className="divide-y divide-slate-200 max-h-[440px] overflow-y-auto">
          {attentionRows.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-600">
              <CheckCircle2 className="w-6 h-6 text-green-700 mx-auto mb-2" aria-hidden="true" />
              <p className="font-medium text-slate-900">
                No unreviewed pages match the current quality filter
              </p>
              <p className="text-xs text-slate-500 mt-1">
                Switch filters above or use Prepare for LLM directly to export your package.
              </p>
            </div>
          ) : (
            attentionRows.map(({ page, flags }) => {
              const citation = formatPassageCitation(page.sourceDocument, page.pageNumber);
              return (
                <div
                  key={page.id}
                  className="px-4 py-3 flex flex-col sm:flex-row sm:items-start justify-between gap-3 hover:bg-slate-50/70"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-slate-900 tabular-nums">
                        {citation}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className="text-slate-500">
                        {page.selected ? 'Included in package' : 'Excluded from package'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          page.reviewStatus === 'reviewed'
                            ? 'text-green-800 font-medium'
                            : 'text-amber-800 font-medium'
                        }
                      >
                        {page.reviewStatus === 'reviewed'
                          ? 'Reviewed'
                          : page.reviewStatus === 'needs_review'
                            ? 'Flagged (optional review)'
                            : 'Unreviewed'}
                      </span>
                    </div>

                    {flags.length > 0 ? (
                      <ul className="space-y-0.5 text-xs text-slate-700">
                        {flags.map((flag) => (
                          <li key={flag.kind} className="flex items-start gap-1.5">
                            <AlertTriangle
                              className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5"
                              aria-hidden="true"
                            />
                            <span>
                              <strong className="font-medium text-slate-900">{flag.label}:</strong>{' '}
                              {flag.reason}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-slate-600">
                        Manually flagged for optional review by user.
                      </p>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onOpenPageInReview(page.id)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-white border border-slate-300 hover:bg-blue-50 rounded-md whitespace-nowrap shrink-0 self-start"
                  >
                    <span>Inspect / Crop</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Local Operation & Future Semantic Search Note */}
      <section className="bg-slate-100/80 border border-slate-200 rounded-lg p-4 text-xs text-slate-600 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-2">
          <ShieldCheck className="w-4 h-4 text-green-700 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Local-only single-request preparation: no LLM API calls or iterative tool-calling loops
            are ever executed. Document contents stay in volatile browser memory for this session
            unless exported.
          </span>
        </div>
      </section>
    </div>
  );
}
