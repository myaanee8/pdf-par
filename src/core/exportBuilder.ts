import type {
  DocumentRecord,
  ExportBundleJson,
  ExportPreparedImageJson,
  ExportReviewSummary,
  ExportWarningsSummaryJson,
  OutputFormat,
  PageRecord,
  RepeatedLineCandidate,
  SavedCrop,
  TokenEstimate,
} from './types';
import { resolveEffectivePageText } from './tables';
import {
  evaluatePageReviewFlags,
  extractPassagesWithCitations,
  formatInlineCitationTag,
  formatPassageCitation,
} from './review';
import { buildStoreZipArchive, dataUrlToUint8Array, type ZipEntryInput } from './zip';

export interface OutputBuildInput {
  documents: DocumentRecord[];
  instructions: string;
  format: OutputFormat;
  pages: PageRecord[];
  approvedRemovals: RepeatedLineCandidate[];
  selectedCrops?: SavedCrop[];
  includePassageCitations?: boolean;
  includeExtractionWarnings?: boolean;
}

export function summarizeReviewStates(pages: PageRecord[]): ExportReviewSummary {
  let reviewed = 0;
  let needsReview = 0;
  let unreviewed = 0;

  for (const page of pages) {
    if (page.reviewStatus === 'reviewed') reviewed += 1;
    else if (page.reviewStatus === 'needs_review') needsReview += 1;
    else unreviewed += 1;
  }

  return {
    totalSelected: pages.length,
    reviewed,
    needsReview,
    unreviewed,
  };
}

export function summarizeExtractionWarnings(
  pages: PageRecord[],
  approvedRemovals: RepeatedLineCandidate[] = []
): ExportWarningsSummaryJson {
  let pagesWithWarnings = 0;
  let uncertainTablePages = 0;
  let likelyScannedPages = 0;
  let lowOcrConfidencePages = 0;

  for (const page of pages) {
    const flags = evaluatePageReviewFlags(page, approvedRemovals);
    if (flags.length > 0) pagesWithWarnings += 1;
    if (flags.some((f) => f.kind === 'table_spacing')) uncertainTablePages += 1;
    if (flags.some((f) => f.kind === 'likely_scanned')) likelyScannedPages += 1;
    if (flags.some((f) => f.kind === 'low_ocr_confidence')) lowOcrConfidencePages += 1;
  }

  return {
    pagesWithWarnings,
    uncertainTablePages,
    likelyScannedPages,
    lowOcrConfidencePages,
  };
}

function sortPagesByDocumentOrder(
  pages: PageRecord[],
  documents: DocumentRecord[]
): PageRecord[] {
  const docOrder = new Map(documents.map((d, idx) => [d.id, idx]));
  return [...pages].sort((a, b) => {
    const orderA = docOrder.get(a.documentId) ?? 0;
    const orderB = docOrder.get(b.documentId) ?? 0;
    if (orderA !== orderB) return orderA - orderB;
    return a.pageNumber - b.pageNumber;
  });
}

