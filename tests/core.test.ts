import assert from 'node:assert/strict';
import test from 'node:test';
import type { TextItem } from 'pdfjs-dist/types/src/display/api';
import {
  scorePagesBM25,
  selectPageIdsWithContext,
  selectTopSearchResultIds,
} from '../src/core/search.ts';
import {
  applyApprovedLineRemovals,
  detectRepeatedLines,
} from '../src/core/cleanup.ts';
import {
  buildCombinedOutputText,
  buildExportBundleJson,
  buildSingleRequestPackageZip,
  estimateApproximateTokens,
} from '../src/core/exportBuilder.ts';
import { normalizedRectToCanvasPixels } from '../src/core/cropper.ts';
import {
  formatRawTextAsCsv,
  formatRawTextAsMarkdownTable,
} from '../src/core/tables.ts';
import {
  deriveInitialReviewStatus,
  evaluatePageReviewFlags,
  extractPassagesWithCitations,
  formatPassageCitation,
  isPageFlaggedForQueue,
  makePageId,
} from '../src/core/review.ts';
import { locateApproximateHighlights } from '../src/core/traceability.ts';
import { assembleReadingOrderText } from '../src/core/pdfExtractor.ts';
import { resolveEffectivePageText } from '../src/core/tables.ts';
import type { DocumentRecord, PageRecord, SavedCrop } from '../src/core/types.ts';

function makeDoc(id: string, filename: string, pageCount: number): DocumentRecord {
  return {
    id,
    filename,
    fileSizeBytes: 2048,
    pageCount,
    isEncrypted: false,
    extractionStatus: 'done',
    addedAt: '2026-01-01T00:00:00.000Z',
  };
}

function makePage(partial: Partial<PageRecord> & { pageNumber: number }): PageRecord {
  const documentId = partial.documentId ?? 'doc-1';
  const sourceDocument = partial.sourceDocument ?? 'report.pdf';
  return {
    id: partial.id ?? makePageId(documentId, partial.pageNumber),
    documentId,
    sourceDocument,
    width: 612,
    height: 792,
    extractionStatus: 'done',
    nativeText: '',
    ocrText: '',
    ocrStatus: 'idle',
    activeSource: 'native',
    likelyScanned: false,
    hasTableLikeLines: false,
    isDenseLayout: false,
    hasSubstantialVisuals: false,
    reviewStatus: 'unreviewed',
    selected: true,
    ...partial,
  };
}

function makePdfTextItem(str: string, x: number, y: number, width: number, height = 12): TextItem {
  return {
    str,
    dir: 'ltr',
    width,
    height,
    transform: [height, 0, 0, height, x, y],
    fontName: 'g_d0_f1',
    hasEOL: false,
  };
}

test('case-insensitive substring and literal search finds Myu, LLM, and myullm inside MyuLLM', () => {
  const pages = [
    {
      pageId: makePageId('doc-1', 1),
      documentId: 'doc-1',
      sourceDocument: 'notes.pdf',
      pageNumber: 1,
      text: 'This section discusses MyuLLM benchmark performance locally.',
    },
    {
      pageId: makePageId('doc-1', 2),
      documentId: 'doc-1',
      sourceDocument: 'notes.pdf',
      pageNumber: 2,
      text: 'This section discusses standalone Myu engine configuration.',
    },
  ];

  // Searching "Myu" finds both whole word (ranked higher) and partial word inside MyuLLM
  const myuResults = scorePagesBM25(pages, 'Myu');
  assert.equal(myuResults.length, 2);
  assert.equal(myuResults[0].pageNumber, 2);
  assert.equal(myuResults[0].matchKind, 'whole_word');
  assert.equal(myuResults[0].matchLabel, 'Whole word');
  assert.equal(myuResults[1].pageNumber, 1);
  assert.equal(myuResults[1].matchKind, 'partial_word');
  assert.equal(myuResults[1].matchLabel, 'Partial word');
  assert.equal(myuResults[1].bm25Score, 0);
  assert.equal(myuResults[1].literalMatchCount, 1);
  // Snippet preserves original casing while highlighting the matched prefix
  const myuHighlighted = myuResults[1].snippets[0].segments
    .filter((s) => s.highlighted)
    .map((s) => s.text);
  assert.deepEqual(myuHighlighted, ['Myu']);

  // Searching "LLM" finds MyuLLM on page 1 even when BM25 score is 0
  const llmResults = scorePagesBM25(pages, 'LLM');
  assert.equal(llmResults.length, 1);
  assert.equal(llmResults[0].pageNumber, 1);
  assert.equal(llmResults[0].matchKind, 'partial_word');
  assert.deepEqual(
    llmResults[0].snippets[0].segments.filter((s) => s.highlighted).map((s) => s.text),
    ['LLM']
  );

  // Searching "myullm" matches whole word case-insensitively and preserves "MyuLLM" in snippet
  const fullResults = scorePagesBM25(pages, 'myullm');
  assert.equal(fullResults.length, 1);
  assert.equal(fullResults[0].pageNumber, 1);
  assert.equal(fullResults[0].matchKind, 'whole_word');
  assert.deepEqual(
    fullResults[0].snippets[0].segments.filter((s) => s.highlighted).map((s) => s.text),
    ['MyuLLM']
  );
});

