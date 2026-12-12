import type { PageRecord, RepeatedLineCandidate } from './types';
import { applyApprovedLineRemovals } from './cleanup';

/**
 * Resolves the effective text for a page:
 * 1. User manual edit (if saved) takes precedence.
 * 2. Otherwise uses the selected source (OCR or native), with approved repeated
 *    headers/footers optionally removed.
 * Original nativeText and ocrText are never mutated.
 */
export function resolveEffectivePageText(
  page: PageRecord,
  approvedRemovals: RepeatedLineCandidate[]
): string {
  if (typeof page.manualEdit === 'string') {
    return page.manualEdit;
  }
  const baseText = page.activeSource === 'ocr' ? page.ocrText : page.nativeText;
  return applyApprovedLineRemovals(baseText, approvedRemovals);
}

function splitRowColumns(line: string): string[] {
  if (line.includes('\t')) {
    return line
      .split(/\t+/)
      .map((cell) => cell.trim())
      .filter((cell, idx, arr) => cell.length > 0 || (idx > 0 && idx < arr.length - 1));
  }
  return line
    .split(/\s{2,}/)
    .map((cell) => cell.trim())
    .filter((cell) => cell.length > 0);
}

export function formatRawTextAsMarkdownTable(rawText: string): string {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  if (lines.length === 0) return '';

  const rows = lines.map(splitRowColumns);
  const maxCols = Math.max(...rows.map((r) => r.length), 1);

  const normalizedRows = rows.map((row) => {
    const padded = [...row];
    while (padded.length < maxCols) padded.push('');
    return padded.map((cell) => cell.replace(/\|/g, '\\|'));
  });

  const header = `| ${normalizedRows[0].join(' | ')} |`;
  const separator = `| ${Array(maxCols).fill('---').join(' | ')} |`;
  const body = normalizedRows.slice(1).map((r) => `| ${r.join(' | ')} |`);

  return [header, separator, ...body].join('\n');
}

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function formatRawTextAsCsv(rawText: string): string {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  if (lines.length === 0) return '';

  return lines.map((line) => splitRowColumns(line).map(escapeCsvCell).join(',')).join('\n');
}

export function formatRawTextAsPlainTable(rawText: string): string {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0);

  if (lines.length === 0) return '';

  const rows = lines.map(splitRowColumns);
  const maxCols = Math.max(...rows.map((r) => r.length), 1);
  const colWidths = Array(maxCols).fill(0);

  for (const row of rows) {
    row.forEach((cell, i) => {
      colWidths[i] = Math.max(colWidths[i], cell.length);
    });
  }

  return rows
    .map((row) =>
      row
        .map((cell, i) => (i === row.length - 1 ? cell : cell.padEnd(colWidths[i] + 2, ' ')))
        .join('')
        .trimEnd()
    )
    .join('\n');
}
