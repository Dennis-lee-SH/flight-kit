// Text extraction, done on this device. Nothing is sent anywhere.
import * as pdfjsLib from '../vendor/pdfjs/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;

export const PDF_OPTS = {
  cMapUrl: new URL('../vendor/pdfjs/cmaps/', import.meta.url).href,
  cMapPacked: true,
  standardFontDataUrl: new URL('../vendor/pdfjs/standard_fonts/', import.meta.url).href,
  isEvalSupported: false,
};

export { pdfjsLib };

const TEXT_CHUNK = 3000; // characters per "page" for plain text files

export function kindOf(file) {
  const n = file.name.toLowerCase();
  if (file.type === 'application/pdf' || n.endsWith('.pdf')) return 'pdf';
  if (n.endsWith('.html') || n.endsWith('.htm') || file.type === 'text/html') return 'html';
  if (n.endsWith('.txt') || n.endsWith('.md') || n.endsWith('.text') || file.type.startsWith('text/')) return 'text';
  return null;
}

// Join pdf.js text items into readable lines.
export function itemsToText(items) {
  let out = '';
  let lastY = null;
  for (const it of items) {
    if (!('str' in it)) continue;
    const y = it.transform ? it.transform[5] : null;
    if (lastY !== null && y !== null && Math.abs(y - lastY) > 2) out += '\n';
    else if (out && !out.endsWith(' ') && !out.endsWith('\n') && it.str && !it.str.startsWith(' ')) out += ' ';
    out += it.str;
    if (it.hasEOL) out += '\n';
    lastY = y;
  }
  return out.replace(/[ \t]+\n/g, '\n').trim();
}

// onPage(pageNumber, total) is called after each page.
export async function extractPdf(blob, onPage) {
  const data = new Uint8Array(await blob.arrayBuffer());
  const doc = await pdfjsLib.getDocument({ data, ...PDF_OPTS }).promise;
  const pages = [];
  try {
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const tc = await page.getTextContent();
      pages.push({ page: i, text: itemsToText(tc.items) });
      page.cleanup();
      if (onPage) onPage(i, doc.numPages);
    }
  } finally {
    await doc.destroy();
  }
  return pages;
}

function chunkText(text) {
  const pages = [];
  let i = 0;
  let n = 1;
  while (i < text.length) {
    let end = Math.min(text.length, i + TEXT_CHUNK);
    if (end < text.length) {
      const nl = text.lastIndexOf('\n', end);
      if (nl > i + TEXT_CHUNK / 2) end = nl + 1;
    }
    pages.push({ page: n++, text: text.slice(i, end) });
    i = end;
  }
  if (!pages.length) pages.push({ page: 1, text: '' });
  return pages;
}

export async function extractText(blob) {
  return chunkText(await blob.text());
}

export async function extractHtml(blob) {
  const html = await blob.text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  doc.querySelectorAll('script, style, noscript').forEach((el) => el.remove());
  const text = (doc.body ? doc.body.innerText || doc.body.textContent : doc.documentElement.textContent) || '';
  return chunkText(text.replace(/\n{3,}/g, '\n\n'));
}
