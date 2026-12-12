import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  FileText,
  Loader2,
  ScanText,
  XCircle,
} from 'lucide-react';
import type { DocumentRecord, PageRecord, RepeatedLineCandidate } from '../core/types';
import {
  evaluatePageReviewFlags,
  formatPassageCitation,
  isPageFlaggedForQueue,
} from '../core/review';

type SidebarFilter = 'all' | 'queue' | 'selected_unreviewed' | 'reviewed';

interface PageSidebarProps {
  documents: DocumentRecord[];
  pages: PageRecord[];
  approvedRemovals: RepeatedLineCandidate[];
  activePageId: string;
  onSelectActivePage: (pageId: string) => void;
  onTogglePageIncluded: (pageId: string) => void;
  onSelectAll: () => void;
  onSelectNone: () => void;
  onSelectLikelyScanned: () => void;
  onSelectNativeOnly: () => void;
}

export function PageSidebar({
  documents,
  pages,
  approvedRemovals,
  activePageId,
  onSelectActivePage,
  onTogglePageIncluded,
  onSelectAll,
  onSelectNone,
  onSelectLikelyScanned,
  onSelectNativeOnly,
}: PageSidebarProps) {
  const [filter, setFilter] = useState<SidebarFilter>('all');
  const [docFilter, setDocFilter] = useState<string>('all');

  const selectedCount = pages.filter((p) => p.selected).length;
  const reviewedCount = pages.filter((p) => p.reviewStatus === 'reviewed').length;
  const queueCount = pages.filter((p) => isPageFlaggedForQueue(p, approvedRemovals)).length;
  const selectedUnreviewedCount = pages.filter(
    (p) => p.selected && p.reviewStatus !== 'reviewed'
  ).length;

  const filteredPages = useMemo(() => {
    return pages.filter((p) => {
      if (docFilter !== 'all' && p.documentId !== docFilter) return false;
      if (filter === 'all') return true;
      if (filter === 'reviewed') return p.reviewStatus === 'reviewed';
      if (filter === 'selected_unreviewed') {
        return p.selected && p.reviewStatus !== 'reviewed';
      }
      return isPageFlaggedForQueue(p, approvedRemovals);
    });
  }, [pages, docFilter, filter, approvedRemovals]);

  const multiDoc = documents.length > 1;

  return (
    <aside
      aria-label="Review queue and page list"
      className="w-full lg:w-[295px] shrink-0 bg-white border border-slate-200 rounded-lg flex flex-col max-h-[500px] lg:max-h-[calc(100vh-196px)]"
    >
      <div className="p-3 border-b border-slate-200 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-900">Review Queue &amp; Pages</h2>
          <span className="text-xs text-slate-500 tabular-nums">
            {selectedCount}/{pages.length} selected
          </span>
        </div>

        <div className="text-xs text-slate-600 tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className={queueCount > 0 ? 'text-amber-800 font-medium' : 'text-slate-500'}>
            {queueCount} in queue
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-green-800 font-medium">{reviewedCount} reviewed</span>
          {selectedUnreviewedCount > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-amber-900 font-medium">
                {selectedUnreviewedCount} selected unreviewed
              </span>
            </>
          )}
        </div>

        {multiDoc && (
          <div>
            <label htmlFor="sidebar-doc-filter" className="sr-only">
              Filter pages by document
            </label>
            <select
              id="sidebar-doc-filter"
              value={docFilter}
              onChange={(e) => setDocFilter(e.target.value)}
              className="w-full text-xs bg-white border border-slate-300 rounded-md px-2 py-1.5"
            >
              <option value="all">All documents ({documents.length})</option>
              {documents.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.filename} ({d.pageCount}p)
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Queue filter */}
        <div className="grid grid-cols-4 gap-1 p-1 bg-slate-100 rounded-md">
          {(
            [
              ['all', 'All'],
              ['queue', 'Queue'],
              ['selected_unreviewed', 'Unrev Sel'],
              ['reviewed', 'Done'],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className={`px-1 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                filter === key
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={onSelectAll}
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700"
          >
            Select All
          </button>
          <button
            type="button"
            onClick={onSelectNone}
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700"
          >
            Clear All
          </button>
          <button
            type="button"
            onClick={onSelectNativeOnly}
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700"
          >
            Native Only
          </button>
          <button
            type="button"
            onClick={onSelectLikelyScanned}
            className="px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 border border-slate-200 rounded-md transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700"
          >
            Likely Scanned
          </button>
        </div>
      </div>

      <div className="overflow-y-auto divide-y divide-slate-100 flex-1" role="list">
        {filteredPages.length === 0 ? (
          <div className="p-4 text-xs text-slate-500 text-center">
            No pages match the selected queue filter.
          </div>
        ) : (
          filteredPages.map((page) => {
            const isActive = page.id === activePageId;
            const flags = evaluatePageReviewFlags(page, approvedRemovals);
            const hasWarning = flags.length > 0;
            const citation = formatPassageCitation(page.sourceDocument, page.pageNumber);

            let statusIcon = (
              <FileText className="w-3.5 h-3.5 text-slate-500 shrink-0" aria-hidden="true" />
            );
            let statusLabel = page.manualEdit !== undefined ? 'Edited' : 'Native';
            let statusColor = 'text-slate-600';

            if (page.extractionStatus === 'pending' || page.extractionStatus === 'processing') {
              statusIcon = (
                <Loader2 className="w-3.5 h-3.5 text-blue-700 animate-spin shrink-0" aria-hidden="true" />
              );
              statusLabel = 'Reading';
              statusColor = 'text-blue-700';
            } else if (page.extractionStatus === 'error') {
              statusIcon = (
                <XCircle className="w-3.5 h-3.5 text-red-700 shrink-0" aria-hidden="true" />
              );
              statusLabel = 'Error';
              statusColor = 'text-red-700';
            } else if (page.ocrStatus === 'running') {
              statusIcon = (
                <Loader2 className="w-3.5 h-3.5 text-blue-700 animate-spin shrink-0" aria-hidden="true" />
              );
              statusLabel = 'OCR';
              statusColor = 'text-blue-700';
            } else if (page.reviewStatus === 'reviewed') {
              statusIcon = (
                <CheckCircle2 className="w-3.5 h-3.5 text-green-700 shrink-0" aria-hidden="true" />
              );
              statusLabel = 'Reviewed';
              statusColor = 'text-green-700';
            } else if (page.reviewStatus === 'needs_review' || hasWarning) {
              statusIcon = (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-700 shrink-0" aria-hidden="true" />
              );
              if (page.likelyScanned && page.activeSource !== 'ocr') {
                statusLabel = 'Needs OCR';
              } else if (page.hasTableLikeLines) {
                statusLabel = 'Table';
              } else if (page.hasSubstantialVisuals) {
                statusLabel = 'Visual';
              } else {
                statusLabel = 'Review';
              }
              statusColor = 'text-amber-800';
            } else if (page.activeSource === 'ocr' && page.ocrText) {
              statusIcon = (
                <ScanText className="w-3.5 h-3.5 text-slate-700 shrink-0" aria-hidden="true" />
              );
              statusLabel = 'OCR';
              statusColor = 'text-slate-700';
            }

            return (
              <div
                key={page.id}
                role="listitem"
                className={`flex items-center gap-2.5 px-3 py-2 text-sm transition-colors ${
                  isActive ? 'bg-blue-50/80' : 'hover:bg-slate-50'
                }`}
              >
                <button
                  type="button"
                  role="checkbox"
                  aria-checked={page.selected}
                  aria-label={`Include ${citation} in output`}
                  onClick={() => onTogglePageIncluded(page.id)}
                  className={`w-5 h-5 rounded border flex items-center justify-center shrink-0 transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700 ${
                    page.selected
                      ? 'bg-blue-700 border-blue-700 text-white'
                      : 'bg-white border-slate-300 text-transparent hover:border-slate-400'
                  }`}
                >
                  <Check className="w-3.5 h-3.5" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={() => onSelectActivePage(page.id)}
                  className="flex-1 flex items-center justify-between gap-2 text-left min-w-0 py-0.5 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-700 rounded"
                >
                  <div className="min-w-0">
                    <div
                      className={`font-medium tabular-nums whitespace-nowrap text-xs ${
                        isActive ? 'text-blue-800' : 'text-slate-900'
                      }`}
                    >
                      Page {page.pageNumber}
                    </div>
                    {multiDoc && (
                      <div className="text-[11px] text-slate-500 truncate">
                        {page.sourceDocument}
                      </div>
                    )}
                  </div>

                  <span className={`inline-flex items-center gap-1 text-xs ${statusColor} whitespace-nowrap shrink-0`}>
                    {statusIcon}
                    <span>{statusLabel}</span>
                  </span>
                </button>
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}
