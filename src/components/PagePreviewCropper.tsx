import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Crop,
  Crosshair,
  Download,
  Image as ImageIcon,
  Plus,
  RotateCcw,
  Trash2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { renderPdfPageToCanvas } from '../core/pdfExtractor';
import { downloadDataUrl, exportCanvasToPngDataUrl } from '../core/cropper';
import { makeSafeDownloadBase } from '../core/exportBuilder';
import { locateApproximateHighlights } from '../core/traceability';
import { formatPassageCitation } from '../core/review';
import type {
  CropRectNormalized,
  HighlightTarget,
  PageRecord,
  SavedCrop,
} from '../core/types';

interface PagePreviewCropperProps {
  pdfDoc: PDFDocumentProxy;
  page: PageRecord;
  pageCount: number;
  savedCrops: SavedCrop[];
  highlightTarget: HighlightTarget | null;
  onClearHighlight: () => void;
  onChangePage: (pageNumber: number) => void;
  onAddSavedCrop: (crop: SavedCrop) => void;
  onToggleCropSelected: (cropId: string) => void;
  onRemoveSavedCrop: (cropId: string) => void;
}

const ZOOM_LEVELS = [0.75, 1.0, 1.25, 1.5, 2.0];

export function PagePreviewCropper({
  pdfDoc,
  page,
  pageCount,
  savedCrops,
  highlightTarget,
  onClearHighlight,
  onChangePage,
  onAddSavedCrop,
  onToggleCropSelected,
  onRemoveSavedCrop,
}: PagePreviewCropperProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);

  const [zoom, setZoom] = useState<number>(1.0);
  const [rendering, setRendering] = useState<boolean>(false);
  const [renderError, setRenderError] = useState<string | null>(null);
  const [cropMode, setCropMode] = useState<boolean>(false);
  const [cropRect, setCropRect] = useState<CropRectNormalized | null>(null);
  const [dragOrigin, setDragOrigin] = useState<{ x: number; y: number } | null>(null);
  const [canvasCssSize, setCanvasCssSize] = useState<{ width: number; height: number }>({
    width: 0,
    height: 0,
  });
  const [exportNote, setExportNote] = useState<string | null>(null);

  useEffect(() => {
    setCropRect(null);
    setDragOrigin(null);
  }, [page.id]);

  useEffect(() => {
    let cancelled = false;
    const canvas = canvasRef.current;
    if (!canvas) return;

    setRendering(true);
    setRenderError(null);

    renderPdfPageToCanvas(pdfDoc, page.pageNumber, canvas, zoom, renderTaskRef)
      .then((res) => {
        if (cancelled) return;
        setCanvasCssSize({ width: res.cssWidth, height: res.cssHeight });
        setRendering(false);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('Rendering cancelled')) return;
        setRenderError(`Unable to render ${formatPassageCitation(page.sourceDocument, page.pageNumber)}: ${msg}`);
        setRendering(false);
      });

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // Ignore cancel error on unmount/re-render
        }
        renderTaskRef.current = null;
      }
    };
  }, [pdfDoc, page.id, page.pageNumber, page.sourceDocument, zoom]);

  const activeHighlight = useMemo(() => {
    if (!highlightTarget || highlightTarget.pageId !== page.id) return null;
    return locateApproximateHighlights(page, highlightTarget.queryText);
  }, [highlightTarget, page]);

  const getNormalizedPoint = (e: React.PointerEvent<HTMLDivElement>): { x: number; y: number } | null => {
    const target = e.currentTarget;
    const rect = target.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const x = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x, y };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!cropMode) return;
    const pt = getNormalizedPoint(e);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragOrigin(pt);
    setCropRect({ x: pt.x, y: pt.y, width: 0, height: 0 });
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!cropMode || !dragOrigin) return;
    const pt = getNormalizedPoint(e);
    if (!pt) return;
    const x = Math.min(dragOrigin.x, pt.x);
    const y = Math.min(dragOrigin.y, pt.y);
    const width = Math.abs(pt.x - dragOrigin.x);
    const height = Math.abs(pt.y - dragOrigin.y);
    setCropRect({ x, y, width, height });
  };

  const handlePointerUp = () => {
    if (!dragOrigin) return;
    setDragOrigin(null);
    if (cropRect && (cropRect.width < 0.015 || cropRect.height < 0.015)) {
      setCropRect(null);
    }
  };

  const handleCaptureImage = async (kind: 'crop' | 'full-page', downloadImmediately: boolean) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (kind === 'crop' && !cropRect) return;

    const { dataUrl, width, height } = await exportCanvasToPngDataUrl(
      canvas,
      kind === 'crop' ? cropRect : null
    );
    const safeName = makeSafeDownloadBase(page.sourceDocument);
    const suffix = kind === 'crop' ? '-crop' : '';
    const outFilename = `${safeName}-page-${page.pageNumber}${suffix}.png`;

    if (downloadImmediately) {
      downloadDataUrl(dataUrl, outFilename);
    }

    onAddSavedCrop({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      documentId: page.documentId,
      sourceDocument: page.sourceDocument,
      pageNumber: page.pageNumber,
      kind,
      filename: outFilename,
      dataUrl,
      width,
      height,
      createdAt: new Date().toLocaleTimeString(),
      selected: true,
    });
    setExportNote(
      downloadImmediately
        ? `Downloaded and selected ${outFilename} (${width}×${height}px) for LLM package`
        : `Added ${outFilename} (${width}×${height}px) to LLM package`
    );
  };

  const zoomIndex = ZOOM_LEVELS.indexOf(zoom);
  const selectedCropCount = savedCrops.filter((c) => c.selected).length;

  return (
    <section
      aria-label="Rendered page preview and PNG cropper"
      className="bg-white border border-slate-200 rounded-lg flex flex-col min-w-0"
    >
      <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <button
            type="button"
            disabled={page.pageNumber <= 1}
            onClick={() => onChangePage(page.pageNumber - 1)}
            aria-label="Previous page in document"
            className="p-2 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-blue-700"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="text-sm font-medium text-slate-900 tabular-nums px-1.5 whitespace-nowrap">
            Page {page.pageNumber} / {pageCount}
          </span>
          <button
            type="button"
            disabled={page.pageNumber >= pageCount}
            onClick={() => onChangePage(page.pageNumber + 1)}
            aria-label="Next page in document"
            className="p-2 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-blue-700"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            disabled={zoomIndex <= 0}
            onClick={() => setZoom(ZOOM_LEVELS[Math.max(0, zoomIndex - 1)])}
            aria-label="Zoom out"
            className="p-2 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-blue-700"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <span className="text-xs font-mono text-slate-700 tabular-nums px-1.5 whitespace-nowrap">
            {Math.round(zoom * 100)}%
          </span>
          <button
            type="button"
            disabled={zoomIndex >= ZOOM_LEVELS.length - 1}
            onClick={() => setZoom(ZOOM_LEVELS[Math.min(ZOOM_LEVELS.length - 1, zoomIndex + 1)])}
            aria-label="Zoom in"
            className="p-2 rounded-md border border-slate-200 text-slate-700 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none focus-visible:outline-2 focus-visible:outline-blue-700"
          >
            <ZoomIn className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={() => setCropMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-700 ${
              cropMode
                ? 'bg-blue-700 text-white border-blue-700'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <Crop className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{cropMode ? 'Cropping Active' : 'Draw Crop'}</span>
          </button>

          {cropRect && (
            <>
              <button
                type="button"
                onClick={() => handleCaptureImage('crop', false)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-700"
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Add Crop to Package</span>
              </button>
              <button
                type="button"
                onClick={() => handleCaptureImage('crop', true)}
                aria-label="Download crop PNG now"
                title="Download crop PNG now"
                className="p-2 text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md"
              >
                <Download className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setCropRect(null)}
                aria-label="Clear crop selection"
                className="p-2 text-slate-600 hover:text-slate-900 border border-slate-200 rounded-md hover:bg-slate-50"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          <button
            type="button"
            onClick={() => handleCaptureImage('full-page', false)}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-md transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-blue-700"
          >
            <ImageIcon className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Add Page Image</span>
          </button>
        </div>
      </div>

      {/* Traceability Highlight Status Banner */}
      {highlightTarget && highlightTarget.pageId === page.id && activeHighlight && (
        <div
          className={`px-4 py-2 border-b text-xs flex items-center justify-between gap-2 ${
            activeHighlight.available
              ? 'bg-amber-50 border-amber-200 text-amber-900'
              : 'bg-slate-100 border-slate-200 text-slate-700'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <Crosshair className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>
              <strong className="font-medium">{highlightTarget.label}:</strong>{' '}
              {activeHighlight.message}
            </span>
          </span>
          <button
            type="button"
            onClick={onClearHighlight}
            aria-label="Clear source highlight"
            className="p-1 rounded hover:bg-black/5 shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      <div className="px-4 py-2 bg-slate-50 border-b border-slate-200 text-xs text-slate-600">
        {cropMode
          ? 'Drag on the page below to select a region, then click Add Crop to Package to include it in your single LLM request.'
          : 'Enable Draw Crop or Add Page Image to attach charts, figures, or complex tables alongside your single LLM prompt.'}
      </div>

      {exportNote && (
        <div className="px-4 py-2 bg-green-50 border-b border-green-200 text-xs text-green-800 flex items-center justify-between gap-2">
          <span>{exportNote}</span>
          <button
            type="button"
            onClick={() => setExportNote(null)}
            className="text-green-900 underline text-xs"
          >
            Dismiss
          </button>
        </div>
      )}

      <div className="p-4 bg-slate-100/70 overflow-auto flex-1 min-h-[420px] max-h-[640px] flex justify-center items-start">
        {renderError ? (
          <div className="p-4 bg-red-50 border border-red-200 rounded-md text-sm text-red-800 max-w-md">
            {renderError}
          </div>
        ) : (
          <div
            className={`relative inline-block bg-white shadow-sm border border-slate-200 ${
              cropMode ? 'cursor-crosshair select-none touch-none' : ''
            }`}
            style={{
              width: canvasCssSize.width ? `${canvasCssSize.width}px` : 'auto',
              height: canvasCssSize.height ? `${canvasCssSize.height}px` : 'auto',
            }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
          >
            <canvas ref={canvasRef} className="block" />

            {/* Approximate PDF.js coordinate highlights */}
            {activeHighlight?.available &&
              activeHighlight.boxes.map((box, idx) => (
                <div
                  key={idx}
                  aria-hidden="true"
                  className="absolute bg-amber-300/35 border border-amber-600/80 rounded-[2px] pointer-events-none"
                  style={{
                    left: `${box.x * 100}%`,
                    top: `${box.y * 100}%`,
                    width: `${box.width * 100}%`,
                    height: `${box.height * 100}%`,
                  }}
                />
              ))}

            {rendering && (
              <div className="absolute inset-0 bg-white/75 flex items-center justify-center text-xs font-medium text-slate-600">
                Rendering page {page.pageNumber}...
              </div>
            )}

            {cropRect && cropRect.width > 0 && cropRect.height > 0 && (
              <div
                aria-label="Selected crop region"
                className="absolute border-2 border-blue-700 bg-blue-700/15 pointer-events-none"
                style={{
                  left: `${cropRect.x * 100}%`,
                  top: `${cropRect.y * 100}%`,
                  width: `${cropRect.width * 100}%`,
                  height: `${cropRect.height * 100}%`,
                }}
              />
            )}
          </div>
        )}
      </div>

      {savedCrops.length > 0 && (
        <div className="p-3 border-t border-slate-200 bg-white">
          <div className="flex items-center justify-between gap-2 mb-2">
            <h3 className="text-xs font-semibold text-slate-900">
              Prepared Images ({selectedCropCount}/{savedCrops.length} selected for package)
            </h3>
            <span className="text-xs text-slate-500">Checked images bundle into Prepare for LLM</span>
          </div>
          <div className="flex gap-3 overflow-x-auto pb-1">
            {savedCrops.map((crop) => (
              <div
                key={crop.id}
                className={`shrink-0 w-40 border rounded-md p-2 flex flex-col gap-1.5 ${
                  crop.selected ? 'border-blue-300 bg-blue-50/40' : 'border-slate-200 bg-slate-50 opacity-75'
                }`}
              >
                <img
                  src={crop.dataUrl}
                  alt={`${crop.sourceDocument} page ${crop.pageNumber} ${crop.kind}`}
                  className="w-full h-20 object-contain bg-white border border-slate-200 rounded"
                />
                <div
                  className="text-[11px] text-slate-700 truncate font-medium"
                  title={`${crop.sourceDocument}, page ${crop.pageNumber}`}
                >
                  {crop.sourceDocument} · p. {crop.pageNumber}
                </div>
                <div className="flex items-center justify-between gap-1">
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
                    <span>{crop.selected ? 'Included' : 'Excluded'}</span>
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
        </div>
      )}
    </section>
  );
}
