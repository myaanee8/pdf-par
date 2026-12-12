import type {
  CitedPassage,
  PageRecord,
  PageReviewStatus,
  PageWarningFlag,
  RepeatedLineCandidate,
} from './types';
import { resolveEffectivePageText } from './tables';

export const LOW_OCR_CONFIDENCE_THRESHOLD = 75;

export function makePageId(documentId: string, pageNumber: number): string {
  return `${documentId}::${pageNumber}`;
}

export function formatPassageCitation(sourceDocument: string, pageNumber: number): string {
  const docName = sourceDocument.trim() || 'document.pdf';
  return `${docName}, page ${pageNumber}`;
}

export function formatInlineCitationTag(sourceDocument: string, pageNumber: number): string {
  return `[${formatPassageCitation(sourceDocument, pageNumber)}]`;
}

/**
 * Evaluates local heuristic warnings for a page and attaches explicit limitation
 * notes so users understand what each flag can miss or falsely trigger on.
 */
export function evaluatePageReviewFlags(
  page: PageRecord,
  approvedRemovals: RepeatedLineCandidate[] = []
): PageWarningFlag[] {
  const flags: PageWarningFlag[] = [];

  if (page.extractionStatus === 'error') {
    flags.push({
      kind: 'extraction_error',
      label: 'Extraction error',
      reason: page.extractionError || 'PDF.js failed to extract text from this page.',
      limitation:
        'An extraction error does not indicate whether the visual page is intact; inspect the rendered page image or run local OCR.',
    });
  }

  if (page.likelyScanned && !(page.activeSource === 'ocr' && page.ocrText.trim().length > 0)) {
    flags.push({
      kind: 'likely_scanned',
      label: 'May need OCR',
      reason: 'Fewer than 40 non-whitespace native characters were extracted.',
      limitation:
        'Character-count heuristic only: short cover pages, dividers, or image-only slides may trigger this flag unnecessarily, while pages with garbled embedded text above 40 characters will not be flagged.',
    });
  }

  if (
    page.activeSource === 'ocr' &&
    page.ocrStatus === 'done' &&
    typeof page.ocrConfidence === 'number' &&
    page.ocrConfidence < LOW_OCR_CONFIDENCE_THRESHOLD
  ) {
    flags.push({
      kind: 'low_ocr_confidence',
      label: `Low OCR confidence (${page.ocrConfidence}%)`,
      reason: `Tesseract mean confidence (${page.ocrConfidence}%) is below ${LOW_OCR_CONFIDENCE_THRESHOLD}%.`,
      limitation:
        'Mean confidence is a rough page-level average: high scores still miss misread digits, punctuation, or tables, and low scores can appear on stylized headers or technical symbols.',
    });
  }

  if (page.hasTableLikeLines) {
    flags.push({
      kind: 'table_spacing',
      label: 'Check table layout',
      reason: 'Multiple lines contain tabs or wide horizontal column gaps.',
      limitation:
        'Spacing heuristic cannot detect tightly packed borderless tables and may falsely flag indented lists, code blocks, or multi-column prose.',
    });
  }

  if (page.isDenseLayout) {
    flags.push({
      kind: 'dense_layout',
      label: 'Dense text / layout',
      reason: 'High character or line density (>= 3,500 chars or >= 70 lines) detected.',
      limitation:
        'Density alone does not distinguish clean long-form prose from cramped multi-column text or footnotes that extracted out of order.',
    });
  }

  if (page.hasSubstantialVisuals) {
    const imgCount = page.visualStats?.imageOps ?? 0;
    const vecCount = page.visualStats?.vectorOps ?? 0;
    flags.push({
      kind: 'visual_content',
      label: 'Visual content detected',
      reason: `Detected ${imgCount} image draw operation(s) and ${vecCount} vector path operation(s).`,
      limitation:
        'Operator-list heuristic counts drawing instructions, so decorative watermarks, repeated logos, or styled rules can trigger this flag even without charts or diagrams.',
    });
  }

  const effectiveText =
    page.extractionStatus === 'done'
      ? resolveEffectivePageText(page, approvedRemovals).trim()
      : '';
  if (page.extractionStatus === 'done' && effectiveText.length === 0 && !page.likelyScanned) {
    flags.push({
      kind: 'empty_text',
      label: 'Empty active text',
      reason: 'Active text is empty after source selection or header/footer cleanup.',
      limitation:
        'Cannot distinguish intentionally blank pages or full-page graphics from over-aggressive cleanup; verify against the source page image.',
    });
  }

  return flags;
}

export function deriveInitialReviewStatus(
  page: PageRecord,
  approvedRemovals: RepeatedLineCandidate[] = []
): PageReviewStatus {
  const flags = evaluatePageReviewFlags(page, approvedRemovals);
  return flags.length > 0 ? 'needs_review' : 'unreviewed';
}

export function isPageFlaggedForQueue(
  page: PageRecord,
  approvedRemovals: RepeatedLineCandidate[] = []
): boolean {
  if (page.reviewStatus === 'reviewed') return false;
  if (page.reviewStatus === 'needs_review') return true;
  return evaluatePageReviewFlags(page, approvedRemovals).length > 0;
}

export function extractPassagesWithCitations(
  page: PageRecord,
  approvedRemovals: RepeatedLineCandidate[] = []
): CitedPassage[] {
  const effectiveText = resolveEffectivePageText(page, approvedRemovals).trim();
  if (!effectiveText) return [];

  const citation = formatPassageCitation(page.sourceDocument, page.pageNumber);
  const rawParagraphs = effectiveText
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter((block) => block.length > 0);

  return rawParagraphs.map((text, idx) => ({
    passageIndex: idx + 1,
    documentId: page.documentId,
    sourceDocument: page.sourceDocument,
    pageNumber: page.pageNumber,
    citation,
    text,
  }));
}