test('exact words, multi-word phrases, punctuation literals (Myu/LLM), mixed case, and Unicode ligatures', () => {
  const pages = [
    {
      pageId: makePageId('doc-1', 1),
      documentId: 'doc-1',
      sourceDocument: 'spec.pdf',
      pageNumber: 1,
      text: 'Architecture uses Myu/LLM routing and ﬁrst-class credit risk controls.',
    },
    {
      pageId: makePageId('doc-1', 2),
      documentId: 'doc-1',
      sourceDocument: 'spec.pdf',
      pageNumber: 2,
      text: 'Both Myu and LLM modules appear separately; risk differs from credit.',
    },
    {
      pageId: makePageId('doc-1', 3),
      documentId: 'doc-1',
      sourceDocument: 'spec.pdf',
      pageNumber: 3,
      text: 'SuperMyu/LLMPro embedded form alongside credit overview.',
    },
  ];

  // Punctuation query "Myu/LLM" matches literally; never silently treats '/' as space or OR
  const slashResults = scorePagesBM25(pages, 'Myu/LLM');
  assert.equal(slashResults.length, 2);
  assert.equal(slashResults[0].pageNumber, 1);
  assert.equal(slashResults[0].matchKind, 'exact_phrase');
  assert.equal(slashResults[1].pageNumber, 3);
  assert.equal(slashResults[1].matchKind, 'partial_word');

  // Multi-word ranking: exact phrase > all whole words > whole word partial overlap
  const multiResults = scorePagesBM25(pages, 'CREDIT RISK');
  assert.equal(multiResults.length, 3);
  assert.equal(multiResults[0].pageNumber, 1);
  assert.equal(multiResults[0].matchKind, 'exact_phrase');
  assert.equal(multiResults[1].pageNumber, 2);
  assert.equal(multiResults[1].matchKind, 'whole_word');
  assert.equal(multiResults[2].pageNumber, 3);
  assert.equal(multiResults[2].matchKind, 'some_terms');

  // Unicode NFKC normalization folds ligature "ﬁrst" so "FIRST-CLASS" or "first" matches
  const ligatureResults = scorePagesBM25(pages, 'FIRST');
  assert.equal(ligatureResults.length, 1);
  assert.equal(ligatureResults[0].pageNumber, 1);
});

test('PDF.js fragment assembly preserves word boundaries without splitting single words', () => {
  // "Myu" + "LLM" emitted as two adjacent font spans (gap = 0.2pt) + explicit space item + "Engine"
  const items = [
    makePdfTextItem('Myu', 50, 700, 24, 12),
    makePdfTextItem('LLM', 74.2, 700, 22, 12),
    makePdfTextItem(' ', 96.2, 700, 3.2, 12),
    makePdfTextItem('Engine\u00AD', 99.4, 700, 40, 12),
  ];

  const assembled = assembleReadingOrderText(items);
  assert.equal(assembled, 'MyuLLM Engine');

  // Searching assembled text finds Myu, LLM, and MyuLLM cleanly
  const searchable = [
    {
      pageId: makePageId('doc-1', 1),
      documentId: 'doc-1',
      sourceDocument: 'fragments.pdf',
      pageNumber: 1,
      text: assembled,
    },
  ];
  assert.equal(scorePagesBM25(searchable, 'Myu').length, 1);
  assert.equal(scorePagesBM25(searchable, 'LLM').length, 1);
  assert.equal(scorePagesBM25(searchable, 'myullm').length, 1);

  // Traceability highlights both split spans when locating "myullm"
  const pageWithSplitSpans = makePage({
    pageNumber: 1,
    nativeText: assembled,
    coordinatesReliable: true,
    textSpans: [
      { text: 'Myu', x: 0.1, y: 0.1, width: 0.05, height: 0.02 },
      { text: 'LLM', x: 0.15, y: 0.1, width: 0.05, height: 0.02 },
      { text: 'Engine', x: 0.22, y: 0.1, width: 0.08, height: 0.02 },
    ],
  });
  const hlSplit = locateApproximateHighlights(pageWithSplitSpans, 'myullm');
  assert.equal(hlSplit.available, true);
  assert.equal(hlSplit.boxes.length, 2);

  // Single-span "MyuLLM" highlights on substring query "LLM"
  const pageSingleSpan = makePage({
    pageNumber: 1,
    nativeText: 'MyuLLM',
    coordinatesReliable: true,
    textSpans: [{ text: 'MyuLLM', x: 0.1, y: 0.1, width: 0.1, height: 0.02 }],
  });
  const hlPartial = locateApproximateHighlights(pageSingleSpan, 'LLM');
  assert.equal(hlPartial.available, true);
  assert.equal(hlPartial.boxes.length, 1);
});

