import type { CropRectNormalized } from './types';

export interface PixelRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Maps a normalized [0..1] crop selection to actual backing canvas pixel coordinates,
 * keeping crops aligned regardless of CSS display scaling, DPR, or PDF zoom level.
 */
export function normalizedRectToCanvasPixels(
  rect: CropRectNormalized,
  canvasWidth: number,
  canvasHeight: number
): PixelRect {
  const clampedX = Math.max(0, Math.min(1, rect.x));
  const clampedY = Math.max(0, Math.min(1, rect.y));
  const clampedRight = Math.max(clampedX, Math.min(1, rect.x + rect.width));
  const clampedBottom = Math.max(clampedY, Math.min(1, rect.y + rect.height));

  const x = Math.round(clampedX * canvasWidth);
  const y = Math.round(clampedY * canvasHeight);
  const width = Math.max(1, Math.round((clampedRight - clampedX) * canvasWidth));
  const height = Math.max(1, Math.round((clampedBottom - clampedY) * canvasHeight));

  return { x, y, width, height };
}

export async function exportCanvasToPngDataUrl(
  sourceCanvas: HTMLCanvasElement,
  cropRect?: CropRectNormalized | null
): Promise<{ dataUrl: string; width: number; height: number }> {
  if (!cropRect) {
    return {
      dataUrl: sourceCanvas.toDataURL('image/png'),
      width: sourceCanvas.width,
      height: sourceCanvas.height,
    };
  }

  const px = normalizedRectToCanvasPixels(cropRect, sourceCanvas.width, sourceCanvas.height);
  const outCanvas = document.createElement('canvas');
  outCanvas.width = px.width;
  outCanvas.height = px.height;

  const ctx = outCanvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize 2D context for PNG crop export.');
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, px.width, px.height);
  ctx.drawImage(
    sourceCanvas,
    px.x,
    px.y,
    px.width,
    px.height,
    0,
    0,
    px.width,
    px.height
  );

  const dataUrl = outCanvas.toDataURL('image/png');
  outCanvas.width = 0;
  outCanvas.height = 0;

  return { dataUrl, width: px.width, height: px.height };
}

export function downloadDataUrl(dataUrl: string, filename: string): void {
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function downloadTextFile(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
