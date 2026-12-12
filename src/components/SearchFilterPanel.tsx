import { useMemo, useState } from 'react';
import { Check, Crosshair, Search, X } from 'lucide-react';
import type {
  DocumentRecord,
  HighlightTarget,
  PageRecord,
  RepeatedLineCandidate,
} from '../core/types';
import {
  scorePagesBM25,
  selectPageIdsWithContext,
  selectTopSearchResultIds,
} from '../core/search';
import { resolveEffectivePageText } from '../core/tables';

interface SearchFilterPanelProps {
  documents: DocumentRecord[];
  pages: PageRecord[];
  approvedRemovals: RepeatedLineCandidate[];
  onInspectPage: (pageId: string, highlightTarget?: HighlightTarget) => void;
  onTogglePageSelected: (pageId: string) => void;
  onApplySelectedPageIds: (pageIds: string[]) => void;
  onSelectAllPages: () => void;
}

export function SearchFilterPanel({
  documents,
  pages,
  approvedRemovals,
  onInspectPage,
  onTogglePageSelected,
  onApplySelectedPageIds,
  onSelectAllPages,
}: SearchFilterPanelProps) {
  const [query, setQuery] = useState('');
  const [selectedDocId, setSelectedDocId] = useState<string>('all');
  const [pageRangeText, setPageRangeText] = useState<string>('');
  const [includeAdjacent, setIncludeAdjacent] = useState(true);
  const [showSurrounding, setShowSurrounding] = useState(false);

  // Indexes the live active text of each page (native or OCR, with approved cleanup and user edits).
  const searchablePages = useMemo(
    () =>
      pages.map((p) => ({
        pageId: p.id,
        documentId: p.documentId,
        sourceDocument: p.sourceDocument,
        pageNumber: p.pageNumber,
        text: resolveEffectivePageText(p, approvedRemovals),
      })),
    [pages, approvedRemovals]
  );

  const results = useMemo(
    () =>
      scorePagesBM25(searchablePages, query, {
        filters: {
          documentIds: selectedDocId === 'all' ? undefined : [selectedDocId],
          pageRangeText,
        },
      }),
    [searchablePages, query, selectedDocId, pageRangeText]
  );

  const pageMap = useMemo(() => new Map(pages.map((p) => [p.id, p])), [pages]);
  const hasQuery = query.trim().length > 0;
  const queryHasPunctuation = /[^\p{L}\p{N}\s]/u.test(query.trim());

  return (
    <section
      aria-label="Multi-document local hybrid search and filtering"
      className="bg-white border border-slate-200 rounded-lg flex flex-col min-w-0"
    >
      <div className="p-4 border-b border-slate-200 space-y-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Multi-Document Local Search &amp; Page Filtering (BM25 + Literal)
          </h2>
          <p className="text-xs text-slate-600 mt-1 leading-relaxed">
            Searches the active text across {documents.length} PDF{documents.length === 1 ? '' : 's'}{' '}
            (including edits and OCR text when selected) using case-insensitive, Unicode-normalized
            literal matching alongside Okapi BM25. Exact phrases and whole words rank above partial
            substring matches inside longer words. Space-separated queries match multi-word phrases
            and overlapping terms; punctuation such as <span className="font-mono">/</span> in{' '}
            <span className="font-mono">Myu/LLM</span> is matched literally rather than treated as an{' '}
            <span className="font-mono">OR</span> or wildcard operator. Optional local semantic search
            is documented as a future enhancement (no external embedding APIs).
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
          <div className="relative md:col-span-6">
            <Search
              className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search exact words, phrases, substrings (e.g. Myu, LLM, Myu/LLM)..."
              aria-label="Search keywords and substrings across loaded PDFs"
              className="w-full pl-9 pr-9 py-2 text-sm bg-white border border-slate-300 rounded-md focus-visible:outline-2 focus-visible:outline-blue-700"
            />
            {hasQuery && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search query"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="md:col-span-3">
            <label htmlFor="search-doc-filter" className="sr-only">
              Filter by document
            </label>
            <select
              id="search-doc-filter"
              value={selectedDocId}
              onChange={(e) => setSelectedDocId(e.target.value)}
              className="w-full py-2 px-2.5 text-xs bg-white border border-slate-300 rounded-md focus-visible:outline-2 focus-visible:outline-blue-700"
            >
              <option value="all">All documents ({documents.length})</option>
              {documents.map((doc) => (
                <option key={doc.id} value={doc.id}>
                  {doc.filename} ({doc.pageCount}p)
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-3">
            <label htmlFor="search-page-range" className="sr-only">
              Filter by page range (e.g. 1-5, 8)
            </label>
            <input
              id="search-page-range"
              type="text"
              value={pageRangeText}
              onChange={(e) => setPageRangeText(e.target.value)}
              placeholder="Page range (e.g. 1-5, 8)"
              className="w-full px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md focus-visible:outline-2 focus-visible:outline-blue-700"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeAdjacent}
                onChange={(e) => setIncludeAdjacent(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
              />
              <span>Include ±1 adjacent pages per document</span>
            </label>

            <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showSurrounding}
                onChange={(e) => setShowSurrounding(e.target.checked)}
                className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
              />
              <span>Include surrounding text in snippets</span>
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {hasQuery ? (
            <>
              <button
                type="button"
                disabled={results.length === 0}
                onClick={() =>
                  onApplySelectedPageIds(
                    selectTopSearchResultIds(results, 3, pages, includeAdjacent)
                  )
                }
                className="px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-40 whitespace-nowrap"
              >
                Select Top 3{includeAdjacent ? ' + Context' : ''}
              </button>
              <button
                type="button"
                disabled={results.length === 0}
                onClick={() =>
                  onApplySelectedPageIds(
                    selectTopSearchResultIds(results, 5, pages, includeAdjacent)
                  )
                }
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md disabled:opacity-40 whitespace-nowrap"
              >
                Select Top 5{includeAdjacent ? ' + Context' : ''}
              </button>
              <button
                type="button"
                disabled={results.length === 0}
                onClick={() =>
                  onApplySelectedPageIds(
                    selectPageIdsWithContext(
                      results.map((r) => r.pageId),
                      pages,
                      includeAdjacent
                    )
                  )
                }
                className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md disabled:opacity-40 whitespace-nowrap"
              >
                Select All Matches ({results.length})
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onSelectAllPages}
              className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
            >
              Work With All {pages.length} Pages
            </button>
          )}
        </div>
      </div>

      <div className="divide-y divide-slate-200">
        {!hasQuery ? (
          <div className="p-8 text-center text-sm text-slate-600">
            Enter keywords or substrings above to search across loaded PDFs, or leave empty to work
            with all <span className="font-medium tabular-nums text-slate-900">{pages.length}</span>{' '}
            pages using the Review Queue checkboxes.
          </div>
        ) : results.length === 0 ? (
          <div className="p-8 text-center space-y-1.5">
            <p className="text-sm font-medium text-slate-900">
              No matches found in currently extracted active text
            </p>
            <p className="text-xs text-slate-600 max-w-lg mx-auto leading-relaxed">
              This does not guarantee the term is absent from the PDF: visible text on scanned or
              graphical pages may not have been extracted or OCRed yet, or document/page filters
              may exclude matching pages.
              {queryHasPunctuation
                ? ' Punctuation such as "/" is matched literally—replace punctuation with spaces to search individual words.'
                : ''}
            </p>
          </div>
        ) : (
          results.map((result) => {
            const page = pageMap.get(result.pageId);
            const isSelected = Boolean(page?.selected);

            return (
              <div
                key={result.pageId}
                className="p-4 hover:bg-slate-50/70 transition-colors flex flex-col gap-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2.5 text-sm">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isSelected}
                      aria-label={`Include ${result.citation} in output`}
                      onClick={() => onTogglePageSelected(result.pageId)}
                      className={`w-5 h-5 rounded border flex items-center justify-center shrink-0 ${
                        isSelected
                          ? 'bg-blue-700 border-blue-700 text-white'
                          : 'bg-white border-slate-300 text-transparent hover:border-slate-400'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                    <span className="font-semibold text-slate-900 tabular-nums">
                      [{result.citation}]
                    </span>
                    <span
                      className={`text-xs font-medium ${
                        result.matchKind === 'exact_phrase' || result.matchKind === 'whole_word'
                          ? 'text-blue-800'
                          : 'text-amber-800'
                      }`}
                    >
                      {result.matchLabel}
                    </span>
                    <span className="text-xs text-slate-500 tabular-nums">
                      {result.bm25Score > 0
                        ? `BM25 ${result.bm25Score.toFixed(2)}`
                        : `Literal (${result.literalMatchCount} hit${result.literalMatchCount === 1 ? '' : 's'})`}
                      {' · '}Matched: {result.matchedTerms.join(', ')}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      onInspectPage(result.pageId, {
                        pageId: result.pageId,
                        queryText: query,
                        label: result.citation,
                      })
                    }
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-blue-700 hover:bg-blue-50 rounded-md whitespace-nowrap"
                  >
                    <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Open &amp; Locate on Page</span>
                  </button>
                </div>

                {result.snippets.length > 0 && (
                  <div className="pl-8 space-y-1.5">
                    {result.snippets.map((snippet, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() =>
                          onInspectPage(result.pageId, {
                            pageId: result.pageId,
                            queryText: query,
                            label: result.citation,
                          })
                        }
                        className="block w-full text-left text-xs leading-relaxed text-slate-700 hover:bg-blue-50/50 rounded px-1.5 py-1 -mx-1.5 transition-colors"
                      >
                        {showSurrounding ? (
                          <span>{snippet.surroundingText}</span>
                        ) : (
                          snippet.segments.map((seg, segIdx) =>
                            seg.highlighted ? (
                              <mark
                                key={segIdx}
                                className="bg-amber-200/80 text-slate-900 px-0.5 rounded-sm font-medium"
                              >
                                {seg.text}
                              </mark>
                            ) : (
                              <span key={segIdx}>{seg.text}</span>
                            )
                          )
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