test('search reflects user edits and OCR text when selected via active text resolver', () => {
  const basePage = makePage({
    documentId: 'doc-1',
    sourceDocument: 'scan.pdf',
    pageNumber: 1,
    nativeText: 'Old placeholder text',
    ocrText: 'Scanned MyuLLM appendix clause.',
    activeSource: 'native',
  });

  const toSearchable = (p: PageRecord) => [
    {
      pageId: p.id,
      documentId: p.documentId,
      sourceDocument: p.sourceDocument,
      pageNumber: p.pageNumber,
      text: resolveEffectivePageText(p, []),
    },
  ];

  // Before switching to OCR, "MyuLLM" is not in nativeText
  assert.equal(scorePagesBM25(toSearchable(basePage), 'MyuLLM').length, 0);

  // Switch active source to OCR -> index finds "Myu" and "MyuLLM"
  const ocrActive: PageRecord = { ...basePage, activeSource: 'ocr' };
  assert.equal(scorePagesBM25(toSearchable(ocrActive), 'Myu').length, 1);

  // Apply manualEdit -> index searches edited text and drops old unedited phrase
  const edited: PageRecord = { ...ocrActive, manualEdit: 'Verified covenant addendum.' };
  assert.equal(scorePagesBM25(toSearchable(edited), 'covenant').length, 1);
  assert.equal(scorePagesBM25(toSearchable(edited), 'MyuLLM').length, 0);
});

test('BM25 hybrid search ranks multi-document pages, filters by doc/page range, and returns empty for absent terms', () => {
  const pages = [
    {
      pageId: makePageId('doc-a', 1),
      documentId: 'doc-a',
      sourceDocument: 'alpha.pdf',
      pageNumber: 1,
      text: 'Introduction to annual financial summary and company overview.',
    },
    {
      pageId: makePageId('doc-a', 2),
      documentId: 'doc-a',
      sourceDocument: 'alpha.pdf',
      pageNumber: 2,
      text: 'Liquidity risk and credit covenant breach clauses. Risk mitigation details and covenant ratios.',
    },
    {
      pageId: makePageId('doc-b', 1),
      documentId: 'doc-b',
      sourceDocument: 'beta.pdf',
      pageNumber: 1,
      text: 'Brief mention of covenant schedule in footnote.',
    },
    {
      pageId: makePageId('doc-b', 5),
      documentId: 'doc-b',
      sourceDocument: 'beta.pdf',
      pageNumber: 5,
      text: 'Secondary covenant notice in appendix.',
    },
  ];

  const allResults = scorePagesBM25(pages, 'covenant risk');
  assert.equal(allResults.length, 3);
  assert.equal(allResults[0].pageId, makePageId('doc-a', 2));
  assert.equal(allResults[0].sourceDocument, 'alpha.pdf');
  assert.equal(allResults[0].citation, 'alpha.pdf, page 2');
  assert.ok(allResults[0].snippets.length > 0);

  // Filter strictly to doc-b
  const docBResults = scorePagesBM25(pages, 'covenant', {
    filters: { documentIds: ['doc-b'] },
  });
  assert.equal(docBResults.length, 2);
  assert.equal(docBResults.every((r) => r.documentId === 'doc-b'), true);

  // Filter by page range string
  const rangeFiltered = scorePagesBM25(pages, 'covenant', {
    filters: { pageRangeText: '2-5' },
  });
  assert.deepEqual(
    rangeFiltered.map((r) => r.pageId).sort(),
    [makePageId('doc-a', 2), makePageId('doc-b', 5)].sort()
  );

  // Genuinely absent term returns no matches
  assert.deepEqual(scorePagesBM25(pages, 'quantumxyznotpresent'), []);
});

