# Local PDF Prep

A privacy-first, multi-document browser workbench for preprocessing PDFs before sending their contents to an LLM. Everything runs locally as static HTML, CSS, and JavaScript with **no backend**, **no LLM API calls**, **no analytics**, and **no external runtime requests**.

---

## Privacy & Session Storage Behavior

- **100% browser-local execution:** PDF parsing, page rendering, OCR, BM25 search, header/footer cleanup, and exports happen strictly inside your browser tab using staged local assets.
- **No cross-session document persistence:** Loaded PDFs, extracted text, edits, search queries, and review notes stay in volatile session memory only and clear when you close or refresh the page unless you explicitly download/copy an export.
- **No redaction:** This tool prepares and reviews text and crops; it does not permanently redact or sanitize sensitive PDF bytes.

---

## Architecture & Key Features

### Multi-Document Shared Data Model (`src/core/types.ts`)

Every loaded PDF receives a `DocumentRecord` (`id`, `filename`, `fileSizeBytes`, `pageCount`, `extractionStatus`) and per-page `PageRecord` items keyed by `pageId = "${documentId}::${pageNumber}"`. Each page preserves immutable `nativeText` and `ocrText`, tracks `activeSource` (`'native' | 'ocr'`), stores user edits separately in `manualEdit`, records PDF.js text-span coordinates (`textSpans`), heuristic warning flags, and human review states (`'unreviewed' | 'needs_review' | 'reviewed'`).

### 1. Extraction Quality Dashboard (`src/components/QualityDashboardPanel.tsx`)

- Shows loaded document counts, total pages, extraction progress, pages needing attention, reviewed count, and selected-for-export count (including how many selected pages remain unreviewed).
- Flags pages with little native text (`likely_scanned`), table-like column spacing (`table_spacing`), dense layouts (`dense_layout`), substantial embedded images/vector paths (`visual_content`), low OCR confidence (`low_ocr_confidence`), or extraction errors (`extraction_error`).
- Displays the exact reason for each flag, lets users filter by document or flag type and jump straight into Review Queue, and states clearly that flags are heuristics rather than guarantees.

### 2. Source Traceability (`src/core/traceability.ts`, `PagePreviewCropper.tsx`)

- Preserves `[filename.pdf, page N]` references across search results, passage lists, edits, Markdown/Plain Text exports, and structured JSON metadata.
- Clicking any search result, snippet, or passage opens its source document and page and renders translucent **approximate** highlight boxes derived from normalized PDF.js viewport text transforms.
- When highlighting is unavailable or unreliable (e.g., OCR text without PDF.js text boxes, heavily rotated spans, or edited text that no longer matches native spans), the interface opens the source page cleanly and states that approximate highlighting is unavailable without pretending exactness.

### 3. Multi-Document Search (`src/core/search.ts`, `SearchFilterPanel.tsx`)

- Indexes and ranks the live active text (`nativeText` or `ocrText`, plus approved cleanup and `manualEdit` overrides) across all loaded PDFs using **hybrid local search**: **Okapi BM25** paired with **case-insensitive, Unicode-normalized (`NFKC`) literal and partial-word substring matching**.
- Searching `Myu`, `LLM`, or `myullm` finds `MyuLLM` even when BM25 alone assigns `0` score.
- Ranks matches transparently and labels why each page matched:
  1. **Exact phrase** (`exact_phrase`) — literal normalized phrase or literal punctuation expression bounded by non-word edges.
  2. **Whole word** (`whole_word`) — exact word match (single word or all space-separated query words appearing as whole words).
  3. **All terms (incl. partial)** (`all_terms`) — all space-separated query words match (at least one via partial-word substring).
  4. **Partial word** / **Whole word (partial overlap)** — substring match inside a longer word (`Myu` in `MyuLLM`) or subset of multi-word terms.
