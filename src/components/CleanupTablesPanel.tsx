import { useEffect, useState } from 'react';
import { AlertTriangle, Check, RefreshCw, RotateCcw, Save, Table2 } from 'lucide-react';
import type { PageRecord, RepeatedLineCandidate } from '../core/types';
import { applyApprovedLineRemovals } from '../core/cleanup';
import { formatPassageCitation } from '../core/review';
import {
  formatRawTextAsCsv,
  formatRawTextAsMarkdownTable,
  formatRawTextAsPlainTable,
} from '../core/tables';

interface CleanupTablesPanelProps {
  pages: PageRecord[];
  activePageId: string;
  candidates: RepeatedLineCandidate[];
  onToggleCandidateApproved: (id: string) => void;
  onRefreshCandidates: () => void;
  onClearAllApprovals: () => void;
  onSelectActivePage: (pageId: string) => void;
  onSaveManualEdit: (pageId: string, text: string) => void;
  onClearManualEdit: (pageId: string) => void;
}

export function CleanupTablesPanel({
  pages,
  activePageId,
  candidates,
  onToggleCandidateApproved,
  onRefreshCandidates,
  onClearAllApprovals,
  onSelectActivePage,
  onSaveManualEdit,
  onClearManualEdit,
}: CleanupTablesPanelProps) {
  const [previewSamplePageId, setPreviewSamplePageId] = useState<string | null>(null);
  const activePage = pages.find((p) => p.id === activePageId) ?? pages[0];

  const baseSourceText = activePage
    ? activePage.activeSource === 'ocr'
      ? activePage.ocrText
      : activePage.nativeText
    : '';
  const cleanedDefaultText = applyApprovedLineRemovals(baseSourceText, candidates);
  const currentEffectiveText =
    activePage && typeof activePage.manualEdit === 'string'
      ? activePage.manualEdit
      : cleanedDefaultText;

  const [draftText, setDraftText] = useState<string>(currentEffectiveText);
  const [savedBanner, setSavedBanner] = useState<boolean>(false);

  useEffect(() => {
    setDraftText(currentEffectiveText);
    setSavedBanner(false);
  }, [activePage?.id, activePage?.activeSource, activePage?.manualEdit, candidates]);

  const approvedCount = candidates.filter((c) => c.approved).length;
  const tablePages = pages.filter((p) => p.hasTableLikeLines);

  const inspectedPreviewPage =
    pages.find((p) => p.id === previewSamplePageId) ??
    pages.find((p) => candidates.some((c) => c.matchedPageIds.includes(p.id))) ??
    activePage;

  const previewRaw = inspectedPreviewPage
    ? inspectedPreviewPage.activeSource === 'ocr'
      ? inspectedPreviewPage.ocrText
      : inspectedPreviewPage.nativeText
    : '';
  const previewAfter = applyApprovedLineRemovals(previewRaw, candidates);

  return (
    <div className="space-y-6">
      {/* 1. Repeated Headers & Footers Cleanup */}
      <section
        aria-label="Repeated headers and footers cleanup"
        className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Repeated Headers &amp; Footers Preview
            </h2>
            <p className="text-xs text-slate-600 mt-1">
              Detects lines repeated across top or bottom edges of multiple pages. Checked items are
              removed non-destructively from the output; original native and OCR text remain intact.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRefreshCandidates}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Rescan Pages</span>
            </button>
            {approvedCount > 0 && (
              <button
                type="button"
                onClick={onClearAllApprovals}
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
              >
                Reset Approvals ({approvedCount})
              </button>
            )}
          </div>
        </div>

        <div className="p-3 bg-amber-50 border border-amber-200 rounded-md flex items-start gap-2.5 text-xs text-amber-900">
          <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
          <span>
            Warning: Repeated header or footer lines can contain important dates, revision numbers,
            document titles, confidentiality notices, or qualifications. Review each line before
            approving removal.
          </span>
        </div>

        {candidates.length === 0 ? (
          <p className="text-sm text-slate-600 py-3">
            No repeated header or footer candidates were detected across 3 or more pages.
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 items-start">
            <div className="border border-slate-200 rounded-md divide-y divide-slate-200 max-h-72 overflow-y-auto">
              {candidates.map((cand) => (
                <label
                  key={cand.id}
                  className="flex items-start gap-3 p-3 hover:bg-slate-50 cursor-pointer"
                >
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={cand.approved}
                    onClick={() => onToggleCandidateApproved(cand.id)}
                    className={`mt-0.5 w-5 h-5 rounded border flex items-center justify-center shrink-0 ${
                      cand.approved
                        ? 'bg-blue-700 border-blue-700 text-white'
                        : 'bg-white border-slate-300 text-transparent'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-mono text-slate-900 break-words">
                      {cand.sampleText}
                    </div>
                    <div className="text-xs text-slate-500 mt-1 tabular-nums">
                      {cand.position === 'header' ? 'Top header' : 'Bottom footer'} ·{' '}
                      {cand.matchedPageIds.length} pages (e.g.{' '}
                      {cand.matchedLabels.slice(0, 3).join('; ')}
                      {cand.matchedLabels.length > 3 ? '…' : ''})
                    </div>
                  </div>
                </label>
              ))}
            </div>

            {inspectedPreviewPage && (
              <div className="border border-slate-200 rounded-md p-3 bg-slate-50/70 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 truncate">
                    Preview ({formatPassageCitation(inspectedPreviewPage.sourceDocument, inspectedPreviewPage.pageNumber)})
                  </span>
                  <select
                    aria-label="Preview page for header/footer cleanup"
                    value={inspectedPreviewPage.id}
                    onChange={(e) => setPreviewSamplePageId(e.target.value)}
                    className="text-xs bg-white border border-slate-300 rounded px-2 py-1 max-w-[200px]"
                  >
                    {pages.map((p) => (
                      <option key={p.id} value={p.id}>
                        {formatPassageCitation(p.sourceDocument, p.pageNumber)}
                      </option>
                    ))}
                  </select>
                </div>
                <pre className="text-xs font-mono text-slate-700 whitespace-pre-wrap break-words max-h-56 overflow-y-auto bg-white border border-slate-200 rounded p-2.5">
                  {previewAfter || '(No text on this page)'}
                </pre>
              </div>
            )}
          </div>
        )}
      </section>

      {/* 2. Manual Table Cleanup Workspace */}
      {activePage && (
        <section
          aria-label="Manual table cleanup editor"
          className="bg-white border border-slate-200 rounded-lg p-5 space-y-4"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Table2 className="w-4 h-4 text-slate-700" aria-hidden="true" />
                <h2 className="text-base font-semibold text-slate-900">
                  Manual Table &amp; Page Text Cleanup
                </h2>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                PDF.js alone does not reliably reconstruct complex tables, merged cells, or nested
                headers. Automatic table reconstruction is not implemented—use this editor to clean
                up table-like text into Markdown, CSV, or plain aligned text.
              </p>
            </div>

            <div className="flex items-center gap-2">
              <label htmlFor="table-page-select" className="text-xs text-slate-600 whitespace-nowrap">
                Editing page:
              </label>
              <select
                id="table-page-select"
                value={activePage.id}
                onChange={(e) => onSelectActivePage(e.target.value)}
                className="text-xs bg-white border border-slate-300 rounded-md px-2.5 py-1.5 font-medium max-w-[280px]"
              >
                {pages.map((p) => (
                  <option key={p.id} value={p.id}>
                    {formatPassageCitation(p.sourceDocument, p.pageNumber)}
                    {p.hasTableLikeLines ? ' (Table-like spacing)' : ''}
                    {typeof p.manualEdit === 'string' ? ' (Edited)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {tablePages.length > 0 && (
            <div className="text-xs text-slate-600 flex flex-wrap items-center gap-1.5">
              <span>Pages with tabular spacing detected:</span>
              {tablePages.slice(0, 10).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => onSelectActivePage(p.id)}
                  className={`px-2 py-0.5 rounded border text-xs tabular-nums ${
                    p.id === activePage.id
                      ? 'border-blue-700 bg-blue-50 text-blue-800 font-medium'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {p.sourceDocument} · p. {p.pageNumber}
                </button>
              ))}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDraftText((prev) => formatRawTextAsMarkdownTable(prev))}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-300 hover:bg-slate-100 rounded-md whitespace-nowrap"
            >
              Convert Lines to Markdown Table
            </button>
            <button
              type="button"
              onClick={() => setDraftText((prev) => formatRawTextAsCsv(prev))}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-300 hover:bg-slate-100 rounded-md whitespace-nowrap"
            >
              Convert Lines to CSV
            </button>
            <button
              type="button"
              onClick={() => setDraftText((prev) => formatRawTextAsPlainTable(prev))}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-50 border border-slate-300 hover:bg-slate-100 rounded-md whitespace-nowrap"
            >
              Align Plain Columns
            </button>
            <button
              type="button"
              onClick={() => {
                onClearManualEdit(activePage.id);
                setDraftText(cleanedDefaultText);
                setSavedBanner(false);
              }}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Revert to Original Extracted</span>
            </button>
          </div>

          <textarea
            aria-label={`Editable text for ${formatPassageCitation(activePage.sourceDocument, activePage.pageNumber)}`}
            value={draftText}
            onChange={(e) => {
              setDraftText(e.target.value);
              setSavedBanner(false);
            }}
            rows={12}
            className="w-full p-3 text-xs font-mono leading-relaxed text-slate-900 bg-white border border-slate-300 rounded-md focus-visible:outline-2 focus-visible:outline-blue-700"
          />

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-slate-500">
              {savedBanner
                ? `Saved manual edit for ${formatPassageCitation(activePage.sourceDocument, activePage.pageNumber)} (original native/OCR text remains preserved).`
                : 'Tip: You can edit only the table lines here or paste a single table excerpt to reformat.'}
            </span>
            <button
              type="button"
              onClick={() => {
                onSaveManualEdit(activePage.id, draftText);
                setSavedBanner(true);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Save Page {activePage.pageNumber} Edit</span>
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
