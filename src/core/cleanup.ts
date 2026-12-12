import type { RepeatedLineCandidate } from './types';

export interface PageTextInput {
  pageId: string;
  label: string;
  text: string;
}

/**
 * Normalizes a header/footer line by collapsing whitespace and masking standalone
 * numeric counters (e.g., "Page 4 of 20" -> "page # of #") so running page numbers
 * still group together for user review.
 */
export function normalizeRepeatedLine(line: string): string {
  return line
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\b\d+\b/g, '#')
    .toLowerCase();
}

export function detectRepeatedLines(
  pages: PageTextInput[],
  options: {
    edgeLineCount?: number;
    minPages?: number;
    minPageRatio?: number;
  } = {}
): RepeatedLineCandidate[] {
  const edgeLineCount = options.edgeLineCount ?? 3;
  const nonEmptyPages = pages.filter((p) => p.text.trim().length > 0);
  if (nonEmptyPages.length < 3) return [];

  const minPages = Math.max(
    options.minPages ?? 3,
    Math.ceil(nonEmptyPages.length * (options.minPageRatio ?? 0.3))
  );

  type Bucket = {
    position: 'header' | 'footer';
    normalizedPattern: string;
    sampleText: string;
    pageIds: Set<string>;
    labels: Set<string>;
    occurrences: number;
  };

  const buckets = new Map<string, Bucket>();

  for (const page of nonEmptyPages) {
    const lines = page.text
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length > 0);

    if (lines.length === 0) continue;

    const halfCount = lines.length === 1 ? 1 : Math.min(edgeLineCount, Math.floor(lines.length / 2));
    const topLines = lines.slice(0, halfCount);
    const bottomLines = lines.length === 1 ? [] : lines.slice(lines.length - halfCount);

    const recordCandidate = (position: 'header' | 'footer', rawLine: string) => {
      if (rawLine.length > 140) return;
      const normalized = normalizeRepeatedLine(rawLine);
      if (!normalized || normalized.length < 2) return;

      const key = `${position}::${normalized}`;
      const existing = buckets.get(key);
      if (existing) {
        existing.pageIds.add(page.pageId);
        existing.labels.add(page.label);
        existing.occurrences += 1;
      } else {
        buckets.set(key, {
          position,
          normalizedPattern: normalized,
          sampleText: rawLine,
          pageIds: new Set([page.pageId]),
          labels: new Set([page.label]),
          occurrences: 1,
        });
      }
    };

    for (const line of topLines) recordCandidate('header', line);
    for (const line of bottomLines) recordCandidate('footer', line);
  }

  const candidates: RepeatedLineCandidate[] = [];
  for (const [id, bucket] of buckets.entries()) {
    if (bucket.pageIds.size >= minPages) {
      candidates.push({
        id,
        position: bucket.position,
        normalizedPattern: bucket.normalizedPattern,
        sampleText: bucket.sampleText,
        matchedPageIds: Array.from(bucket.pageIds),
        matchedLabels: Array.from(bucket.labels),
        occurrences: bucket.occurrences,
        approved: false,
      });
    }
  }

  candidates.sort((a, b) => {
    if (a.position !== b.position) return a.position === 'header' ? -1 : 1;
    return b.matchedPageIds.length - a.matchedPageIds.length;
  });

  return candidates;
}

/**
 * Applies approved header/footer removals non-destructively to a page's text,
 * checking only the edge lines (top/bottom) so matching prose in the middle of a page
 * is not accidentally stripped.
 */
export function applyApprovedLineRemovals(
  text: string,
  approvedCandidates: RepeatedLineCandidate[],
  edgeLineCount = 3
): string {
  const activeCandidates = approvedCandidates.filter((c) => c.approved);
  if (!text.trim() || activeCandidates.length === 0) return text;

  const headerPatterns = new Set(
    activeCandidates.filter((c) => c.position === 'header').map((c) => c.normalizedPattern)
  );
  const footerPatterns = new Set(
    activeCandidates.filter((c) => c.position === 'footer').map((c) => c.normalizedPattern)
  );

  const rawLines = text.split(/\r?\n/);

  const nonEmptyIndices: number[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    if (rawLines[i].trim().length > 0) {
      nonEmptyIndices.push(i);
    }
  }

  if (nonEmptyIndices.length === 0) return text;

  const halfCount =
    nonEmptyIndices.length === 1
      ? 1
      : Math.min(edgeLineCount, Math.floor(nonEmptyIndices.length / 2));

  const topCandidateIndices = new Set(nonEmptyIndices.slice(0, halfCount));
  const bottomCandidateIndices = new Set(
    nonEmptyIndices.length === 1 ? [] : nonEmptyIndices.slice(nonEmptyIndices.length - halfCount)
  );

  const keptLines: string[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim();
    if (trimmed.length === 0) {
      keptLines.push(rawLines[i]);
      continue;
    }

    const normalized = normalizeRepeatedLine(trimmed);
    const removeAsHeader = topCandidateIndices.has(i) && headerPatterns.has(normalized);
    const removeAsFooter = bottomCandidateIndices.has(i) && footerPatterns.has(normalized);

    if (!removeAsHeader && !removeAsFooter) {
      keptLines.push(rawLines[i]);
    }
  }

  return keptLines.join('\n').replace(/^\n+|\n+$/g, '').trim();
}