test('BM25 returns empty array when query has no searchable tokens', () => {
  const pages = [
    {
      pageId: makePageId('doc-1', 1),
      documentId: 'doc-1',
      sourceDocument: 'doc.pdf',
      pageNumber: 1,
      text: 'Sample text content',
    },
  ];
  assert.deepEqual(scorePagesBM25(pages, '     '), []);
});

test('adjacent context page selection clamps strictly within each source document', () => {
  const allPages = [
    makePage({ documentId: 'doc-a', sourceDocument: 'a.pdf', pageNumber: 1 }),
    makePage({ documentId: 'doc-a', sourceDocument: 'a.pdf', pageNumber: 2 }),
    makePage({ documentId: 'doc-b', sourceDocument: 'b.pdf', pageNumber: 1 }),
    makePage({ documentId: 'doc-b', sourceDocument: 'b.pdf', pageNumber: 2 }),
  ];

  assert.deepEqual(
    selectPageIdsWithContext([makePageId('doc-a', 2)], allPages, true).sort(),
    [makePageId('doc-a', 1), makePageId('doc-a', 2)].sort()
  );

  const ranked = scorePagesBM25(
    [
      {
        pageId: makePageId('doc-a', 1),
        documentId: 'doc-a',
        sourceDocument: 'a.pdf',
        pageNumber: 1,
        text: 'unrelated',
      },
      {
        pageId: makePageId('doc-a', 2),
        documentId: 'doc-a',
        sourceDocument: 'a.pdf',
        pageNumber: 2,
        text: 'alpha alpha beta',
      },
    ],
    'alpha'
  );
  assert.deepEqual(
    selectTopSearchResultIds(ranked, 1, allPages, true).sort(),
    [makePageId('doc-a', 1), makePageId('doc-a', 2)].sort()
  );
});

test('repeated header/footer detection groups numbered footers and removes only approved edges', () => {
  const pages = [
    { pageId: 'doc-1::1', label: 'a.pdf, page 1', text: 'ACME Corp Confidential\nBody paragraph one.\nPage 1 of 4' },
    { pageId: 'doc-1::2', label: 'a.pdf, page 2', text: 'ACME Corp Confidential\nBody paragraph two.\nPage 2 of 4' },
    { pageId: 'doc-1::3', label: 'a.pdf, page 3', text: 'ACME Corp Confidential\nACME Corp Confidential in body.\nPage 3 of 4' },
    { pageId: 'doc-1::4', label: 'a.pdf, page 4', text: 'ACME Corp Confidential\nFinal paragraph.\nPage 4 of 4' },
  ];

  const candidates = detectRepeatedLines(pages);
  assert.equal(candidates.length, 2);
  assert.equal(candidates.every((c) => c.approved === false), true);

  const headerCand = candidates.find((c) => c.position === 'header');
  const footerCand = candidates.find((c) => c.position === 'footer');
  assert.ok(headerCand);
  assert.ok(footerCand);
  assert.deepEqual(footerCand.matchedPageIds, ['doc-1::1', 'doc-1::2', 'doc-1::3', 'doc-1::4']);

  const approved = candidates.map((c) => ({ ...c, approved: true }));
  const cleanedPage3 = applyApprovedLineRemovals(pages[2].text, approved);
  assert.equal(cleanedPage3, 'ACME Corp Confidential in body.');
});

