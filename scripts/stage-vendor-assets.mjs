import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const nodeModules = path.join(rootDir, 'node_modules');
const vendorDir = path.join(rootDir, 'public', 'vendor');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function copyFile(src, dest) {
  ensureDir(path.dirname(dest));
  fs.copyFileSync(src, dest);
}

function copyDir(src, dest) {
  if (!fs.existsSync(src)) {
    throw new Error(`Missing source directory: ${src}`);
  }
  ensureDir(dest);
  fs.cpSync(src, dest, { recursive: true, force: true });
}

function stagePdfJs() {
  const pdfJsBase = path.join(nodeModules, 'pdfjs-dist');
  const pdfJsOut = path.join(vendorDir, 'pdfjs');

  copyFile(
    path.join(pdfJsBase, 'build', 'pdf.worker.min.mjs'),
    path.join(pdfJsOut, 'pdf.worker.min.mjs')
  );
  copyDir(path.join(pdfJsBase, 'cmaps'), path.join(pdfJsOut, 'cmaps'));
  copyDir(path.join(pdfJsBase, 'standard_fonts'), path.join(pdfJsOut, 'standard_fonts'));
  copyDir(path.join(pdfJsBase, 'iccs'), path.join(pdfJsOut, 'iccs'));
  copyDir(path.join(pdfJsBase, 'wasm'), path.join(pdfJsOut, 'wasm'));
}

function stageTesseract() {
  const tessOut = path.join(vendorDir, 'tesseract');
  const coreOut = path.join(tessOut, 'core');
  const langOut = path.join(tessOut, 'lang');

  copyFile(
    path.join(nodeModules, 'tesseract.js', 'dist', 'worker.min.js'),
    path.join(tessOut, 'worker.min.js')
  );

  const coreSrcDir = path.join(nodeModules, 'tesseract.js-core');
  ensureDir(coreOut);
  for (const file of fs.readdirSync(coreSrcDir)) {
    if (file.startsWith('tesseract-core') && (file.endsWith('.wasm') || file.endsWith('.wasm.js'))) {
      copyFile(path.join(coreSrcDir, file), path.join(coreOut, file));
    }
  }

  copyFile(
    path.join(nodeModules, '@tesseract.js-data', 'eng', '4.0.0_best_int', 'eng.traineddata.gz'),
    path.join(langOut, 'eng.traineddata.gz')
  );
}

stagePdfJs();
stageTesseract();
console.log('Staged offline PDF.js and Tesseract.js assets to public/vendor/.');
