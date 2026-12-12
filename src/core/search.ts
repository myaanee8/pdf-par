import type {
  PageRecord,
  SearchMatchKind,
  SearchResult,
  SearchSnippetItem,
  SearchSnippetSegment,
} from './types';
import { formatPassageCitation, makePageId } from './review';

export interface SearchablePage {
  pageId: string;
  documentId: string;
  sourceDocument: string;
  pageNumber: number;
  text: string;
}

export interface SearchFilterOptions {
  documentIds?: string[];
  pageRangeText?: string;
  minPage?: number | null;
  maxPage?: number | null;
}

const TOKEN_REGEX = /[\p{L}\p{N}]+/gu;
const WORD_CHAR_REGEX = /[\p{L}\p{N}]/u;
const PUNCTUATION_REGEX = /[^\p{L}\p{N}\s]/u;
const INVISIBLE_CHAR_REGEX = /[\u00AD\u200B\u200C\u200D\uFEFF]/;

/**
 * Normalizes text consistently for search indexing and querying:
 * - Unicode NFKC (folds compatibility forms/ligatures such as ﬁ -> fi)
 * - Strips invisible zero-width and soft-hyphen artifacts
 * - Collapses all whitespace runs into single ASCII spaces
 * - Lowercases consistently
 */
export function normalizeForSearch(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[\u00AD\u200B\u200C\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function tokenizeText(text: string): string[] {
  const normalized = normalizeForSearch(text);
  const matches = normalized.match(TOKEN_REGEX);
  return matches ? matches : [];
}

export interface NormalizedSearchView {
  compactDisplay: string;
  normalized: string;
  normToOrigStart: number[];
  normToOrigEnd: number[];
}

/**
 * Produces both a clean display string (preserving original case and Unicode forms)
 * and a normalized lowercase/NFKC string with character index mappings back to compactDisplay.
 */
export function buildNormalizedSearchView(originalText: string): NormalizedSearchView {
  // Build compactDisplay with collapsed single spaces and stripped invisible chars
  const displayChars: string[] = [];
  let inWhitespace = true; // trims leading whitespace

  for (const ch of originalText) {
    if (INVISIBLE_CHAR_REGEX.test(ch)) continue;
    if (/\s/.test(ch)) {
      if (!inWhitespace) {
        displayChars.push(' ');
        inWhitespace = true;
      }
    } else {
      displayChars.push(ch);
      inWhitespace = false;
    }
  }
  if (displayChars.length > 0 && displayChars[displayChars.length - 1] === ' ') {
    displayChars.pop();
  }

  const compactDisplay = displayChars.join('');
  let normalized = '';
  const normToOrigStart: number[] = [];
  const normToOrigEnd: number[] = [];

  let origOffset = 0;
  for (const cp of compactDisplay) {
    const cpLen = cp.length;
    const normCp = cp.normalize('NFKC').toLowerCase();
    for (let i = 0; i < normCp.length; i++) {
      normalized += normCp[i];
      normToOrigStart.push(origOffset);
      normToOrigEnd.push(origOffset + cpLen);
    }
    origOffset += cpLen;
  }

  return {
    compactDisplay,
    normalized,
    normToOrigStart,
    normToOrigEnd,
  };
}

function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && WORD_CHAR_REGEX.test(ch));
}

interface MatchRange {
  start: number;
  end: number;
  wholeBounded: boolean;
}

function findLiteralOccurrences(haystack: string, needle: string): MatchRange[] {
  if (!needle) return [];
  const ranges: MatchRange[] = [];
  let pos = 0;
  while (pos <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, pos);
    if (idx === -1) break;
    const end = idx + needle.length;
    const before = idx > 0 ? haystack[idx - 1] : undefined;
    const after = end < haystack.length ? haystack[end] : undefined;
    ranges.push({
      start: idx,
      end,
      wholeBounded: !isWordChar(before) && !isWordChar(after),
    });
    pos = idx + Math.max(1, needle.length);
  }
  return ranges;
}