test('multi-document export builder formats [filename, page N] citations and review states', () => {
  const docs = [makeDoc('doc-1', 'report.pdf', 3), makeDoc('doc-2', 'annex.pdf', 1)];
  const pages: PageRecord[] = [
    makePage({
      documentId: 'doc-1',
      sourceDocument: 'report.pdf',
      pageNumber: 3,
      nativeText: 'Short native text',
      ocrText: 'OCR extracted scanned text.\n\nSecond OCR passage.',
      ocrStatus: 'done',
      ocrConfidence: 88,
      activeSource: 'ocr',
      reviewStatus: 'reviewed',
      reviewedAt: '2026-01-01T00:10:00.000Z',
      reviewNote: 'Checked OCR output against page 3 scan',
      selected: true,
    }),
    makePage({
      documentId: 'doc-1',
      sourceDocument: 'report.pdf',
      pageNumber: 1,
      nativeText: 'Header Line\nFirst page body.',
      activeSource: 'native',
      reviewStatus: 'needs_review',
      hasTableLikeLines: true,
      selected: true,
    }),
    makePage({
      documentId: 'doc-1',
      sourceDocument: 'report.pdf',
      pageNumber: 2,
      nativeText: 'Excluded page.',
      selected: false,
    }),
    makePage({
      documentId: 'doc-2',
      sourceDocument: 'annex.pdf',
      pageNumber: 1,
      nativeText: 'Annex fee schedule.',
      activeSource: 'native',
      reviewStatus: 'unreviewed',
      selected: true,
    }),
  ];

  const md = buildCombinedOutputText({
    documents: docs,
    instructions: 'Summarize key points.',
    format: 'markdown',
    pages,
    approvedRemovals: [],
  });

  assert.ok(md.startsWith('# Instructions\n\nSummarize key points.'));
  assert.ok(md.includes('**Source Documents:** report.pdf, annex.pdf'));
  assert.ok(md.indexOf('## [report.pdf, page 1]') < md.indexOf('## [report.pdf, page 3]'));
  assert.ok(md.indexOf('## [report.pdf, page 3]') < md.indexOf('## [annex.pdf, page 1]'));
  assert.equal(md.includes('[report.pdf, page 2]'), false);
  assert.ok(md.includes('[report.pdf, page 1] Header Line\nFirst page body.'));
  assert.ok(md.includes('[report.pdf, page 3] Second OCR passage.'));
  assert.ok(md.includes('[annex.pdf, page 1] Annex fee schedule.'));

  const txt = buildCombinedOutputText({
    documents: docs,
    instructions: '',
    format: 'text',
    pages,
    approvedRemovals: [],
    includePassageCitations: false,
  });
  assert.ok(txt.includes('=== [report.pdf, page 1] ==='));
  assert.ok(txt.includes('=== [annex.pdf, page 1] ==='));
  assert.equal(txt.includes('[report.pdf, page 3] Second OCR passage.'), false);

  const json = buildExportBundleJson({
    documents: docs,
    instructions: 'Summarize key points.',
    pages,
    approvedRemovals: [],
    generatedAt: '2026-01-01T00:00:00.000Z',
  });

  assert.equal(json.filename, '2-documents-bundle');
  assert.equal(json.totalPagesAcrossDocuments, 4);
  assert.equal(json.sourceDocuments.length, 2);
  assert.deepEqual(json.reviewSummary, {
    totalSelected: 3,
    reviewed: 1,
    needsReview: 1,
    unreviewed: 1,
  });
  assert.equal(json.selectedPages.length, 3);
  assert.equal(json.selectedPages[0].citation, 'report.pdf, page 1');
  assert.equal(json.selectedPages[2].sourceDocument, 'annex.pdf');
  assert.equal(json.selectedPages[2].citation, 'annex.pdf, page 1');
});

test('citation preservation tracks sourceDocument and pageNumber while keeping originals immutable', () => {
  const page = makePage({
    documentId: 'doc-c',
    sourceDocument: 'contract-2026.pdf',
    pageNumber: 7,
    nativeText: 'Clause A: Payment terms are net 30 days.\n\nClause B: Late fees apply.',
    manualEdit: 'Clause A: Payment terms are net 45 days.\n\nClause B: Late fees apply.',
  });

  assert.ok(page.nativeText.includes('net 30 days'));
  const passages = extractPassagesWithCitations(page);
  assert.equal(passages.length, 2);
  assert.equal(passages[0].documentId, 'doc-c');
  assert.equal(passages[0].sourceDocument, 'contract-2026.pdf');
  assert.equal(passages[0].pageNumber, 7);
  assert.equal(passages[0].citation, formatPassageCitation('contract-2026.pdf', 7));
  assert.ok(passages[0].text.includes('net 45 days'));

  const searchResults = scorePagesBM25(
    [
      {
        pageId: page.id,
        documentId: 'doc-c',
        sourceDocument: 'contract-2026.pdf',
        pageNumber: 7,
        text: passages.map((p) => p.text).join('\n\n'),
      },
    ],
    'payment'
  );
  assert.equal(searchResults[0].sourceDocument, 'contract-2026.pdf');
  assert.equal(searchResults[0].citation, 'contract-2026.pdf, page 7');
});