- **Punctuation handling:** Punctuation such as `/` in `Myu/LLM` is matched **literally** rather than silently interpreted as `AND`, `OR`, or regex. Use spaces between words to search terms independently.
- **Multi-word searches:** Space-separated words rank full literal phrases highest, followed by all-words-matched, all-terms-including-partials, and partial term overlaps.
- Includes document dropdown and page-range filters (e.g., `1-5, 8`), surrounding-text snippet toggles, and one-click selection of Top 3 / Top 5 / All Matches with `±1` adjacent context pages strictly clamped within each source document.
- Explicitly notes when zero results occur that visible text on scanned or graphical pages may not have been extracted or OCRed yet—never claiming a term is absent from the PDF.
- **Future Enhancement — Optional Local Semantic Search:** Client-side neural embeddings (e.g., an in-browser WebAssembly/WebGPU quantized embedding model bundled locally as a static asset) are intentionally deferred to keep the default offline bundle lean and avoid slow cold-start memory overhead; external embedding APIs will never be used.

### 4. Optional Review & Visual Cropping (`PageSidebar.tsx`, `PagePreviewCropper.tsx`, `PageInspectorPanel.tsx`)

- **Manual review is optional, not mandatory:** You can inspect or skip flagged pages and go straight to **Prepare for LLM** at any time; review state never blocks export.
- Provides a queue of flagged pages across loaded documents (`Queue`, `Unrev Sel`, `All`, `Done`) plus one-click `Next flagged` navigation.
- Shows the rendered source page beside editable extracted text, immutable `Original Native` and `Original OCR` tabs, native/OCR switching, optional reviewer notes, and `Mark Page Reviewed` controls.
- Lets users draw zoom-independent region crops (**Draw Crop** → **Add Crop to Package**) or capture full-page PNGs (**Add Page Image**) and toggle which prepared images are included in the final request.

### 5. One-Click "Prepare for LLM" Single-Request Package (`src/core/exportBuilder.ts`, `src/core/zip.ts`, `ExportPanel.tsx`)

- Optimized for a **single LLM request** with zero LLM API calls or iterative tool-calling loops.
- Clicking **Prepare for LLM** bundles selected text, `[filename.pdf, page N]` citations, extraction warnings flagging uncertain tables (`table_spacing`) and OCR/scanned pages (`likely_scanned`, `low_ocr_confidence`), and selected image crops together while preserving original `nativeText` and `ocrText`.
- Supports one-click **Copy Prompt Package**, **Download Full Package (.zip)** (bundling `prompt-package.md`/`txt`, `package-metadata.json`, and `images/*.png` offline without external ZIP dependencies), **Download Selected PNGs**, and individual `.md`, `.txt`, and `.json` exports so you can attach prepared images in the same LLM request.

---

## Setup & Running Locally

### Prerequisites

