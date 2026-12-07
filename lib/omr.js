// Tocata — leitura de partitura no servidor (PDF/imagem → notação Tocata, uma ou várias músicas).
// Motores, tentados em ordem até um responder:
//   audiveris (OMR_URL, devolve MusicXML) e depois os provedores de IA na ordem de AI_ORDER:
//   anthropic (Claude) · gemini · openai · openai_alt (qualquer API compatível com OpenAI) · pollinations · pollinations_free.
// Só entram os provedores configurados (com chave; pollinations_free com AI_POLLINATIONS_ANON=true).
'use strict';

// fonte única do prompt: lib/omr-prompt.mjs (também importado pelo navegador)
let promptP = null;
const prompt = () => (promptP ||= import('./omr-prompt.mjs').then(m => m.OMR_PROMPT));
const E = k => (process.env[k] || '').trim();
const lista = s => String(s || '').split(',').map(x => x.trim()).filter(Boolean);
const maxTokens = (teto) => Math.min(+(E('OMR_MAX_TOKENS') || 32000), teto);
const CONTINUAR = 'A resposta foi cortada por tamanho. Continue a transcrição a partir da linha seguinte à última linha acima, sem repetir nada e sem comentários. Se a música em andamento continua, não repita o @title dela.';

// ---------- provedores: cada um recebe a conversa neutra e devolve { texto, cortado } ----------
// conversa: [{ papel: 'user'|'assistant', arquivo?: { buf, mime }, texto }]
async function postJSON(url, headers, corpo) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), +(E('OMR_TIMEOUT_MS') || 300e3));
  try {
    const r = await fetch(url, { method: 'POST', signal: ctrl.signal, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(corpo) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j?.error?.message || j?.message || (typeof j?.error === 'string' ? j.error : '') || `respondeu ${r.status}`), { status: r.status });
    return j;
  } catch (e) {
    if (e.name === 'AbortError') throw new Error('tempo esgotado');
    throw e;
  } finally { clearTimeout(t); }
}

async function chamarClaude(conversa) {
  const messages = conversa.map(m => ({
    role: m.papel,
    content: m.arquivo ? [
      m.arquivo.mime === 'application/pdf'
        ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: m.arquivo.buf.toString('base64') } }
        : { type: 'image', source: { type: 'base64', media_type: m.arquivo.mime, data: m.arquivo.buf.toString('base64') } },
      { type: 'text', text: m.texto }] : m.texto
  }));
  const j = await postJSON((E('ANTHROPIC_BASE_URL') || 'https://api.anthropic.com') + '/v1/messages',
    { 'x-api-key': E('ANTHROPIC_API_KEY'), 'anthropic-version': '2023-06-01' },
    { model: E('ANTHROPIC_MODEL') || 'claude-sonnet-5-5', max_tokens: maxTokens(64000), messages });
  return { texto: (j.content || []).filter(c => c.type === 'text').map(c => c.text).join('\n'), cortado: j.stop_reason === 'max_tokens' };
}

