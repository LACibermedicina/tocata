// Tocata — leitura de partitura (OMR) de PDF/imagem: renderiza páginas e pede a transcrição à IA
import * as pdfjsLib from 'pdfjs-dist/build/pdf.min.mjs';
import * as pdfWorker from 'pdfjs-dist/build/pdf.worker.min.mjs';

globalThis.pdfjsWorker = pdfWorker; // worker na thread principal: funciona dentro de iframes com CSP restrita

export { OMR_PROMPT } from '../../lib/omr-prompt.mjs';
import { OMR_PROMPT } from '../../lib/omr-prompt.mjs';

export async function pdfToImages(file, { maxPages = 6, width = 1500, onPage } = {}) {
  const buf = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false, disableFontFace: false }).promise;
  const pages = [];
  const n = Math.min(pdf.numPages, maxPages);
  for (let i = 1; i <= n; i++) {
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
    pages.push({ blob, url: URL.createObjectURL(blob), w: cv.width, h: cv.height });
    onPage && onPage(i, n);
  }
  return { pages, total: pdf.numPages };
}
export async function imageFileToPage(file) {
  const url = URL.createObjectURL(file);
  return { pages: [{ blob: file, url }], total: 1 };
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

export async function transcribePages(provider, pages, { onProgress, file } = {}) {
  if (!provider) throw new Error('Leitura por IA indisponível nesta visualização.');
  if (provider.kind === 'server' && file) {
    onProgress && onProgress(0.1, 'Enviando para o servidor');
    const r = await fetch(provider.base + 'api/omr', { method: 'POST', body: file, credentials: 'same-origin', headers: { 'Content-Type': file.type || 'application/pdf', 'X-Arquivo': encodeURIComponent(file.name || 'partitura.pdf'), 'X-Tocata': '1' } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.erro || 'Falha na leitura no servidor');
    return { text: j.texto, format: j.formato || 'tocata' };
  }
  const chunks = [];
  for (let i = 0; i < pages.length; i++) {
    onProgress && onProgress(i / pages.length, `Lendo página ${i + 1} de ${pages.length}`);
    const ctxNote = i === 0 ? '' : `\n\nEsta é a página ${i + 1}. Continue a transcrição: NÃO repita @title/@tempo/@time/@key; use os mesmos nomes de @part da página anterior (${[...new Set(chunks.join('\n').match(/^@part .+$/gm) || [])].join(', ')}).`;
    const res = await provider.sample(OMR_PROMPT + ctxNote, { images: [pages[i].blob], modelTier: 'complex', cache: false });
    chunks.push(clean(res.text));
  }
  return { text: mergeChunks(chunks), format: 'tocata' };
}

// Junta páginas: compassos de cada @part em ordem
export function mergeChunks(chunks) {
  const header = [], parts = new Map();
  chunks.forEach((txt, pi) => {
    let cur = null;
    txt.split('\n').forEach(line => {
      const l = line.trim();
      if (!l) return;
      if (l.startsWith('@part')) { cur = l.slice(5).trim() || 'Melodia'; if (!parts.has(cur)) parts.set(cur, []); return; }
      if (l.startsWith('@')) { if (pi === 0) header.push(l); return; }
      if (!cur) { cur = [...parts.keys()][0] || 'Melodia'; if (!parts.has(cur)) parts.set(cur, []); }
      parts.get(cur).push(l);
    });
  });
  const out = header.slice();
  for (const [name, lines] of parts) { out.push('@part ' + name); out.push(...lines); }
  return out.join('\n');
}
