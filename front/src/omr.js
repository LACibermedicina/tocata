// Tocata — leitura de partitura (OMR) de PDF/imagem: renderiza páginas e pede a transcrição à IA
import * as pdfjsLib from 'pdfjs-dist/build/pdf.min.mjs';
import * as pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs';

globalThis.pdfjsWorker = pdfWorker; // worker na thread principal: funciona dentro de iframes com CSP restrita

export { OMR_PROMPT } from '../../lib/omr-prompt.mjs';
import { OMR_PROMPT, pageNote } from '../../lib/omr-prompt.mjs';
import { mergePageChunks } from './music.js';

export async function pdfToImages(file, { maxPages = 40, width = 1400, onPage, first = 1, last = Infinity } = {}) {
  const buf = file instanceof ArrayBuffer ? file : await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: false }).promise;
  const pages = [];
  const a = Math.max(1, first), n = Math.min(pdf.numPages, last, a + maxPages - 1);
  for (let i = a; i <= n; i++) {
    const page = await pdf.getPage(i);
    const vp0 = page.getViewport({ scale: 1 });
    const scale = width / vp0.width;
    const vp = page.getViewport({ scale });
    const cv = document.createElement('canvas');
    cv.width = Math.round(vp.width); cv.height = Math.round(vp.height);
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cv.width, cv.height);
    await page.render({ canvasContext: ctx, viewport: vp }).promise;
    const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
    pages.push({ blob, url: URL.createObjectURL(blob), w: cv.width, h: cv.height, page: i });
    onPage && onPage(i - a + 1, n - a + 1);
  }
  return { pages, total: pdf.numPages };
}
export async function imageFileToPage(file) {
  const url = URL.createObjectURL(file);
  return { pages: [{ blob: file, url, page: 1 }], total: 1 };
}

// Provedores: (1) capacidade "sample" do artefato claude.ai, (2) API do servidor Tocata
export async function detectOMR() {
  try {
    if (window.claude && typeof window.claude.use === 'function') {
      const sample = await Promise.race([window.claude.use('sample'), new Promise(r => setTimeout(() => r(null), 4000))]);
      if (sample) {
        let images = false;
        try { images = !!(await sample.limits())?.images; } catch (e) { images = false; }
        if (images) return { kind: 'artifact', sample };
      }
    }
  } catch (e) { /* segue */ }
  try {
    const base = window.TOCATA_BASE || './';
    const r = await fetch(base + 'api/omr/status', { credentials: 'same-origin' });
    if (r.ok) { const j = await r.json(); if (j.ok) return { kind: 'server', base, engines: j.engines }; }
  } catch (e) { /* segue */ }
  return null;
}

const clean = t => String(t || '').replace(/^```[a-z]*\n?/i, '').replace(/```\s*$/i, '').trim();

// Leitura página a página pela capacidade "sample" (protótipo no claude.ai). Devolve as músicas encontradas:
// [{ title, pages, text }] — uma por título impresso, juntando as que continuam na página seguinte.
export async function transcribePages(provider, pages, { onProgress, fallbackTitle = 'Partitura' } = {}) {
  if (!provider || provider.kind !== 'artifact') throw new Error('Leitura por IA indisponível nesta visualização.');
  const chunks = [];
  for (let i = 0; i < pages.length; i++) {
    onProgress && onProgress(i / pages.length, i + 1, pages.length);
    const sofar = chunks.length ? mergePageChunks(chunks, { fallbackTitle }) : [];
    const last = sofar.at(-1);
    const info = last ? { title: last.title, parts: [...last.text.matchAll(/^@part (.+)$/gm)].map(m => m[1]) } : null;
    const res = await provider.sample(OMR_PROMPT + pageNote(i + 1, pages.length, info), { images: [pages[i].blob], modelTier: 'complex', cache: false });
    chunks.push(clean(res.text));
  }
  onProgress && onProgress(1, pages.length, pages.length);
  return mergePageChunks(chunks, { fallbackTitle });
}