// Gemini: tenta GEMINI_MODEL e depois GEMINI_FALLBACK_MODELS (modelo indisponível, cota ou sobrecarga); chave inválida para na hora
async function chamarGemini(conversa) {
  const base = (E('GEMINI_BASE_URL') || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
  const contents = conversa.map(m => ({
    role: m.papel === 'assistant' ? 'model' : 'user',
    parts: [...(m.arquivo ? [{ inline_data: { mime_type: m.arquivo.mime, data: m.arquivo.buf.toString('base64') } }] : []), { text: m.texto }]
  }));
  let ultimo;
  for (const modelo of [E('GEMINI_MODEL') || 'gemini-flash-latest', ...lista(E('GEMINI_FALLBACK_MODELS'))]) {
    try {
      const j = await postJSON(`${base}/models/${encodeURIComponent(modelo)}:generateContent`, { 'x-goog-api-key': E('GEMINI_API_KEY') },
        { contents, generationConfig: { temperature: 0, maxOutputTokens: maxTokens(65536) } });
      const c = j.candidates?.[0];
      if (!c) throw new Error(j.promptFeedback?.blockReason ? `bloqueado (${j.promptFeedback.blockReason})` : 'sem resposta');
      return { texto: (c.content?.parts || []).filter(p => p.text && !p.thought).map(p => p.text).join(''), cortado: c.finishReason === 'MAX_TOKENS', modelo };
    } catch (e) {
      ultimo = e;
      if (e.status === 401 || e.status === 403) break;
    }
  }
  throw ultimo;
}

// OpenAI e compatíveis (openai_alt, Pollinations): chat/completions com imagem em data URL ou PDF como "file"
function chamarCompat({ base, chave, modelo, teto }) {
  return async conversa => {
    const messages = conversa.map(m => {
      if (!m.arquivo) return { role: m.papel, content: m.texto };
      const url = `data:${m.arquivo.mime};base64,${m.arquivo.buf.toString('base64')}`;
      const anexo = m.arquivo.mime === 'application/pdf' ? { type: 'file', file: { filename: 'partitura.pdf', file_data: url } } : { type: 'image_url', image_url: { url } };
      return { role: m.papel, content: [anexo, { type: 'text', text: m.texto }] };
    });
    const j = await postJSON(base.replace(/\/+$/, '') + '/chat/completions', chave ? { authorization: `Bearer ${chave}` } : {},
      { model: modelo, messages, max_tokens: maxTokens(teto), temperature: 0 });
    const c = j.choices?.[0];
    if (!c) throw new Error('sem resposta');
    const t = c.message?.content;
    return { texto: Array.isArray(t) ? t.map(p => p.text || '').join('') : String(t || ''), cortado: c.finish_reason === 'length' };
  };
}

const PROVEDORES = {
  claude: { pronto: () => !!E('ANTHROPIC_API_KEY'), chamar: chamarClaude },
  gemini: { pronto: () => !!E('GEMINI_API_KEY'), chamar: chamarGemini },
  openai: {
    pronto: () => !!E('OPENAI_API_KEY'),
    chamar: c => chamarCompat({ base: E('OPENAI_BASE_URL') || 'https://api.openai.com/v1', chave: E('OPENAI_API_KEY'), modelo: E('OPENAI_MODEL') || 'gpt-4o-mini', teto: +(E('OPENAI_MAX_TOKENS') || 16000) })(c)
  },
  openai_alt: {
    pronto: () => !!E('OPENAI_ALT_API_KEY'),
    chamar: c => chamarCompat({ base: E('OPENAI_ALT_BASE_URL') || 'https://api.openai.com/v1', chave: E('OPENAI_ALT_API_KEY'), modelo: E('OPENAI_ALT_MODEL') || E('OPENAI_MODEL') || 'gpt-4o-mini', teto: +(E('OPENAI_ALT_MAX_TOKENS') || 16000) })(c)
  },
  pollinations: {
    pronto: () => !!E('POLLINATIONS_API_KEY'),
    chamar: c => chamarCompat({ base: E('POLLINATIONS_BASE_URL') || 'https://gen.pollinations.ai/v1', chave: E('POLLINATIONS_API_KEY'), modelo: E('POLLINATIONS_MODEL') || 'openai', teto: +(E('POLLINATIONS_MAX_TOKENS') || 16000) })(c)
  },
  // camada gratuita, sem chave (limitada por IP): último recurso
  pollinations_free: {
    pronto: () => E('AI_POLLINATIONS_ANON') === 'true',
    chamar: c => chamarCompat({ base: E('POLLINATIONS_BASE_URL') || 'https://gen.pollinations.ai/v1', chave: '', modelo: E('POLLINATIONS_FREE_MODEL') || E('POLLINATIONS_MODEL') || 'openai', teto: +(E('POLLINATIONS_MAX_TOKENS') || 8000) })(c)
  }
};
const APELIDOS = { anthropic: 'claude', google: 'gemini', pollinations_anon: 'pollinations_free' };
const ORDEM_PADRAO = 'anthropic,gemini,openai,openai_alt,pollinations,pollinations_free';

/** Motores disponíveis, na ordem em que serão tentados. */
function motoresOMR() {
  const m = [];
  if (E('OMR_URL')) m.push('audiveris');
  for (const n of lista(E('AI_ORDER') || ORDEM_PADRAO).map(x => APELIDOS[x.toLowerCase()] || x.toLowerCase())) {
    if (PROVEDORES[n]?.pronto() && !m.includes(n)) m.push(n);
  }
  return m;
}

const limpar = t => String(t || '').replace(/^```[a-z]*\n?/i, '').replace(/```\s*$/i, '').trim();

// Coletâneas longas podem passar do limite de uma resposta: pede a continuação a partir da última linha completa
async function viaIA(motor, buf, mime) {
  const chamar = PROVEDORES[motor].chamar;
  const pedido = { papel: 'user', arquivo: { buf, mime }, texto: await prompt() };
  let acumulado = '', truncado = false, modelo;
  for (let rodada = 0; rodada < 4; rodada++) {
    const conversa = rodada === 0 ? [pedido] : [pedido, { papel: 'assistant', texto: acumulado }, { papel: 'user', texto: CONTINUAR }];
    const r = await chamar(conversa);
    modelo ||= r.modelo;
    const pedaco = limpar(r.texto);
    if (!r.cortado) { acumulado = (acumulado ? acumulado + '\n' : '') + pedaco; truncado = false; break; }
    // descarta a última linha (pode estar pela metade) e pede o resto
    const linhas = pedaco.split('\n');
    if (linhas.length > 1) linhas.pop();
    acumulado = (acumulado ? acumulado + '\n' : '') + linhas.join('\n').trimEnd();
    truncado = true;
  }
  if (!acumulado.trim()) throw new Error('resposta vazia');
  return { texto: acumulado, formato: 'tocata', motor: modelo ? `${motor}:${modelo}` : motor, truncado };
}

async function viaServico(buf, mime) {
  const r = await fetch(E('OMR_URL'), { method: 'POST', headers: { 'content-type': mime }, body: buf, signal: AbortSignal.timeout(240e3) });
  if (!r.ok) throw new Error(`respondeu ${r.status}`);
  const xml = await r.text();
  if (!xml.includes('score-partwise')) throw new Error('não devolveu MusicXML');
  return { texto: xml, formato: 'musicxml', motor: 'audiveris' };
}

/**
 * Tenta cada motor na ordem. "validar(r)" (opcional) confere se a resposta é mesmo uma partitura:
 * uma resposta sem notas (texto comum, só a letra, recusa) conta como falha e o próximo motor é tentado.
 */
async function lerPartitura(buf, mime, { validar } = {}) {
  const motores = motoresOMR();
  if (!motores.length) throw new Error('nenhum motor de leitura configurado');
  const falhas = [];
  for (const m of motores) {
    try {
      const r = m === 'audiveris' ? await viaServico(buf, mime) : await viaIA(m, buf, mime);
      if (validar && !(await validar(r))) {
        console.error('[omr]', r.motor, 'resposta sem notas:', JSON.stringify(String(r.texto).slice(0, 300)));
        throw new Error('respondeu, mas sem notas reconhecíveis');
      }
      return r;
    } catch (e) { falhas.push(`${m}: ${String(e.message).slice(0, 160)}`); console.error('[omr]', m, e.message); }
  }
  throw new Error(falhas.length === 1 ? `nenhuma nota encontrada (${falhas[0]})` : `nenhum motor conseguiu transcrever (${falhas.join(' | ')})`);
}

module.exports = { lerPartitura, motoresOMR, PROVEDORES };