function mergeOrigRanges(ranges: { start: number; end: number }[]): { start: number; end: number }[] {
  if (ranges.length === 0) return [];
  const sorted = [...ranges].sort((a, b) => a.start - b.start || b.end - a.end);
  const merged: { start: number; end: number }[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const last = merged[merged.length - 1];
    const curr = sorted[i];
    if (curr.start <= last.end) {
      last.end = Math.max(last.end, curr.end);
    } else {
      merged.push({ ...curr });
    }
  }
  return merged;
}

/**
 * Parses comma-separated page numbers and ranges like "1-3, 5, 8-10".
 * Returns null when the input is blank (meaning no range filter).
 */
export function parsePageRangeFilter(rangeText: string): Set<number> | null {
  const trimmed = rangeText.trim();
  if (!trimmed) return null;

  const allowed = new Set<number>();
  const parts = trimmed.split(',');
  for (const part of parts) {
    const token = part.trim();
    if (!token) continue;
    const dashMatch = /^(\d+)\s*-\s*(\d+)$/.exec(token);
    if (dashMatch) {
      const a = Number(dashMatch[1]);
      const b = Number(dashMatch[2]);
      const start = Math.min(a, b);
      const end = Math.max(a, b);
      for (let p = start; p <= end && p - start <= 2000; p++) {
        if (p >= 1) allowed.add(p);
      }
    } else if (/^\d+$/.test(token)) {
      const p = Number(token);
      if (p >= 1) allowed.add(p);
    }
  }

  return allowed.size > 0 ? allowed : null;
}

export function filterSearchablePages(
  pages: SearchablePage[],
  filters: SearchFilterOptions = {}
): SearchablePage[] {
  const docSet =
    filters.documentIds && filters.documentIds.length > 0
      ? new Set(filters.documentIds)
      : null;
  const rangeSet = filters.pageRangeText ? parsePageRangeFilter(filters.pageRangeText) : null;

  return pages.filter((p) => {
    if (docSet && !docSet.has(p.documentId)) return false;
    if (rangeSet && !rangeSet.has(p.pageNumber)) return false;
    if (typeof filters.minPage === 'number' && p.pageNumber < filters.minPage) return false;
    if (typeof filters.maxPage === 'number' && p.pageNumber > filters.maxPage) return false;
    return true;
  });
}

function getTierPriority(result: Pick<SearchResult, 'matchKind' | 'matchedWholeTerms'>): number {
  switch (result.matchKind) {
    case 'exact_phrase':
      return 6;
    case 'whole_word':
      return 5;
    case 'all_terms':
      return 4;
    case 'some_terms':
      return result.matchedWholeTerms.length > 0 ? 3 : 1;
    case 'partial_word':
      return 2;
  }
}

/**
 * Hybrid local search combining Okapi BM25 whole-token scoring with case-insensitive,
 * Unicode-normalized literal and partial-word substring matching.
 *
 * Rules:
 * - Punctuation queries (e.g., "Myu/LLM"): matched strictly as literal strings (no silent OR/AND).
 * - Single-word queries without punctuation: returns exact whole-word matches above partial-word
 *   substring matches (e.g., "Myu" or "LLM" finds "MyuLLM"), never dropping BM25=0 literal hits.
 * - Multi-word queries without punctuation: ranks exact phrase > all whole words > all terms
 *   (including partial substrings) > partial term overlap.
 */