test('traceability refuses to pretend exactness when unreliable or OCR', () => {
  const nativeWithSpans = makePage({
    pageNumber: 4,
    activeSource: 'native',
    coordinatesReliable: true,
    textSpans: [
      { text: 'Quarterly covenant compliance', x: 0.1, y: 0.2, width: 0.4, height: 0.03 },
      { text: 'summary table.', x: 0.1, y: 0.24, width: 0.2, height: 0.03 },
    ],
  });

  const hit = locateApproximateHighlights(nativeWithSpans, 'covenant compliance');
  assert.equal(hit.available, true);
  assert.equal(hit.boxes.length, 1);

  const ocrPage = makePage({
    ...nativeWithSpans,
    activeSource: 'ocr',
    ocrText: 'Quarterly covenant compliance',
  });
  const ocrResult = locateApproximateHighlights(ocrPage, 'covenant compliance');
  assert.equal(ocrResult.available, false);
  assert.ok(ocrResult.message.toLowerCase().includes('unavailable'));

  const unreliablePage = makePage({
    ...nativeWithSpans,
    coordinatesReliable: false,
  });
  const unreliableResult = locateApproximateHighlights(unreliablePage, 'covenant compliance');
  assert.equal(unreliableResult.available, false);
});

test('review flag heuristics cover scans, dense layouts, visuals, low OCR, and limitations', () => {
  const scannedPage = makePage({
    pageNumber: 1,
    nativeText: 'Fig 1',
    likelyScanned: true,
  });
  assert.equal(deriveInitialReviewStatus(scannedPage), 'needs_review');
  assert.equal(isPageFlaggedForQueue(scannedPage), true);
  const scannedFlags = evaluatePageReviewFlags(scannedPage);
  assert.equal(scannedFlags.some((f) => f.kind === 'likely_scanned'), true);

  const denseVisualPage = makePage({
    pageNumber: 2,
    nativeText: 'A'.repeat(3600),
    isDenseLayout: true,
    hasSubstantialVisuals: true,
    visualStats: { imageOps: 2, vectorOps: 45 },
  });
  const denseFlags = evaluatePageReviewFlags(denseVisualPage);
  assert.equal(denseFlags.some((f) => f.kind === 'dense_layout'), true);
  assert.equal(denseFlags.some((f) => f.kind === 'visual_content'), true);
  assert.ok(denseFlags.every((f) => f.limitation.trim().length > 10));

  const reviewedPage = makePage({
    ...denseVisualPage,
    reviewStatus: 'reviewed',
  });
  assert.equal(isPageFlaggedForQueue(reviewedPage), false);
});

test('approximate token estimator and zoom-independent crop mapping behave deterministically', () => {
  const emptyEst = estimateApproximateTokens('');
  assert.equal(emptyEst.approxTokens, 0);

  const est = estimateApproximateTokens('One two three four five six seven eight.');
  assert.equal(est.words, 8);
  assert.ok(est.approxTokens > 0);
  assert.ok(est.approxTokensMin <= est.approxTokens);
  assert.ok(est.approxTokensMax >= est.approxTokens);

  const px1 = normalizedRectToCanvasPixels({ x: 0.25, y: 0.5, width: 0.5, height: 0.25 }, 800, 1000);
  assert.deepEqual(px1, { x: 200, y: 500, width: 400, height: 250 });

  const px2 = normalizedRectToCanvasPixels({ x: 0.25, y: 0.5, width: 0.5, height: 0.25 }, 1600, 2000);
  assert.deepEqual(px2, { x: 400, y: 1000, width: 800, height: 500 });
});

test('table formatting helpers convert multi-space/tab text to Markdown and CSV', () => {
  const raw = 'Metric\t2024\t2025\nRevenue\t100\t125';
  const md = formatRawTextAsMarkdownTable(raw);
  assert.equal(
    md,
    '| Metric | 2024 | 2025 |\n| --- | --- | --- |\n| Revenue | 100 | 125 |'
  );
  const csv = formatRawTextAsCsv('Item  Note\nAlpha  "Quoted, val"');
  assert.equal(csv, 'Item,Note\nAlpha,"""Quoted, val"""');
});