export function buildCombinedOutputText(input: OutputBuildInput): string {
  const {
    documents,
    instructions,
    format,
    pages,
    approvedRemovals,
    selectedCrops = [],
    includePassageCitations = true,
    includeExtractionWarnings = true,
  } = input;

  const selectedPages = sortPagesByDocumentOrder(
    pages.filter((p) => p.selected),
    documents
  );
  const includedCrops = selectedCrops.filter((c) => c.selected);

  const reviewSummary = summarizeReviewStates(selectedPages);
  const warningsSummary = summarizeExtractionWarnings(selectedPages, approvedRemovals);
  const sections: string[] = [];
  const trimmedInstructions = instructions.trim();

  if (trimmedInstructions.length > 0) {
    if (format === 'markdown') {
      sections.push(`# Instructions\n\n${trimmedInstructions}`);
    } else {
      sections.push(`INSTRUCTIONS\n${trimmedInstructions}`);
    }
  }

  if (selectedPages.length > 0) {
    const uniqueDocNames = Array.from(
      new Set(selectedPages.map((p) => p.sourceDocument).filter(Boolean))
    );
    const docListLabel = uniqueDocNames.join(', ');
    const docLine =
      format === 'markdown'
        ? `**Source Documents:** ${docListLabel} · **Selected Pages:** ${selectedPages.length} (${reviewSummary.reviewed} manually reviewed, ${reviewSummary.needsReview + reviewSummary.unreviewed} unreviewed — manual review optional)`
        : `SOURCE DOCUMENTS: ${docListLabel} | SELECTED PAGES: ${selectedPages.length} (${reviewSummary.reviewed} manually reviewed, ${reviewSummary.needsReview + reviewSummary.unreviewed} unreviewed — manual review optional)`;
    sections.push(docLine);
  }

  if (includeExtractionWarnings && warningsSummary.pagesWithWarnings > 0) {
    const warningBullets: string[] = [];
    for (const page of selectedPages) {
      const flags = evaluatePageReviewFlags(page, approvedRemovals);
      if (flags.length === 0) continue;
      const inlineTag = formatInlineCitationTag(page.sourceDocument || 'document.pdf', page.pageNumber);
      const summary = flags.map((f) => `${f.label} (${f.reason})`).join('; ');
      warningBullets.push(`- ${inlineTag}: ${summary}`);
    }

    if (warningBullets.length > 0) {
      if (format === 'markdown') {
        sections.push(
          `## Extraction Warnings (Verify Uncertain Tables & OCR)\n\n${warningBullets.join('\n')}`
        );
      } else {
        sections.push(
          `EXTRACTION WARNINGS (VERIFY UNCERTAIN TABLES & OCR)\n${warningBullets.join('\n')}`
        );
      }
    }
  }

  if (includedCrops.length > 0) {
    const imageLines = includedCrops.map((crop) => {
      const tag = formatInlineCitationTag(crop.sourceDocument || 'document.pdf', crop.pageNumber);
      const kindLabel = crop.kind === 'crop' ? 'Cropped region' : 'Full page render';
      return `- ${crop.filename} (${tag}, ${kindLabel}, ${crop.width}x${crop.height}px) — attach this prepared image in your LLM request`;
    });

    if (format === 'markdown') {
      sections.push(`## Prepared Visual Attachments (${includedCrops.length})\n\n${imageLines.join('\n')}`);
    } else {
      sections.push(`PREPARED VISUAL ATTACHMENTS (${includedCrops.length})\n${imageLines.join('\n')}`);
    }
  }

  for (const page of selectedPages) {
    const docName = page.sourceDocument || 'document.pdf';
    const citation = formatPassageCitation(docName, page.pageNumber);
    const inlineTag = formatInlineCitationTag(docName, page.pageNumber);
    const passages = extractPassagesWithCitations(page, approvedRemovals);
    const rawEffective = resolveEffectivePageText(page, approvedRemovals).trim();
    const pageFlags = evaluatePageReviewFlags(page, approvedRemovals);

    const heading = format === 'markdown' ? `## ${inlineTag}` : `=== ${inlineTag} ===`;

    const sourceLabel = page.activeSource === 'ocr' ? 'Local OCR' : 'Native PDF.js';
    const editLabel = typeof page.manualEdit === 'string' ? 'Edited' : 'Original';
    const ocrConfNote =
      page.activeSource === 'ocr' && typeof page.ocrConfidence === 'number'
        ? ` · OCR Conf: ${page.ocrConfidence}%`
        : '';
    const warningSuffix =
      includeExtractionWarnings && pageFlags.length > 0
        ? ` · Warnings: ${pageFlags.map((f) => f.label).join(', ')}`
        : '';

    const metaLine =
      format === 'markdown'
        ? `_Source: ${citation} · Method: ${sourceLabel} (${editLabel}${ocrConfNote}) · Review: ${page.reviewStatus}${warningSuffix}_`
        : `Source: ${citation} | Method: ${sourceLabel} (${editLabel}${ocrConfNote}) | Review: ${page.reviewStatus}${warningSuffix}`;

    let body: string;
    if (passages.length > 0) {
      body = includePassageCitations
        ? passages.map((p) => `${inlineTag} ${p.text}`).join('\n\n')
        : rawEffective;
    } else {
      body =
        format === 'markdown'
          ? '_(No extracted text on this page)_'
          : '(No extracted text on this page)';
    }

    sections.push(`${heading}\n${metaLine}\n\n${body}`);
  }

  return sections.join('\n\n');
}