export function scorePagesBM25(
  pages: SearchablePage[],
  query: string,
  options: {
    k1?: number;
    b?: number;
    maxSnippetsPerPage?: number;
    filters?: SearchFilterOptions;
  } = {}
): SearchResult[] {
  const k1 = options.k1 ?? 1.2;
  const b = options.b ?? 0.75;
  const maxSnippets = options.maxSnippetsPerPage ?? 2;

  const normalizedQuery = normalizeForSearch(query);
  const filteredPages = options.filters ? filterSearchablePages(pages, options.filters) : pages;

  if (!normalizedQuery || filteredPages.length === 0) {
    return [];
  }

  const queryHasPunctuation = PUNCTUATION_REGEX.test(normalizedQuery);
  const queryTokens = queryHasPunctuation
    ? []
    : Array.from(new Set(tokenizeText(normalizedQuery)));

  if (!queryHasPunctuation && queryTokens.length === 0) {
    return [];
  }

  const docs = filteredPages.map((page) => {
    const view = buildNormalizedSearchView(page.text);
    const tokens = view.normalized.match(TOKEN_REGEX) ?? [];
    const freq = new Map<string, number>();
    for (const token of tokens) {
      freq.set(token, (freq.get(token) ?? 0) + 1);
    }
    return {
      pageId: page.pageId,
      documentId: page.documentId,
      sourceDocument: page.sourceDocument,
      pageNumber: page.pageNumber,
      view,
      length: tokens.length,
      freq,
    };
  });

  const N = docs.length;
  const totalLength = docs.reduce((acc, doc) => acc + doc.length, 0);
  const avgdl = totalLength > 0 ? totalLength / N : 1;

  const df = new Map<string, number>();
  for (const term of queryTokens) {
    let count = 0;
    for (const doc of docs) {
      if ((doc.freq.get(term) ?? 0) > 0) count += 1;
    }
    df.set(term, count);
  }

  const results: SearchResult[] = [];
  const isMultiWordQuery = !queryHasPunctuation && queryTokens.length > 1;

  for (const doc of docs) {
    if (!doc.view.normalized) continue;

    // 1. Check literal phrase / substring occurrences of full normalizedQuery
    const fullLiteralRanges = findLiteralOccurrences(doc.view.normalized, normalizedQuery);
    const hasWholeBoundedFull = fullLiteralRanges.some((r) => r.wholeBounded);

    // 2. For non-punctuation queries, evaluate BM25 whole tokens + per-token substring matches
    let bm25Score = 0;
    const matchedWholeTerms: string[] = [];
    const matchedAnyTerms: string[] = [];
    const termNormRanges: MatchRange[] = [];

    if (!queryHasPunctuation) {
      for (const term of queryTokens) {
        const tf = doc.freq.get(term) ?? 0;
        if (tf > 0) {
          matchedWholeTerms.push(term);
          const docFreq = df.get(term) ?? 0;
          const idf = Math.log((N - docFreq + 0.5) / (docFreq + 0.5) + 1);
          const numerator = tf * (k1 + 1);
          const denominator = tf + k1 * (1 - b + b * (doc.length / avgdl));
          bm25Score += idf * (numerator / denominator);
        }

        const termRanges = findLiteralOccurrences(doc.view.normalized, term);
        if (termRanges.length > 0) {
          matchedAnyTerms.push(term);
          if (isMultiWordQuery) {
            termNormRanges.push(...termRanges);
          }
        }
      }
    }

    const literalMatchCount =
      fullLiteralRanges.length > 0 ? fullLiteralRanges.length : termNormRanges.length;

    // Determine whether this page matches at all
    if (queryHasPunctuation) {
      if (fullLiteralRanges.length === 0) continue;
    } else if (fullLiteralRanges.length === 0 && matchedAnyTerms.length === 0) {
      continue;
    }

    // 3. Determine transparent matchKind & label
    let matchKind: SearchMatchKind;
    let matchLabel: string;

    if (queryHasPunctuation) {
      if (hasWholeBoundedFull) {
        matchKind = 'exact_phrase';
        matchLabel = 'Exact phrase';
      } else {
        matchKind = 'partial_word';
        matchLabel = 'Partial word';
      }
    } else if (isMultiWordQuery) {
      if (fullLiteralRanges.length > 0 && hasWholeBoundedFull) {
        matchKind = 'exact_phrase';
        matchLabel = 'Exact phrase';
      } else if (matchedWholeTerms.length === queryTokens.length) {
        matchKind = 'whole_word';
        matchLabel = 'Whole word';
      } else if (matchedAnyTerms.length === queryTokens.length) {
        matchKind = 'all_terms';
        matchLabel = 'All terms (incl. partial)';
      } else if (matchedWholeTerms.length > 0) {
        matchKind = 'some_terms';
        matchLabel = 'Whole word (partial overlap)';
      } else {
        matchKind = 'some_terms';
        matchLabel = 'Partial word';
      }
    } else {
      // Single-word query
      if (hasWholeBoundedFull) {
        matchKind = 'whole_word';
        matchLabel = 'Whole word';
      } else {
        matchKind = 'partial_word';
        matchLabel = 'Partial word';
      }
    }

    const allHighlightNormRanges =
      fullLiteralRanges.length > 0 && (!isMultiWordQuery || hasWholeBoundedFull)
        ? fullLiteralRanges
        : [...fullLiteralRanges, ...termNormRanges];

    const matchedTermsOut = queryHasPunctuation
      ? [normalizedQuery]
      : matchedAnyTerms.length > 0
        ? matchedAnyTerms
        : [normalizedQuery];

    const compositeScore = Number(
      (
        (bm25Score > 0 ? bm25Score : 0) +
        (bm25Score === 0 ? Math.min(0.95, literalMatchCount * 0.1) : 0)
      ).toFixed(4)
    );

    results.push({
      pageId: doc.pageId,
      documentId: doc.documentId,
      sourceDocument: doc.sourceDocument,
      pageNumber: doc.pageNumber,
      citation: formatPassageCitation(doc.sourceDocument, doc.pageNumber),
      score: compositeScore,
      bm25Score: Number(bm25Score.toFixed(4)),
      matchKind,
      matchLabel,
      literalMatchCount,
      matchedWholeTerms,
      matchedTerms: matchedTermsOut,
      snippets: buildSnippetsFromNormRanges(doc.view, allHighlightNormRanges, maxSnippets),
    });
  }

  results.sort((a, b) => {
    const tierDiff = getTierPriority(b) - getTierPriority(a);
    if (tierDiff !== 0) return tierDiff;
    const wholeDiff = b.matchedWholeTerms.length - a.matchedWholeTerms.length;
    if (wholeDiff !== 0) return wholeDiff;
    const termDiff = b.matchedTerms.length - a.matchedTerms.length;
    if (termDiff !== 0) return termDiff;
    if (b.bm25Score !== a.bm25Score) return b.bm25Score - a.bm25Score;
    if (b.literalMatchCount !== a.literalMatchCount) {
      return b.literalMatchCount - a.literalMatchCount;
    }
    return (
      a.sourceDocument.localeCompare(b.sourceDocument) || a.pageNumber - b.pageNumber
    );
  });

  return results;
}