test('single-request LLM package bundles citations, uncertain table/OCR warnings, selected crops, and valid offline ZIP', () => {
  const docs = [makeDoc('doc-1', 'financials.pdf', 2)];
  const pages: PageRecord[] = [
    makePage({
      documentId: 'doc-1',
      sourceDocument: 'financials.pdf',
      pageNumber: 1,
      nativeText: 'Revenue   2024   2025\nAlpha   100   120',
      hasTableLikeLines: true,
      reviewStatus: 'needs_review',
      selected: true,
    }),
    makePage({
      documentId: 'doc-1',
      sourceDocument: 'financials.pdf',
      pageNumber: 2,
      nativeText: 'Tiny native fragment',
      ocrText: 'Scanned covenant text',
      ocrStatus: 'done',
      ocrConfidence: 62,
      activeSource: 'ocr',
      likelyScanned: true,
      reviewStatus: 'unreviewed',
      selected: true,
    }),
  ];

  // Minimal valid 1x1 PNG base64
  const samplePngUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  const crops: SavedCrop[] = [
    {
      id: 'crop-1',
      documentId: 'doc-1',
      sourceDocument: 'financials.pdf',
      pageNumber: 1,
      kind: 'crop',
      filename: 'financials-page-1-crop.png',
      dataUrl: samplePngUrl,
      width: 420,
      height: 240,
      createdAt: '12:00:00',
      selected: true,
    },
    {
      id: 'crop-2',
      documentId: 'doc-1',
      sourceDocument: 'financials.pdf',
      pageNumber: 2,
      kind: 'full-page',
      filename: 'financials-page-2.png',
      dataUrl: samplePngUrl,
      width: 800,
      height: 1000,
      createdAt: '12:01:00',
      selected: false,
    },
  ];

  const promptMd = buildCombinedOutputText({
    documents: docs,
    instructions: 'Analyze revenue table and covenant text in one pass.',
    format: 'markdown',
    pages,
    approvedRemovals: [],
    selectedCrops: crops,
  });

  // Confirms manual review is optional while warnings & selected images are packaged together
  assert.ok(promptMd.includes('manual review optional'));
  assert.ok(promptMd.includes('Extraction Warnings (Verify Uncertain Tables & OCR)'));
  assert.ok(promptMd.includes('Check table layout'));
  assert.ok(promptMd.includes('Low OCR confidence (62%)'));
  assert.ok(promptMd.includes('Prepared Visual Attachments (1)'));
  assert.ok(promptMd.includes('financials-page-1-crop.png'));
  assert.equal(promptMd.includes('financials-page-2.png'), false);

  const json = buildExportBundleJson({
    documents: docs,
    instructions: 'Analyze revenue table and covenant text in one pass.',
    pages,
    approvedRemovals: [],
    selectedCrops: crops,
  });
  assert.equal(json.manualReviewOptional, true);
  assert.equal(json.extractionWarningsSummary.pagesWithWarnings, 2);
  assert.equal(json.extractionWarningsSummary.uncertainTablePages, 1);
  assert.equal(json.extractionWarningsSummary.lowOcrConfidencePages, 1);
  assert.equal(json.preparedImages.length, 1);
  assert.equal(json.preparedImages[0].filename, 'financials-page-1-crop.png');
  assert.equal(json.selectedPages[0].originalExtractionPreserved, true);
  assert.equal(json.selectedPages[1].ocrConfidence, 62);
  // Original nativeText preserved untouched on OCR page
  assert.equal(pages[1].nativeText, 'Tiny native fragment');

  // Offline ZIP archive includes prompt-package.md, package-metadata.json, and selected PNG bytes
  const zipBytes = buildSingleRequestPackageZip({
    documents: docs,
    instructions: 'Analyze revenue table and covenant text in one pass.',
    format: 'markdown',
    pages,
    approvedRemovals: [],
    selectedCrops: crops,
  });
  assert.equal(zipBytes[0], 0x50); // 'P'
  assert.equal(zipBytes[1], 0x4b); // 'K'
  const zipText = new TextDecoder('latin1').decode(zipBytes);
  assert.ok(zipText.includes('prompt-package.md'));
  assert.ok(zipText.includes('package-metadata.json'));
  assert.ok(zipText.includes('images/financials-page-1-crop.png'));
  assert.equal(zipText.includes('financials-page-2.png'), false);
});
