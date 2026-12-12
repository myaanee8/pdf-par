import type { ApproximateHighlightBox, PageRecord, TextSpanBox } from './types';
import { normalizeForSearch } from './search';

export interface ApproximateHighlightResult {
  available: boolean;
  boxes: ApproximateHighlightBox[];
  message: string;
}

const TOKEN_RE = /[\p{L}\p{N}]+/gu;

function normalizeTokens(text: string): string[] {
  const m = normalizeForSearch(text).match(TOKEN_RE);
  return m ? m : [];
}

/**
 * Finds approximate normalized [0..1] highlight boxes on a PDF page using
 * stored PDF.js text span coordinates.
 * Handles exact phrases, whole tokens, partial-word substrings (e.g. "Myu" inside "MyuLLM"),
 * punctuation literals (e.g. "Myu/LLM"), and words split across adjacent PDF.js spans.
 * Never claims exact highlights when coordinates are unavailable, rotated, or OCR-only.
 */
export function locateApproximateHighlights(
  page: PageRecord,
  targetText: string
): ApproximateHighlightResult {
  const normalizedTarget = normalizeForSearch(targetText);
  const queryTokens = normalizeTokens(targetText);
  if (!normalizedTarget) {
    return {
      available: false,
      boxes: [],
      message: 'Select a search result or passage to highlight on the source page.',
    };
  }

  if (page.activeSource === 'ocr') {
    return {
      available: false,
      boxes: [],
      message:
        'Approximate highlight unavailable because this page uses local OCR text without PDF.js text coordinates. Showing source page.',
    };
  }

  if (page.coordinatesReliable === false || !page.textSpans || page.textSpans.length === 0) {
    return {
      available: false,
      boxes: [],
      message:
        'Approximate highlight unavailable because PDF.js did not provide reliable coordinates for this page. Showing source page.',
    };
  }

  const spans = page.textSpans;
  const matchedSpans = new Set<TextSpanBox>();
  const targetHasPunctuation = /[^\p{L}\p{N}\s]/u.test(normalizedTarget);

  // 1. Direct normalized substring check on individual spans and adjacent span joins
  const isShortOrLiteralQuery =
    targetHasPunctuation || queryTokens.length <= 2 || normalizedTarget.length <= 48;

  if (isShortOrLiteralQuery) {
    // Check single-span substring hits (catches "Myu" inside "MyuLLM", "Myu/LLM", etc.)
    for (const span of spans) {
      const spanNorm = normalizeForSearch(span.text);
      if (spanNorm && spanNorm.includes(normalizedTarget)) {
        matchedSpans.add(span);
        if (matchedSpans.size >= 30) break;
      }
    }

    // Check concatenated adjacent spans on similar horizontal lines for split fragments (e.g., "Myu" + "LLM")
    if (matchedSpans.size === 0) {
      for (let i = 0; i < spans.length; i++) {
        let combinedNoSpace = '';
        let combinedWithSpace = '';
        const windowSpans: TextSpanBox[] = [];
        const baseY = spans[i].y;
        const lineTol = Math.max(0.02, spans[i].height * 1.1);

        for (let j = i; j < Math.min(spans.length, i + 8); j++) {
          const s = spans[j];
          if (Math.abs(s.y - baseY) > lineTol) break;
          const sNorm = normalizeForSearch(s.text);
          if (!sNorm) continue;
          combinedNoSpace += sNorm;
          combinedWithSpace = combinedWithSpace ? `${combinedWithSpace} ${sNorm}` : sNorm;
          windowSpans.push(s);

          if (
            combinedNoSpace.includes(normalizedTarget) ||
            combinedWithSpace.includes(normalizedTarget)
          ) {
            for (const ws of windowSpans) matchedSpans.add(ws);
            break;
          }
        }
        if (matchedSpans.size >= 30) break;
      }
    }
  }

  // 2. Contiguous multi-word sequence matching for passages or multi-word queries
  if (matchedSpans.size === 0 && !targetHasPunctuation && queryTokens.length >= 2) {
    const indexedTokens: { token: string; span: TextSpanBox }[] = [];
    for (const span of spans) {
      for (const token of normalizeTokens(span.text)) {
        indexedTokens.push({ token, span });
      }
    }

    const windowSize = Math.min(6, queryTokens.length);
    const anchor = queryTokens.slice(0, windowSize);
    for (let i = 0; i <= indexedTokens.length - windowSize; i++) {
      let match = true;
      for (let j = 0; j < windowSize; j++) {
        if (indexedTokens[i + j].token !== anchor[j]) {
          match = false;
          break;
        }
      }
      if (match) {
        const highlightLen = Math.min(queryTokens.length, 24);
        for (let k = 0; k < highlightLen && i + k < indexedTokens.length; k++) {
          matchedSpans.add(indexedTokens[i + k].span);
        }
        break;
      }
    }
  }

  // 3. Fallback: match individual non-punctuation query terms as whole tokens or substrings
  if (matchedSpans.size === 0 && !targetHasPunctuation && queryTokens.length > 0) {
    const terms = queryTokens.filter((t) => t.length >= 2 || queryTokens.length === 1);
    for (const span of spans) {
      const spanNorm = normalizeForSearch(span.text);
      if (!spanNorm) continue;
      if (terms.some((t) => spanNorm.includes(t))) {
        matchedSpans.add(span);
        if (matchedSpans.size >= 30) break;
      }
    }
  }

  if (matchedSpans.size === 0) {
    return {
      available: false,
      boxes: [],
      message:
        'Approximate highlight unavailable for edited or reformatted text on this page. Showing source page.',
    };
  }

  const boxes: ApproximateHighlightBox[] = Array.from(matchedSpans).map((span) => ({
    x: Math.max(0, span.x - 0.004),
    y: Math.max(0, span.y - 0.003),
    width: Math.min(1, span.width + 0.008),
    height: Math.min(1, span.height + 0.006),
  }));

  return {
    available: true,
    boxes,
    message: `Showing ${boxes.length} approximate highlight region${boxes.length === 1 ? '' : 's'} from PDF.js coordinates.`,
  };
}
