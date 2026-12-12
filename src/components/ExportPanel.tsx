import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Check,
  Copy,
  Download,
  FileCode2,
  FileText,
  Images,
  PackageCheck,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type {
  DocumentRecord,
  OutputFormat,
  PageRecord,
  RepeatedLineCandidate,
  SavedCrop,
} from '../core/types';
import {
  buildCombinedOutputText,
  buildExportBundleJson,
  buildSingleRequestPackageZip,
  estimateApproximateTokens,
  makeSafeDownloadBase,
  summarizeExtractionWarnings,
  summarizeReviewStates,
} from '../core/exportBuilder';
import { formatPassageCitation } from '../core/review';
import { downloadDataUrl, downloadTextFile } from '../core/cropper';
import { downloadBinaryFile } from '../core/zip';

interface ExportPanelProps {
  documents: DocumentRecord[];
  pages: PageRecord[];
  approvedRemovals: RepeatedLineCandidate[];
  savedCrops: SavedCrop[];
  preparedBannerCount?: number | null;
  onDismissPreparedBanner?: () => void;
  onOpenPageInReview: (pageId: string) => void;
  onToggleCropSelected: (cropId: string) => void;
  onRemoveSavedCrop: (cropId: string) => void;
}

export function ExportPanel({
  documents,
  pages,
  approvedRemovals,
  savedCrops,
  preparedBannerCount,
  onDismissPreparedBanner,
  onOpenPageInReview,
  onToggleCropSelected,
  onRemoveSavedCrop,
}: ExportPanelProps) {
  const [instructions, setInstructions] = useState<string>('');
  const [format, setFormat] = useState<OutputFormat>('markdown');
  const [includePassageCitations, setIncludePassageCitations] = useState<boolean>(true);
  const [includeExtractionWarnings, setIncludeExtractionWarnings] = useState<boolean>(true);
  const [isManuallyEdited, setIsManuallyEdited] = useState<boolean>(false);

  const generatedOutput = useMemo(
    () =>
      buildCombinedOutputText({
        documents,
        instructions,
        format,
        pages,
        approvedRemovals,
        selectedCrops: savedCrops,
        includePassageCitations,
        includeExtractionWarnings,
      }),
    [
      documents,
      instructions,
      format,
      pages,
      approvedRemovals,
      savedCrops,
      includePassageCitations,
      includeExtractionWarnings,
    ]
  );

  const [finalText, setFinalText] = useState<string>(generatedOutput);
  const [copied, setCopied] = useState<boolean>(false);

  useEffect(() => {
    if (!isManuallyEdited) {
      setFinalText(generatedOutput);
    }
  }, [generatedOutput, isManuallyEdited]);

  const tokenStats = useMemo(() => estimateApproximateTokens(finalText), [finalText]);
  const selectedPages = useMemo(() => pages.filter((p) => p.selected), [pages]);
  const selectedCrops = useMemo(() => savedCrops.filter((c) => c.selected), [savedCrops]);
  const reviewSummary = useMemo(() => summarizeReviewStates(selectedPages), [selectedPages]);
  const warningsSummary = useMemo(
    () => summarizeExtractionWarnings(selectedPages, approvedRemovals),
    [selectedPages, approvedRemovals]
  );
  const unreviewedSelectedPages = useMemo(
    () => selectedPages.filter((p) => p.reviewStatus !== 'reviewed'),
    [selectedPages]
  );

  const baseName =
    documents.length === 1
      ? makeSafeDownloadBase(documents[0].filename)
      : `${documents.length}-documents`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(finalText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const handleDownloadZipPackage = () => {
    const zipBytes = buildSingleRequestPackageZip({
      documents,
      instructions,
      format,
      pages,
      approvedRemovals,
      selectedCrops: savedCrops,
      includePassageCitations,
      includeExtractionWarnings,
      promptOverrideText: finalText,
    });
    downloadBinaryFile(zipBytes, `${baseName}-llm-package.zip`, 'application/zip');
  };

  const handleDownloadSelectedImages = () => {
    selectedCrops.forEach((crop, idx) => {
      setTimeout(() => {
        downloadDataUrl(crop.dataUrl, crop.filename);
      }, idx * 140);
    });
  };

  const handleDownloadMarkdown = () => {
    downloadTextFile(finalText, `${baseName}-prepared.md`, 'text/markdown;charset=utf-8');
  };

  const handleDownloadPlainText = () => {
    downloadTextFile(finalText, `${baseName}-prepared.txt`, 'text/plain;charset=utf-8');
  };

  const handleDownloadJson = () => {
    const bundle = buildExportBundleJson({
      documents,
      instructions,
      pages,
      approvedRemovals,
      selectedCrops: savedCrops,
    });
    downloadTextFile(
      JSON.stringify(bundle, null, 2),
      `${baseName}-prepared.json`,
      'application/json;charset=utf-8'
    );
  };

  return (
    <section
      aria-label="Prepare and export single-request LLM package"
      className="bg-white border border-slate-200 rounded-lg p-5 space-y-5"
    >
      {typeof preparedBannerCount === 'number' && (
        <div className="p-3 bg-blue-50 border border-blue-200 rounded-md flex items-center justify-between gap-3 text-xs text-blue-900">
          <span className="inline-flex items-center gap-2">
            <PackageCheck className="w-4 h-4 text-blue-700 shrink-0" aria-hidden="true" />
            <span>
              Prepared local single-request package with <strong>{selectedPages.length}</strong>{' '}
              page{selectedPages.length === 1 ? '' : 's'},{' '}
              <strong>{warningsSummary.pagesWithWarnings}</strong> extraction warning page
              {warningsSummary.pagesWithWarnings === 1 ? '' : 's'}, and{' '}
              <strong>{selectedCrops.length}</strong> selected image crop
              {selectedCrops.length === 1 ? '' : 's'}. Original extractions remain preserved.
            </span>
          </span>
          {onDismissPreparedBanner && (
            <button
              type="button"
              onClick={onDismissPreparedBanner}
              className="text-blue-900 underline shrink-0"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Prepare for LLM (Single-Request Package)
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            Packages selected text across {documents.length} PDF{documents.length === 1 ? '' : 's'},{' '}
            <span className="font-mono">[filename.pdf, page N]</span> citations, extraction warnings
            for uncertain tables/OCR, and selected image crops together—without calling any LLM API.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-md">
          <button
            type="button"
            onClick={() => setFormat('markdown')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              format === 'markdown'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Markdown
          </button>
          <button
            type="button"
            onClick={() => setFormat('text')}
            className={`px-3 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap ${
              format === 'text'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Plain Text
          </button>
        </div>
      </div>

      {/* Package Options & Summary */}
      <div className="p-3 bg-slate-50 border border-slate-200 rounded-md flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-slate-700 tabular-nums space-x-2">
          <span>
            Package status:{' '}
            <strong className="font-semibold text-slate-900">
              {selectedPages.length} pages
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span className={warningsSummary.pagesWithWarnings > 0 ? 'text-amber-800 font-medium' : ''}>
            {warningsSummary.pagesWithWarnings} with warnings
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-blue-800 font-medium">
            {selectedCrops.length} image crop{selectedCrops.length === 1 ? '' : 's'}
          </span>
          <span aria-hidden="true">·</span>
          <span className="text-green-800">{reviewSummary.reviewed} reviewed (optional)</span>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeExtractionWarnings}
              onChange={(e) => setIncludeExtractionWarnings(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
            />
            <span>Flag uncertain tables &amp; OCR warnings</span>
          </label>

          <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includePassageCitations}
              onChange={(e) => setIncludePassageCitations(e.target.checked)}
              className="w-4 h-4 rounded border-slate-300 text-blue-700 focus:ring-blue-700"
            />
            <span>Prefix passages with [filename.pdf, page N]</span>
          </label>
        </div>
      </div>

      {/* Selected Image Crops Selector & Attachment Helper */}
      <div className="p-3.5 border border-slate-200 rounded-md space-y-3 bg-slate-50/50">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold text-slate-900">
              Prepared Image Crops ({selectedCrops.length}/{savedCrops.length} selected)
            </h3>
            <p className="text-[11px] text-slate-600">
              Selected crops are listed in the prompt manifest and bundled into the `.zip` export so
              you can attach them alongside this text in the same single LLM request.
            </p>
          </div>
          {selectedCrops.length > 0 && (
            <button
              type="button"
              onClick={handleDownloadSelectedImages}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md whitespace-nowrap"
            >
              <Images className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Download {selectedCrops.length} Selected PNG{selectedCrops.length === 1 ? '' : 's'}</span>
            </button>
          )}
        </div>

        {savedCrops.length === 0 ? (
          <p className="text-xs text-slate-500">
            No image crops added yet. Open any page in Review Queue and use <strong>Draw Crop</strong>{' '}
            or <strong>Add Page Image</strong> to attach charts, figures, or complex tables.
          </p>
        ) : (
          <div className="flex gap-3 overflow-x-auto pb-1">
            {savedCrops.map((crop) => (
              <div
                key={crop.id}
                className={`shrink-0 w-44 border rounded-md p-2 flex flex-col gap-1.5 bg-white ${
                  crop.selected ? 'border-blue-300 ring-1 ring-blue-200' : 'border-slate-200 opacity-70'
                }`}
              >
                <img
                  src={crop.dataUrl}
                  alt={`${crop.sourceDocument} page ${crop.pageNumber} ${crop.kind}`}
                  className="w-full h-20 object-contain bg-slate-50 border border-slate-200 rounded"
                />
                <div className="text-[11px] font-medium text-slate-800 truncate" title={crop.filename}>
                  {crop.sourceDocument} · p. {crop.pageNumber}
                </div>
                <div className="text-[10px] text-slate-500 tabular-nums">
                  {crop.kind === 'crop' ? 'Crop' : 'Full page'} · {crop.width}×{crop.height}px
                </div>
                <div className="flex items-center justify-between gap-1 pt-0.5">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={crop.selected}
                    onClick={() => onToggleCropSelected(crop.id)}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-800 hover:text-blue-700"
                  >
                    <span
                      className={`w-3.5 h-3.5 rounded border inline-flex items-center justify-center ${
                        crop.selected
                          ? 'bg-blue-700 border-blue-700 text-white'
                          : 'bg-white border-slate-300 text-transparent'
                      }`}
                    >
                      <Check className="w-2.5 h-2.5" aria-hidden="true" />
                    </span>
                    <span>{crop.selected ? 'Selected' : 'Skip'}</span>
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => downloadDataUrl(crop.dataUrl, crop.filename)}
                      aria-label={`Download ${crop.filename}`}
                      className="p-1 text-blue-700 hover:bg-blue-50 rounded"
                    >
                      <Download className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveSavedCrop(crop.id)}
                      aria-label={`Remove ${crop.filename}`}
                      className="p-1 text-slate-500 hover:text-red-700 rounded"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Non-blocking Optional Review Notice */}
      {unreviewedSelectedPages.length > 0 && (
        <div className="p-3 bg-amber-50 border border-amber-200 rounded-md space-y-2 text-xs text-amber-900">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
            <span>
              <strong className="font-semibold">
                Optional review note: {unreviewedSelectedPages.length} selected page
                {unreviewedSelectedPages.length === 1 ? ' has' : 's have'} not been manually reviewed
              </strong>{' '}
              ({warningsSummary.uncertainTablePages} uncertain table,{' '}
              {warningsSummary.likelyScannedPages} likely scanned,{' '}
              {warningsSummary.lowOcrConfidencePages} low OCR confidence). Manual review is not
              required—all detected warnings are included in the package, or click any page to
              inspect it:
            </span>
          </div>
          <div className="pl-6 flex flex-wrap gap-1.5">
            {unreviewedSelectedPages.slice(0, 14).map((page) => (
              <button
                key={page.id}
                type="button"
                onClick={() => onOpenPageInReview(page.id)}
                className="px-2 py-1 text-[11px] font-medium bg-white border border-amber-300 text-amber-900 hover:bg-amber-100 rounded transition-colors tabular-nums"
              >
                {formatPassageCitation(page.sourceDocument, page.pageNumber)}
              </button>
            ))}
            {unreviewedSelectedPages.length > 14 && (
              <span className="text-[11px] text-amber-800 self-center">
                +{unreviewedSelectedPages.length - 14} more
              </span>
            )}
          </div>
        </div>
      )}

      {/* Optional Instructions / Question */}
      <div className="space-y-1.5">
        <label htmlFor="prompt-instructions" className="block text-xs font-semibold text-slate-800">
          Instructions or Question for Your Single LLM Request (placed at top of package)
        </label>
        <textarea
          id="prompt-instructions"
          value={instructions}
          onChange={(e) => setInstructions(e.target.value)}
          rows={3}
          placeholder="Example: Answer in one response using all excerpts and attached PNG crops, citing [filename.pdf, page N], and note any warnings on uncertain tables or OCR."
          className="w-full p-3 text-sm bg-white border border-slate-300 rounded-md focus-visible:outline-2 focus-visible:outline-blue-700"
        />
      </div>

      {/* Approximate Token Estimate & Stats */}
      <div className="p-3 bg-slate-50 border border-slate-200 rounded-md flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs text-slate-700 tabular-nums space-x-2">
          <span>
            <strong className="font-semibold text-slate-900">{selectedPages.length}</strong> pages
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="font-semibold text-slate-900">
              {tokenStats.words.toLocaleString()}
            </strong>{' '}
            words
          </span>
          <span aria-hidden="true">·</span>
          <span>
            <strong className="font-semibold text-slate-900">
              {tokenStats.characters.toLocaleString()}
            </strong>{' '}
            chars
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Approximate token estimate:{' '}
            <strong className="font-semibold text-slate-900">
              ~{tokenStats.approxTokens.toLocaleString()}
            </strong>{' '}
            ({tokenStats.approxTokensMin.toLocaleString()}–
            {tokenStats.approxTokensMax.toLocaleString()})
          </span>
        </div>

        <span className="text-[11px] text-slate-500">
          Token estimate is approximate; actual counts vary by model and tokenizer.
        </span>
      </div>

      {/* Editable Final Text */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="final-output-editor" className="text-xs font-semibold text-slate-800">
            Packaged Prompt Preview (Editable)
          </label>
          {isManuallyEdited && (
            <button
              type="button"
              onClick={() => {
                setIsManuallyEdited(false);
                setFinalText(generatedOutput);
              }}
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
            >
              <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
              <span>Rebuild Package</span>
            </button>
          )}
        </div>

        <textarea
          id="final-output-editor"
          value={finalText}
          onChange={(e) => {
            setIsManuallyEdited(true);
            setFinalText(e.target.value);
          }}
          rows={15}
          className="w-full p-3 text-xs font-mono leading-relaxed text-slate-900 bg-white border border-slate-300 rounded-md focus-visible:outline-2 focus-visible:outline-blue-700"
        />
      </div>

      {/* Export Actions */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          disabled={finalText.trim().length === 0}
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md disabled:opacity-40 whitespace-nowrap"
        >
          {copied ? (
            <Check className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <Copy className="w-3.5 h-3.5" aria-hidden="true" />
          )}
          <span>{copied ? 'Copied Prompt Package' : 'Copy Prompt Package'}</span>
        </button>

        <button
          type="button"
          disabled={selectedPages.length === 0 && selectedCrops.length === 0}
          onClick={handleDownloadZipPackage}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md disabled:opacity-40 whitespace-nowrap"
        >
          <Archive className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Download Full Package (.zip)</span>
        </button>

        <button
          type="button"
          disabled={finalText.trim().length === 0}
          onClick={handleDownloadMarkdown}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md disabled:opacity-40 whitespace-nowrap"
        >
          <Download className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Markdown (.md)</span>
        </button>

        <button
          type="button"
          disabled={finalText.trim().length === 0}
          onClick={handleDownloadPlainText}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md disabled:opacity-40 whitespace-nowrap"
        >
          <FileText className="w-3.5 h-3.5" aria-hidden="true" />
          <span>Plain Text (.txt)</span>
        </button>

        <button
          type="button"
          disabled={selectedPages.length === 0}
          onClick={handleDownloadJson}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-md disabled:opacity-40 whitespace-nowrap"
        >
          <FileCode2 className="w-3.5 h-3.5" aria-hidden="true" />
          <span>JSON (.json)</span>
        </button>
      </div>
    </section>
  );
}
