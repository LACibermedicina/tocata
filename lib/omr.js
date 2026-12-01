// Tocata — leitura de partitura no servidor: Claude (PDF/imagem → notação Tocata, uma ou várias músicas) e,
// opcionalmente, um serviço OMR externo (ex.: Audiveris) em OMR_URL que devolve MusicXML.
'use strict';

// fonte única do prompt: lib/omr-prompt.mjs (também importado pelo navegador)
let promptP = null;
const prompt = () => (promptP ||= import('./omr-prompt.mjs').then(m => m.OMR_PROMPT));

function motoresOMR() {
  const m = [];
  if (process.env.OMR_URL) m.push('audiveris');
  if (process.env.ANTHROPIC_API_KEY) m.push('claude');
  return m;
}

const limpar = t => String(t || '').replace(/^```[a-z]*\n?/i, '').replace(/```\s*$/i, '').trim();

async function chamar(messages) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), +(process.env.OMR_TIMEOUT_MS || 300e3));
  try {
    const r = await fetch((process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com') + '/v1/messages', {
      method: 'POST', signal: ctrl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5', max_tokens: +(process.env.OMR_MAX_TOKENS || 32000), messages })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j?.error?.message || `API respondeu ${r.status}`);
    return { texto: (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n'), parou: j.stop_reason };
  } finally { clearTimeout(t); }
}

// Coletâneas longas podem passar do limite de uma resposta: pede a continuação a partir da última linha completa
async function viaClaude(buf, mime) {
  const bloco = mime === 'application/pdf'
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: buf.toString('base64') } }
    : { type: 'image', source: { type: 'base64', media_type: mime, data: buf.toString('base64') } };
  const pedido = { role: 'user', content: [bloco, { type: 'text', text: await prompt() }] };
  let acumulado = '', truncado = false;
  for (let rodada = 0; rodada < 4; rodada++) {
    const messages = [pedido];
    if (rodada > 0) {
      messages.push({ role: 'assistant', content: acumulado });
      messages.push({ role: 'user', content: 'A resposta foi cortada por tamanho. Continue a transcrição a partir da linha seguinte à última linha acima, sem repetir nada e sem comentários. Se a música em andamento continua, não repita o @title dela.' });
    }
    const r = await chamar(messages);
    const pedaco = limpar(r.texto);
    if (r.parou !== 'max_tokens') { acumulado = (acumulado ? acumulado + '\n' : '') + pedaco; truncado = false; break; }
    // descarta a última linha (pode estar pela metade) e pede o resto
    const linhas = pedaco.split('\n');
    if (linhas.length > 1) linhas.pop();
    acumulado = (acumulado ? acumulado + '\n' : '') + linhas.join('\n').trimEnd();
    truncado = true;
  }
  if (!acumulado.trim()) throw new Error('resposta vazia');
  return { texto: acumulado, formato: 'tocata', motor: 'claude', truncado };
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

module.exports = { lerPartitura, motoresOMR };
