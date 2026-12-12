export type TextSourceMode = 'native' | 'ocr';

export type PageExtractionStatus = 'pending' | 'processing' | 'done' | 'error';
export type PageOcrStatus = 'idle' | 'queued' | 'running' | 'done' | 'error' | 'cancelled';

export type PageReviewStatus = 'unreviewed' | 'needs_review' | 'reviewed';

export type PageWarningKind =
  | 'likely_scanned'
  | 'low_ocr_confidence'
  | 'table_spacing'
  | 'dense_layout'
  | 'visual_content'
  | 'extraction_error'
  | 'empty_text';

export interface PageWarningFlag {
  kind: PageWarningKind;
  label: string;
  reason: string;
  limitation: string;
}

export interface TextSpanBox {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface DocumentRecord {
  id: string;
  filename: string;
  fileSizeBytes: number;
  pageCount: number;
  isEncrypted: boolean;
  extractionStatus: 'extracting' | 'done' | 'cancelled';
  addedAt: string;
}

export interface PageRecord {
  /** Composite key: `${documentId}::${pageNumber}` */
  id: string;
  documentId: string;
  /** Source PDF filename preserved on every page record */
  sourceDocument: string;
  pageNumber: number;
  width: number;
  height: number;
  extractionStatus: PageExtractionStatus;
  extractionError?: string;
  /** Immutable original text extracted by PDF.js */
  nativeText: string;
  /** Immutable original text produced by local Tesseract.js OCR */
  ocrText: string;
  ocrStatus: PageOcrStatus;
  ocrConfidence?: number;
  ocrError?: string;
  /** Which source feeds downstream search, cleanup, and export */
  activeSource: TextSourceMode;
  /** Optional user-edited override without overwriting nativeText/ocrText */
  manualEdit?: string;
  /** Normalized [0..1] PDF.js text span coordinates for approximate page highlighting */
  textSpans?: TextSpanBox[];
  /** Whether PDF.js text coordinates are clean/non-rotated enough for approximate highlights */
  coordinatesReliable?: boolean;
  /** Heuristic indicator: < 40 non-whitespace chars in native text */
  likelyScanned: boolean;
  /** Heuristic indicator: page has lines with wide column gaps or tabs */
  hasTableLikeLines: boolean;
  /** Heuristic indicator: dense page (>= 3500 chars or >= 70 lines) */
  isDenseLayout: boolean;
  /** Heuristic indicator: embedded images or heavy vector graphics detected via operator list */
  hasSubstantialVisuals: boolean;
  visualStats?: {
    imageOps: number;
    vectorOps: number;
  };
  /** Explicit human review status */
  reviewStatus: PageReviewStatus;
  reviewedAt?: string;
  reviewNote?: string;
  /** Whether this page is included in the final output */
  selected: boolean;
}

export interface RepeatedLineCandidate {
  id: string;
  position: 'header' | 'footer';
  normalizedPattern: string;
  sampleText: string;
  matchedPageIds: string[];
  matchedLabels: string[];
  occurrences: number;
  approved: boolean;
}

export interface SearchSnippetSegment {
  text: string;
  highlighted: boolean;
}

export interface SearchSnippetItem {
  segments: SearchSnippetSegment[];
  surroundingText: string;
}

export type SearchMatchKind =
  | 'exact_phrase'
  | 'whole_word'
  | 'all_terms'
  | 'partial_word'
  | 'some_terms';

export interface SearchResult {
  pageId: string;
  documentId: string;
  sourceDocument: string;
  pageNumber: number;
  citation: string;
  score: number;
  bm25Score: number;
  matchKind: SearchMatchKind;
  matchLabel: string;
  literalMatchCount: number;
  matchedWholeTerms: string[];
  matchedTerms: string[];
  snippets: SearchSnippetItem[];
}

export interface HighlightTarget {
  pageId: string;
  queryText: string;
  label: string;
}

export interface ApproximateHighlightBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CropRectNormalized {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SavedCrop {
  id: string;
  documentId: string;
  sourceDocument: string;
  pageNumber: number;
  kind: 'crop' | 'full-page';
  filename: string;
  dataUrl: string;
  width: number;
  height: number;
  createdAt: string;
  selected: boolean;
}

export interface CitedPassage {
  passageIndex: number;
  documentId: string;
  sourceDocument: string;
  pageNumber: number;
  citation: string;
  text: string;
}

export type OutputFormat = 'markdown' | 'text';

export interface ExportPageWarningJson {
  kind: PageWarningKind;
  label: string;
  reason: string;
  limitation: string;
}

export interface ExportPageJson {
  documentId: string;
  sourceDocument: string;
  pageNumber: number;
  citation: string;
  sourceUsed: TextSourceMode;
  edited: boolean;
  originalExtractionPreserved: boolean;
  ocrConfidence: number | null;
  reviewStatus: PageReviewStatus;
  reviewedAt: string | null;
  reviewNote: string | null;
  warningFlags: ExportPageWarningJson[];
  text: string;
  passages: CitedPassage[];
}

export interface ExportReviewSummary {
  totalSelected: number;
  reviewed: number;
  needsReview: number;
  unreviewed: number;
}

export interface ExportDocumentSummaryJson {
  documentId: string;
  filename: string;
  pageCount: number;
  selectedPagesCount: number;
}

export interface ExportPreparedImageJson {
  id: string;
  documentId: string;
  sourceDocument: string;
  pageNumber: number;
  citation: string;
  kind: 'crop' | 'full-page';
  filename: string;
  width: number;
  height: number;
}

export interface ExportWarningsSummaryJson {
  pagesWithWarnings: number;
  uncertainTablePages: number;
  likelyScannedPages: number;
  lowOcrConfidencePages: number;
}

export interface ExportBundleJson {
  filename: string;
  sourceDocuments: ExportDocumentSummaryJson[];
  generatedAt: string;
  instructions: string;
  manualReviewOptional: boolean;
  totalPagesAcrossDocuments: number;
  reviewSummary: ExportReviewSummary;
  extractionWarningsSummary: ExportWarningsSummaryJson;
  preparedImages: ExportPreparedImageJson[];
  selectedPages: ExportPageJson[];
}

export interface TokenEstimate {
  characters: number;
  words: number;
  approxTokens: number;
  approxTokensMin: number;
  approxTokensMax: number;
}