function buildSnippetsFromNormRanges(
  view: NormalizedSearchView,
  normRanges: { start: number; end: number }[],
  maxSnippets: number
): SearchSnippetItem[] {
  const { compactDisplay, normToOrigStart, normToOrigEnd } = view;
  if (!compactDisplay || normRanges.length === 0) return [];

  const origRanges: { start: number; end: number }[] = [];
  for (const r of normRanges) {
    if (r.start < 0 || r.end <= r.start || r.end - 1 >= normToOrigEnd.length) continue;
    origRanges.push({
      start: normToOrigStart[r.start],
      end: normToOrigEnd[r.end - 1],
    });
  }

  const merged = mergeOrigRanges(origRanges);
  if (merged.length === 0) return [];

  const chosenAnchors: { start: number; end: number }[] = [];
  for (const range of merged) {
    const tooClose = chosenAnchors.some((a) => Math.abs(a.start - range.start) < 120);
    if (!tooClose) {
      chosenAnchors.push(range);
      if (chosenAnchors.length >= maxSnippets) break;
    }
  }

  const snippets: SearchSnippetItem[] = [];

  for (const anchor of chosenAnchors) {
    const windowStart = Math.max(0, anchor.start - 65);
    const windowEnd = Math.min(compactDisplay.length, anchor.end + 125);

    const wideStart = Math.max(0, anchor.start - 220);
    const wideEnd = Math.min(compactDisplay.length, anchor.end + 320);
    const surroundingText =
      (wideStart > 0 ? '…' : '') +
      compactDisplay.slice(wideStart, wideEnd).trim() +
      (wideEnd < compactDisplay.length ? '…' : '');

    const segments: SearchSnippetSegment[] = [];
    if (windowStart > 0) {
      segments.push({ text: '…', highlighted: false });
    }

    let cursor = windowStart;
    for (const range of merged) {
      if (range.end <= windowStart || range.start >= windowEnd) continue;
      const hlStart = Math.max(windowStart, range.start);
      const hlEnd = Math.min(windowEnd, range.end);
      if (hlStart > cursor) {
        segments.push({
          text: compactDisplay.slice(cursor, hlStart),
          highlighted: false,
        });
      }
      if (hlEnd > hlStart) {
        segments.push({
          text: compactDisplay.slice(hlStart, hlEnd),
          highlighted: true,
        });
      }
      cursor = Math.max(cursor, hlEnd);
    }

    if (cursor < windowEnd) {
      segments.push({
        text: compactDisplay.slice(cursor, windowEnd),
        highlighted: false,
      });
    }
    if (windowEnd < compactDisplay.length) {
      segments.push({ text: '…', highlighted: false });
    }

    if (segments.length > 0) {
      snippets.push({ segments, surroundingText });
    }
  }

  return snippets;
}