- Node.js 20+ and npm (for initial dependency install and building static assets)
- A local static HTTP server (such as Python's built-in `http.server`)

> **Why a local HTTP server is required:** Modern browsers restrict `file://` URLs from spawning Web Workers, loading ES modules, or fetching local `.wasm` and `.traineddata.gz` assets. Always serve `dist/` over `http://localhost` (or `http://127.0.0.1`).

### 1. Install dependencies and stage local runtime assets

```bash
npm install
npm run stage-assets
```

### 2. Build the standalone static site

```bash
npm run build
```

This creates a self-contained static bundle in `dist/` (including `dist/vendor/pdfjs/...` and `dist/vendor/tesseract/...`).

### 3. Run offline with a local static server

```bash
cd dist
python3 -m http.server 8000
```

Open `http://localhost:8000` in your browser. Once loaded, you can disconnect from the internet completely.

---

## Adding Offline OCR Languages

English (`eng`) is included locally in `public/vendor/tesseract/lang/eng.traineddata.gz`.

To add another language (for example Spanish `spa`, French `fra`, or German `deu`) offline:

1. **Option A — Load from disk in the UI:** Click **Load .traineddata** in the Local OCR controls and select a local `<lang>.traineddata` or `<lang>.traineddata.gz` file from your computer.
2. **Option B — Host in the static folder:** Place `<lang>.traineddata.gz` into `public/vendor/tesseract/lang/` before building (or directly into `dist/vendor/tesseract/lang/`), then enter `<lang>` in the OCR Language box.

---

## Heuristic & Extraction Limitations

- **Complex layouts:** PDF.js extracts text spans with coordinates; multi-column articles, sidebars, rotated labels, and overlapping annotations may extract out of ideal reading order.
- **Tables:** PDF.js alone does not reliably reconstruct complex tables, merged cells, or nested headers. Automatic table reconstruction is **not implemented**; use the **Cleanup** tab to manually reformat table text into Markdown, CSV, or aligned plain text.
- **Local OCR accuracy:** Tesseract.js may misread small numbers, dense financial tables, mathematical symbols, and handwriting.
- **May need OCR (`likely_scanned`):** Triggered when `< 40` non-whitespace native characters are extracted. *Limitation:* Cover pages or dividers can falsely trigger this, while garbled >40-char text layers are missed.
- **Check table layout (`table_spacing`):** Triggered by lines with tabs or 3+ space gaps. *Limitation:* Misses tight borderless tables and can falsely flag indented lists or code blocks.
- **Dense text / layout (`dense_layout`):** Triggered when `>= 3,500` characters or `>= 70` lines are extracted. *Limitation:* Cannot tell clean long-form prose from cramped multi-column text.
- **Visual content (`visual_content`):** Triggered via PDF.js operator list (`>= 1` image paint op or `>= 40` vector/form ops). *Limitation:* Decorative watermarks, rules, or repeated logos can trigger this flag.
- **Low OCR confidence (`low_ocr_confidence`):** Triggered when Tesseract mean confidence is `< 75%`. *Limitation:* Coarse page average; high confidence can still miss misread digits.
- **Approximate PDF.js highlights:** Highlight boxes map normalized viewport transforms from `nativeText` spans. They are unavailable for OCR-only text, skipped when spans are heavily rotated (`coordinatesReliable = false`), and may miss edited/reformatted passages.
- **Token estimates:** Character/word token counts (`~4 chars/token`) are approximate.

---

## Running Automated Tests

```bash
npm test
```

Tests verify multi-document BM25 ranking and document/page-range filtering, per-document `±1` adjacent context clamping, `[filename.pdf, page N]` citations and immutable originals, approximate highlight availability/fallbacks, repeated header/footer cleanup, heuristic quality flags with limitations, review-state export summaries, and crop/table helpers.

---

## Manual Testing Checklist

1. **Multi-Document Loading & Quality Dashboard**
   - [ ] Drop or select 2+ PDFs (including one password-protected PDF); unlock the encrypted file and skip/remove a document cleanly without losing other loaded PDFs.
   - [ ] Check the **Dashboard** KPIs, per-document counts, and **Quality Flags & Attention Queue** filters; click **Open in Review** on a flagged page.
   - [ ] Reload the browser tab and confirm no document contents remain persisted across sessions.
2. **Source Traceability & Multi-Document Search**
   - [ ] Open **Search**, filter by one document and by page range (e.g. `1-3`), toggle **Include surrounding text**, and select **Top 3 + Context**; verify adjacent pages do not bleed across documents.
   - [ ] Click a search result to open its exact source document/page and confirm translucent approximate highlight boxes appear on native PDF.js pages.
   - [ ] Switch a page to **Use OCR** (or inspect a passage whose coordinates are unavailable) and confirm the viewer shows the source page with a clear *unavailable* banner instead of fake highlight boxes.
3. **Review Queue, OCR, Cleanup & Export**
   - [ ] Navigate through flagged pages in **Review Queue** using `Next flagged`; edit text in **Editable Active Text**, add a review note, verify **Original Native** and **Original OCR** remain unchanged, and click **Mark Page Reviewed**.
   - [ ] Toggle **Draw Crop** on a page preview, draw a rectangle, change zoom from `100%` to `150%` to verify alignment, and download crop/full-page PNGs offline.
   - [ ] Open **Export**, check the warning listing any **selected pages that remain unreviewed** (click one to jump to review), and verify `[filename.pdf, page N]` citations and JSON `reviewSummary` / `selectedPages` in `.md`, `.txt`, and `.json` downloads.
