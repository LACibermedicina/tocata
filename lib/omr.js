// Tocata — leitura de partitura no servidor: Claude (PDF/imagem → notação Tocata) e, opcionalmente,
// um serviço OMR externo (ex.: Audiveris) em OMR_URL que devolve MusicXML.
'use strict';
const fs = require('node:fs');
const path = require('node:path');

// fonte única do prompt: lib/omr-prompt.mjs (também importado pelo navegador)
const PROMPT = (() => {
  const src = fs.readFileSync(path.join(__dirname, 'omr-prompt.mjs'), 'utf8');
  const m = /`([\s\S]*)`/.exec(src);
  return m ? m[1] : '';
})();

function motoresOMR() {
  const m = [];
  if (process.env.OMR_URL) m.push('audiveris');
  if (process.env.ANTHROPIC_API_KEY) m.push('claude');
  return m;
}

async function viaClaude(buf, mime) {
  const key = process.env.ANTHROPIC_API_KEY;
  const model = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
  const bloco = mime === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buf.toString('base64') } }
    : { type: 'image', source: { type: 'base64', media_type: mime, data: buf.toString('base64') } };
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 180e3);
  try {
    const r = await fetch((process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com') + '/v1/messages', {
      method: 'POST', signal: ctrl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: 16000, messages: [{ role: 'user', content: [bloco, { type: 'text', text: PROMPT + '\n\nSe houver várias páginas, transcreva todas em sequência, mantendo os mesmos nomes de @part.' }] }] })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error?.message || `API respondeu ${r.status}`);
    const texto = (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n')
      .replace(/^```[a-z]*\n?/i, '').replace(/```\s*$/i, '').trim();
    if (!texto) throw new Error('resposta vazia');
    return { texto, formato: 'tocata', motor: 'claude' };
  } finally { clearTimeout(t); }
}

async function viaServico(buf, mime) {
  const r = await fetch(process.env.OMR_URL, { method: 'POST', headers: { 'content-type': mime }, body: buf, signal: AbortSignal.timeout(240e3) });
  if (!r.ok) throw new Error(`serviço OMR respondeu ${r.status}`);
  const xml = await r.text();
  if (!xml.includes('score-partwise')) throw new Error('serviço OMR não devolveu MusicXML');
  return { texto: xml, formato: 'musicxml', motor: 'audiveris' };
}

async function lerPartitura(buf, mime) {
  const motores = motoresOMR();
  let ultimo = null;
  for (const m of motores) {
    try { return m === 'audiveris' ? await viaServico(buf, mime) : await viaClaude(buf, mime); } catch (e) { ultimo = e; }
  }
  throw ultimo || new Error('nenhum motor de leitura configurado');
}

module.exports = { lerPartitura, motoresOMR, PROMPT };