/**
 * Produces plain-text snippet segments with highlight flags and wider surrounding text
 * using Unicode/case-normalized substring matching while preserving original display text.
 */
export function buildSafeSnippets(
  text: string,
  matchedTerms: string[],
  maxSnippets = 2
): SearchSnippetItem[] {
  if (!text || matchedTerms.length === 0) return [];
  const view = buildNormalizedSearchView(text);
  const ranges: MatchRange[] = [];
  for (const rawTerm of matchedTerms) {
    const term = normalizeForSearch(rawTerm);
    if (!term) continue;
    ranges.push(...findLiteralOccurrences(view.normalized, term));
  }
  return buildSnippetsFromNormRanges(view, ranges, maxSnippets);
}

/**
 * Resolves pageIds with optional +/-1 adjacent context pages strictly clamped
 * within each page's own source document.
 */
export function selectPageIdsWithContext(
  basePageIds: string[],
  allPages: Pick<PageRecord, 'id' | 'documentId' | 'pageNumber'>[],
  includeAdjacent: boolean
): string[] {
  const byId = new Map(allPages.map((p) => [p.id, p]));
  const docMaxPage = new Map<string, number>();
  for (const p of allPages) {
    docMaxPage.set(p.documentId, Math.max(docMaxPage.get(p.documentId) ?? 0, p.pageNumber));
  }

  const selectedIds = new Set<string>();
  for (const id of basePageIds) {
    const rec = byId.get(id);
    if (!rec) continue;
    selectedIds.add(rec.id);
    if (includeAdjacent) {
      const maxPage = docMaxPage.get(rec.documentId) ?? rec.pageNumber;
      if (rec.pageNumber - 1 >= 1) {
        const prevId = makePageId(rec.documentId, rec.pageNumber - 1);
        if (byId.has(prevId)) selectedIds.add(prevId);
      }
      if (rec.pageNumber + 1 <= maxPage) {
        const nextId = makePageId(rec.documentId, rec.pageNumber + 1);
        if (byId.has(nextId)) selectedIds.add(nextId);
      }
    }
  }

  return Array.from(selectedIds);
}

export function selectTopSearchResultIds(
  results: SearchResult[],
  topK: number,
  allPages: Pick<PageRecord, 'id' | 'documentId' | 'pageNumber'>[],
  includeAdjacent: boolean
): string[] {
  const topIds = results.slice(0, Math.max(0, topK)).map((r) => r.pageId);
  return selectPageIdsWithContext(topIds, allPages, includeAdjacent);
}