export function buildExportBundleJson(
  input: Omit<OutputBuildInput, 'format' | 'includePassageCitations' | 'includeExtractionWarnings'> & {
    generatedAt?: string;
  }
): ExportBundleJson {
  const {
    documents,
    instructions,
    pages,
    approvedRemovals,
    selectedCrops = [],
    generatedAt,
  } = input;
  const selectedRecords = sortPagesByDocumentOrder(
    pages.filter((p) => p.selected),
    documents
  );
  const includedCrops = selectedCrops.filter((c) => c.selected);

  const selectedCountByDoc = new Map<string, number>();
  for (const p of selectedRecords) {
    selectedCountByDoc.set(p.documentId, (selectedCountByDoc.get(p.documentId) ?? 0) + 1);
  }

  const sourceDocuments = documents.map((doc) => ({
    documentId: doc.id,
    filename: doc.filename,
    pageCount: doc.pageCount,
    selectedPagesCount: selectedCountByDoc.get(doc.id) ?? 0,
  }));

  const preparedImages: ExportPreparedImageJson[] = includedCrops.map((crop) => ({
    id: crop.id,
    documentId: crop.documentId,
    sourceDocument: crop.sourceDocument,
    pageNumber: crop.pageNumber,
    citation: formatPassageCitation(crop.sourceDocument, crop.pageNumber),
    kind: crop.kind,
    filename: crop.filename,
    width: crop.width,
    height: crop.height,
  }));

  const selectedPages = selectedRecords.map((page) => {
    const sourceDocument = page.sourceDocument || 'document.pdf';
    const citation = formatPassageCitation(sourceDocument, page.pageNumber);
    const flags = evaluatePageReviewFlags(page, approvedRemovals).map((f) => ({
      kind: f.kind,
      label: f.label,
      reason: f.reason,
      limitation: f.limitation,
    }));

    return {
      documentId: page.documentId,
      sourceDocument,
      pageNumber: page.pageNumber,
      citation,
      sourceUsed: page.activeSource,
      edited: typeof page.manualEdit === 'string',
      originalExtractionPreserved: true,
      ocrConfidence: typeof page.ocrConfidence === 'number' ? page.ocrConfidence : null,
      reviewStatus: page.reviewStatus,
      reviewedAt: page.reviewedAt ?? null,
      reviewNote: page.reviewNote?.trim() ? page.reviewNote.trim() : null,
      warningFlags: flags,
      text: resolveEffectivePageText(page, approvedRemovals).trim(),
      passages: extractPassagesWithCitations(
        { ...page, sourceDocument },
        approvedRemovals
      ),
    };
  });

  const primaryFilename =
    documents.length === 1
      ? documents[0].filename
      : `${documents.length}-documents-bundle`;

  return {
    filename: primaryFilename,
    sourceDocuments,
    generatedAt: generatedAt ?? new Date().toISOString(),
    instructions: instructions.trim(),
    manualReviewOptional: true,
    totalPagesAcrossDocuments: pages.length,
    reviewSummary: summarizeReviewStates(selectedRecords),
    extractionWarningsSummary: summarizeExtractionWarnings(selectedRecords, approvedRemovals),
    preparedImages,
    selectedPages,
  };
}

export function buildSingleRequestPackageZip(input: {
  documents: DocumentRecord[];
  instructions: string;
  format: OutputFormat;
  pages: PageRecord[];
  approvedRemovals: RepeatedLineCandidate[];
  selectedCrops: SavedCrop[];
  includePassageCitations?: boolean;
  includeExtractionWarnings?: boolean;
  promptOverrideText?: string;
}): Uint8Array {
  const {
    documents,
    instructions,
    format,
    pages,
    approvedRemovals,
    selectedCrops,
    includePassageCitations = true,
    includeExtractionWarnings = true,
    promptOverrideText,
  } = input;

  const promptText =
    promptOverrideText !== undefined
      ? promptOverrideText
      : buildCombinedOutputText({
          documents,
          instructions,
          format,
          pages,
          approvedRemovals,
          selectedCrops,
          includePassageCitations,
          includeExtractionWarnings,
        });

  const bundleJson = buildExportBundleJson({
    documents,
    instructions,
    pages,
    approvedRemovals,
    selectedCrops,
  });

  const ext = format === 'markdown' ? 'md' : 'txt';
  const entries: ZipEntryInput[] = [
    { name: `prompt-package.${ext}`, data: promptText },
    { name: 'package-metadata.json', data: JSON.stringify(bundleJson, null, 2) },
  ];

  const usedImageNames = new Set<string>();
  for (const crop of selectedCrops.filter((c) => c.selected)) {
    let imgName = crop.filename;
    let counter = 2;
    while (usedImageNames.has(imgName)) {
      imgName = crop.filename.replace(/(\.[^.]+)?$/, `-${counter}$1`);
      counter += 1;
    }
    usedImageNames.add(imgName);
    entries.push({
      name: `images/${imgName}`,
      data: dataUrlToUint8Array(crop.dataUrl),
    });
  }

  return buildStoreZipArchive(entries);
}

export function estimateApproximateTokens(text: string): TokenEstimate {
  const characters = text.length;
  const trimmed = text.trim();
  const words = trimmed.length === 0 ? 0 : trimmed.split(/\s+/).length;

  if (characters === 0) {
    return {
      characters: 0,
      words: 0,
      approxTokens: 0,
      approxTokensMin: 0,
      approxTokensMax: 0,
    };
  }

  const approxTokens = Math.max(1, Math.round(characters / 4));
  const approxTokensMin = Math.max(1, Math.round(characters / 4.5));
  const approxTokensMax = Math.max(approxTokens, Math.round(characters / 3.2));

  return {
    characters,
    words,
    approxTokens,
    approxTokensMin,
    approxTokensMax,
  };
}

export function makeSafeDownloadBase(filename: string): string {
  const withoutExt = filename.replace(/\.pdf$/i, '');
  const cleaned = withoutExt.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'document';
}
