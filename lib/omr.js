// Tocata — leitura de partitura no servidor (PDF/imagem → notação Tocata, uma ou várias músicas).
// Motores, tentados em ordem até um responder:
//   audiveris (OMR_URL, devolve MusicXML) e depois os provedores de IA na ordem de AI_ORDER:
//   anthropic (Claude) · gemini · openai · openai_alt (qualquer API compatível com OpenAI) · pollinations · pollinations_free.
// Só entram os provedores configurados (com chave; pollinations_free com AI_POLLINATIONS_ANON=true).
'use strict';

// fonte única do prompt: lib/omr-prompt.mjs (também importado pelo navegador)
let modP = null;
const modPrompt = () => (modP ||= import('./omr-prompt.mjs'));
const prompt = async () => (await modPrompt()).OMR_PROMPT;
const { execFile } = require('node:child_process');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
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
    if (!r.ok) {
      // limite de uso (429/503): quanto esperar vem em RetryInfo (Gemini) ou no cabeçalho Retry-After; cota diária = "PerDay"
      const msg = j?.error?.message || j?.message || (typeof j?.error === 'string' ? j.error : '') || `respondeu ${r.status}`;
      const det = JSON.stringify(j?.error?.details || '') + ' ' + msg;
      const rd = /"retryDelay":"(\d+(?:\.\d+)?)s"/.exec(det)?.[1] ?? r.headers.get('retry-after');
      throw Object.assign(new Error(msg), { status: r.status, codigo: j?.error?.code || j?.error?.status || j?.error?.type || null, espera: rd && isFinite(+rd) ? Math.ceil(+rd * 1000) : null, porDia: /per ?day|daily|diári/i.test(det) });
    }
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
// Várias chaves do Gemini (cada projeto do Google tem a sua cota): GEMINI_API_KEY, GEMINI_API_KEYS (separadas por
// vírgula) e GEMINI_API_KEY_2 … GEMINI_API_KEY_9. Uma chave no limite de uso (ou recusada) descansa até a hora
// indicada e a próxima é usada; só quando todas estão no limite o provedor conta como limitado.
const chavesGemini = () => [...new Set([E('GEMINI_API_KEY'), ...lista(E('GEMINI_API_KEYS')), ...[2, 3, 4, 5, 6, 7, 8, 9].map(i => E('GEMINI_API_KEY_' + i))].map(x => String(x || '').trim()).filter(Boolean))];
const descansoGemini = new Map(), motivoGemini = new Map(); // chave → até quando (ms) não usar, e por quê
async function chamarGemini(conversa) {
  const base = (E('GEMINI_BASE_URL') || 'https://generativelanguage.googleapis.com/v1beta').replace(/\/+$/, '');
  const contents = conversa.map(m => ({
    role: m.papel === 'assistant' ? 'model' : 'user',
    parts: [...(m.arquivo ? [{ inline_data: { mime_type: m.arquivo.mime, data: m.arquivo.buf.toString('base64') } }] : []), { text: m.texto }]
  }));
  const todas = chavesGemini();
  let chaves = todas.filter(k => !(descansoGemini.get(k) > Date.now()));
  if (!chaves.length) chaves = [...todas].sort((x, y) => (descansoGemini.get(x) || 0) - (descansoGemini.get(y) || 0)).slice(0, 1); // todas descansando: tenta a que libera primeiro
  let ultimo;
  for (const [n, chave] of chaves.entries()) {
    let limitada = false;
    for (const modelo of [E('GEMINI_MODEL') || 'gemini-flash-latest', ...lista(E('GEMINI_FALLBACK_MODELS'))]) {
      try {
        const j = await postJSON(`${base}/models/${encodeURIComponent(modelo)}:generateContent`, { 'x-goog-api-key': chave },
          { contents, generationConfig: { temperature: 0, maxOutputTokens: maxTokens(65536) } });
        const c = j.candidates?.[0];
        if (!c) throw new Error(j.promptFeedback?.blockReason ? `bloqueado (${j.promptFeedback.blockReason})` : 'sem resposta');
        if (n > 0) console.error(`[omr] gemini: usando a chave reserva ${todas.indexOf(chave) + 1} de ${todas.length}`);
        return { texto: (c.content?.parts || []).filter(p => p.text && !p.thought).map(p => p.text).join(''), cortado: c.finishReason === 'MAX_TOKENS', modelo };
      } catch (e) {
        ultimo = e;
        if (e.status === 401 || e.status === 403) { descansoGemini.set(chave, Date.now() + 6 * 3600e3); motivoGemini.set(chave, 'recusada'); break; } // chave recusada: as outras seguem
        if (e.status === 429) limitada = true;
      }
    }
    if (limitada) { descansoGemini.set(chave, Date.now() + (ultimo?.porDia ? +(E('OMR_ESPERA_DIA_MS') || 3600e3) : Math.max(ultimo?.espera || 0, +(E('OMR_ESPERA_MIN_MS') || 20e3)))); motivoGemini.set(chave, 'limite'); }
    if (chaves.length > n + 1) console.error(`[omr] gemini: chave ${todas.indexOf(chave) + 1} de ${todas.length} no limite ou recusada; tentando a próxima`);
  }
  // todas no limite: a espera é até a primeira chave liberar
  if (ultimo && todas.length > 1 && todas.every(k => descansoGemini.get(k) > Date.now())) {
    const noLimite = todas.filter(k => motivoGemini.get(k) === 'limite');
    // alguma chave só está sem cota: é limite de uso (a leitura espera ou pausa); todas recusadas: erro de chave
    if (noLimite.length) throw Object.assign(new Error(`todas as ${todas.length} chaves do Gemini sem cota ou recusadas; ${noLimite.length} sem cota no momento`), { causa: ultimo.message, status: 429, espera: Math.max(1000, Math.min(...noLimite.map(k => descansoGemini.get(k))) - Date.now()), porDia: false });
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
  gemini: { pronto: () => chavesGemini().length > 0, chamar: chamarGemini },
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
async function viaIA(motor, buf, mime, extra = '') {
  const chamar = PROVEDORES[motor].chamar;
  const pedido = { papel: 'user', arquivo: { buf, mime }, texto: (await prompt()) + extra };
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
// falha que não melhora repetindo (sem crédito, chave inválida, modelo inexistente): o motor é pulado no resto da importação
const FATAL = /credit|balance|top.?up|insufficient.?quota|no longer available|api key|unauthori[sz]ed|permission/i;
// limite de uso passageiro (por minuto ou por dia): não é falta de crédito; espera-se e tenta de novo
const LIMITE = /quota|rate.?limit|resource.?exhausted|too many requests|overloaded|exceeded|try again later|unavailable/i;
const limitado = e => !e.fatal && e.codigo !== 'insufficient_quota' && ([429, 503, 529].includes(e.status) || (!e.status && LIMITE.test(e.message || '')) || (e.status === 429));
const ESPERA_MIN = () => +(E('OMR_ESPERA_MIN_MS') || 20e3), ESPERA_DIA = () => +(E('OMR_ESPERA_DIA_MS') || 3600e3);
async function lerPartitura(buf, mime, { validar, extra = '', pular, limites } = {}) {
  const todos = motoresOMR().filter(m => !pular?.has(m) && !(extra && m === 'audiveris'));
  if (!todos.length) throw new Error(pular?.size ? `nenhum motor disponível (sem crédito ou chave: ${[...pular].join(', ')})` : 'nenhum motor de leitura configurado');
  // motores no limite de uso ficam de fora até a hora marcada; se todos estiverem, a leitura pausa
  const agora = Date.now(), motores = todos.filter(m => !(limites?.get(m) > agora));
  const pausa = () => Object.assign(new Error(`limite de uso da IA atingido (${todos.join(', ')})`), { pausa: Math.max(1000, Math.min(...todos.map(m => limites.get(m) || agora)) - Date.now()) });
  if (!motores.length) throw pausa();
  const falhas = [];
  let soLimite = true;
  for (const m of motores) {
    try {
      const r = m === 'audiveris' ? await viaServico(buf, mime) : await viaIA(m, buf, mime, extra);
      if (validar && !(await validar(r))) {
        console.error('[omr]', r.motor, 'resposta sem notas:', JSON.stringify(String(r.texto).slice(0, 300)));
        throw Object.assign(new Error('respondeu, mas sem notas reconhecíveis'), { fatal: FATAL.test(r.texto) });
      }
      return r;
    } catch (e) {
      falhas.push(`${m}: ${String(e.message).slice(0, 160)}`); console.error('[omr]', m, e.message);
      if (limites && limitado(e) && !FATAL.test(e.message)) { limites.set(m, Date.now() + (e.porDia ? ESPERA_DIA() : Math.max(e.espera || 0, ESPERA_MIN()) + 1000)); continue; }
      soLimite = false;
      if (pular && (e.fatal || [401, 402, 403].includes(e.status) || FATAL.test(e.message))) pular.add(m);
    }
  }
  if (limites && soLimite && todos.every(m => pular?.has(m) || limites.get(m) > Date.now())) throw pausa();
  throw new Error(falhas.length === 1 ? `nenhuma nota encontrada (${falhas[0]})` : `nenhum motor conseguiu transcrever (${falhas.join(' | ')})`);
}

// ---------- PDFs longos: leitura em lotes de páginas (qpdf), com a música em andamento passada adiante ----------
const qpdf = (args) => new Promise((ok, falha) => execFile(E('QPDF_BIN') || 'qpdf', args, { maxBuffer: 1 << 20 }, (e, out) => {
  // código 3 = avisos (PDF reparado), o resultado vale
  if (e && e.code !== 3) falha(e); else ok(String(out || '').trim());
}));
const vazio = t => /^\s*(@p[aá]gina\s+\d+\s*|@vazio\s*)*$/i.test(String(t || '').replace(/```[a-z]*/gi, '')) && /@vazio/i.test(String(t || ''));
function ultimaMusica(texto) {
  const ls = String(texto).split('\n');
  let title = null, parts = [];
  for (const l of ls) {
    const m = l.match(/^\s*@title\s+(.+)/i); if (m) { title = m[1].trim(); parts = []; continue; }
    const p = l.match(/^\s*@part\s+(.+)/i); if (p && !parts.includes(p[1].trim())) parts.push(p[1].trim());
  }
  return title ? { title, parts } : null;
}
const rangeTxt = (a, b) => a === b ? String(a) : `${a}–${b}`;
// limite por minuto: espera ali mesmo e tenta de novo; limite longo (cota do dia): a importação pausa e continua depois
const dormir = ms => new Promise(ok => setTimeout(ok, ms));
async function comEspera(fn, ev) {
  for (let k = 0; ; k++) {
    try { return await fn(); } catch (e) {
      if (e.pausa && e.pausa <= +(E('OMR_ESPERA_MAX_MS') || 150e3) && k < 8) {
        console.error('[omr] limite de uso: esperando', Math.round(e.pausa / 1000), 's');
        ev?.('aviso', 'limite', `Limite de uso da leitura atingido: esperando ${Math.max(1, Math.round(e.pausa / 1000))} s para continuar.`, { tecnico: e.message });
        await dormir(e.pausa); continue;
      }
      throw e;
    }
  }
}
// divide a resposta de um lote pelos marcadores "@pagina N"; devolve null se a IA não usou marcadores
function porPagina(texto) {
  const partes = String(texto).split(/^[ \t]*@p[aá]gina[ \t]+(\d+)[ \t]*$/im);
  if (partes.length < 3) return null;
  const out = new Map();
  for (let i = 1; i < partes.length; i += 2) out.set(+partes[i], ((out.get(+partes[i]) || '') + '\n' + partes[i + 1]).trim());
  return out;
}
// prepara o texto de uma página: página vazia some; continuação sem título ganha @pages; título sem @pages ganha a página
function textoDaPagina(n, t, temAnterior) {
  if (!t || vazio(t)) return '';
  const linhas = t.split('\n').filter(l => !/^\s*@vazio\s*$/i.test(l));
  const out = [];
  let i = 0;
  // continuação no alto da página (sem @title antes das notas): a página conta para a música em andamento
  const iTitulo = linhas.findIndex(l => /^\s*@title\b/i.test(l));
  const antes = iTitulo < 0 ? linhas : linhas.slice(0, iTitulo);
  if (temAnterior && antes.some(l => /^\s*[^@\s]/.test(l)) && !antes.some(l => /^\s*@pages\b/i.test(l))) out.push(`@pages ${n}`);
  for (; i < linhas.length; i++) {
    out.push(linhas[i]);
    if (/^\s*@title\b/i.test(linhas[i])) {
      // cabeçalho da música: se não trouxer @pages, a música começa nesta página
      let k = i + 1, tem = false;
      for (; k < linhas.length && /^\s*@(?!part\b|title\b)/i.test(linhas[k]); k++) if (/^\s*@pages\b/i.test(linhas[k])) tem = true;
      if (!tem) out.push(`@pages ${n}`);
    }
  }
  return out.join('\n').trim();
}

// ---------- estrutura pela camada de texto do PDF (pdftotext): título de cada página, papel (canto/piano) e andamento ----------
const pdftotext = arq => new Promise((ok, falha) => execFile(E('PDFTOTEXT_BIN') || 'pdftotext', ['-layout', '-enc', 'UTF-8', arq, '-'], { maxBuffer: 64 << 20 }, (e, out) => e ? falha(e) : ok(String(out))));
// glifos de fontes musicais (Finale/Maestro, SMuFL) que o pdftotext devolve como texto: cabeças de nota, pausas, área de uso privado
const GLIFO = /[œŒ\uE000-\uF8FF𝄞𝄢𝅗𝅥𝅘𝅥]/g;
const ANDAMENTO = /^\s*([qhe]|♩|𝅗𝅥|𝅘𝅥|♪)(\.?)\s*=\s*(\d{2,3})(?:\s*\|\s*(\d+)\s*[xX×])?/;
// ---------- leiaute do PDF (pdftohtml -xml): fonte, tamanho e negrito de cada texto ----------
// O título da música é o texto maior (de preferência em negrito) no alto da página; a letra do canto são as linhas
// de texto comum entre as pautas (a 1ª linha de cada sistema é a 1ª estrofe).
const pdftohtml = arq => new Promise((ok, falha) => execFile(E('PDFTOHTML_BIN') || 'pdftohtml', ['-xml', '-i', '-q', '-stdout', '-enc', 'UTF-8', arq], { maxBuffer: 128 << 20 }, (e, out) => e ? falha(e) : ok(String(out))));
const FONTE_MUSICAL = /opus|maestro|petrucci|sonata|bravura|finale|engraver|jazz|music|musik|leland|emmentaler|lily|feta|november|toccata|ekmelos|broadway|golden ?age|symbol|dingbat/i;
const desent = t => t.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');
function leiauteDoXml(xml) {
  const fontes = new Map(), paginas = new Map();
  const reFonte = /<fontspec id="(\d+)" size="([\d.]+)" family="([^"]*)"/g;
  for (const pm of xml.matchAll(/<page number="(\d+)"[^>]*?height="([\d.]+)"(?:[^>]*?width="([\d.]+)")?[^>]*>([\s\S]*?)<\/page>/g)) {
    const n = +pm[1], H = +pm[2], W = +pm[3] || H * 0.707, corpo = pm[4];
    for (const f of corpo.matchAll(reFonte)) fontes.set(f[1], { tam: +f[2], fam: f[3], negrito: /bold|black|heavy|semibold|demi/i.test(f[3]) });
    const els = [];
    for (const m of corpo.matchAll(/<text top="([\d.-]+)" left="([\d.-]+)" width="([\d.]+)" height="([\d.]+)" font="(\d+)">([\s\S]*?)<\/text>/g)) {
      const f = fontes.get(m[5]) || { tam: +m[4], fam: '' }, txt = desent(m[6]).trim();
      if (!txt) continue;
      els.push({ top: +m[1], left: +m[2], w: +m[3], h: +m[4], tam: f.tam, fonte: m[5], negrito: f.negrito || /<b>/.test(m[6]), italico: /<i>/.test(m[6]) && !/<b>/.test(m[6]), musical: FONTE_MUSICAL.test(f.fam) || /^[œŒ&?{}-]+$/.test(txt), txt });
    }
    const textos = els.filter(e => !e.musical && !/^[-_–]$/.test(e.txt) && !/=\s*\d{2,3}/.test(e.txt));
    // tamanho mais comum do texto (letra/corpo) e o título: maior fonte do alto da página, bem acima do corpo
    const cont = new Map(); for (const e of textos) cont.set(e.tam, (cont.get(e.tam) || 0) + e.txt.length);
    const corpoTam = [...cont].sort((a, b) => b[1] - a[1])[0]?.[0] || 0;
    const alto = textos.filter(e => e.top < H * 0.28 && !e.italico && (e.tam >= corpoTam * 1.15 || e.negrito && e.tam >= corpoTam));
    let titulo = null;
    if (alto.length) {
      const top = alto.sort((a, b) => (b.tam + (b.negrito ? 3 : 0)) - (a.tam + (a.negrito ? 3 : 0)) || a.top - b.top)[0];
      const linha = alto.filter(e => e.fonte === top.fonte && Math.abs(e.top - top.top) <= Math.max(4, top.h * 0.6)).sort((a, b) => a.left - b.left);
      // pedaços colados (kerning: "1" + "15" = "115") juntam sem espaço
      titulo = linha.map((e, k) => (k && e.left - (linha[k - 1].left + linha[k - 1].w) > e.tam * 0.2 ? ' ' : '') + e.txt).join('').replace(/\s+/g, ' ').trim().slice(0, 120) || null;
    }
    // letra: linhas de texto do tamanho do corpo, fora do título; hífens e prolongamentos entre as sílabas
    const silabas = els.filter(e => !e.musical && !e.italico && (Math.abs(e.tam - corpoTam) < 1.5 || /^[-–_]$/.test(e.txt)) && e.top > (H * 0.08) && !/=\s*\d{2,3}/.test(e.txt));
    const linhas = [];
    for (const e of silabas.sort((a, b) => a.top - b.top || a.left - b.left)) {
      const l = linhas.find(x => Math.abs(x.top - e.top) <= 4);
      if (l) l.els.push(e); else linhas.push({ top: e.top, els: [e] });
    }
    const frases = linhas.map(l => {
      let out = '', hif = false;
      for (const e of l.els.sort((a, b) => a.left - b.left)) {
        if (/^[-–]$/.test(e.txt)) { hif = true; continue; }
        if (e.txt === '_') continue;
        out += (out && !hif ? ' ' : hif ? '-' : '') + e.txt; hif = false;
      }
      return { top: l.top, txt: out.replace(/\s+[-–]\s+/g, '-').replace(/\s*_+\s*/g, ' ').trim() };
    }).filter(f => (f.txt.match(/[A-Za-zÀ-ÿ]+/g) || []).length >= 3);
    // sistemas: blocos de linhas próximas; a 1ª linha de cada bloco é a 1ª estrofe
    const difs = frases.slice(1).map((f, i) => f.top - frases[i].top).sort((a, b) => a - b), passo = difs[0] || 0;
    const blocos = [];
    frases.forEach((f, i) => { if (!i || f.top - frases[i - 1].top > Math.max(passo * 1.8, 30)) blocos.push([f]); else blocos.at(-1).push(f); });
    // pautas: claves no início de cada linha (margem esquerda) e chaves "{" ligando pautas (piano, órgão, harpa)
    // Maestro/Opus/Finale: & = sol, V = sol 8ª abaixo, ? = fá, B = dó; SMuFL e Unicode: códigos próprios
    const CLAVE = { '&': 'G', 'V': 'G8', '?': 'F', 't': 'F8', 'B': 'C', '\uE050': 'G', '\uE052': 'G8', '\uE062': 'F', '\uE05C': 'C', '𝄞': 'G', '𝄢': 'F', '𝄡': 'C' };
    const margem = els.filter(e => e.musical && e.left < W * 0.2);
    const claves = margem.filter(e => CLAVE[[...e.txt][0]] && e.h > 0).map(e => ({ top: e.top, h: e.h, left: e.left, tipo: CLAVE[[...e.txt][0]] }));
    const chaves = margem.filter(e => /^[{\uE000]/.test(e.txt)).length;
    const cont2 = {}; for (const c of claves) cont2[c.tipo] = (cont2[c.tipo] || 0) + 1;
    // rótulos dos instrumentos à esquerda das pautas ("Violino", "Flauta", "Soprano", "Piano")
    // (à esquerda da clave e na altura da pauta dela; a letra fica embaixo da pauta e não conta)
    const naPauta = e => claves.some(c => e.left + e.w <= c.left + 4 && Math.abs(e.top + e.h / 2 - (c.top + c.h / 2)) <= Math.max(14, c.h * 0.6));
    const rotulos = [...new Set(textos.filter(e => naPauta(e) && !e.italico && e.txt.length <= 28 && e.txt.split(/\s+/).length <= 3 && /[A-Za-zÀ-ÿ]{3}/.test(e.txt) && e.txt !== titulo)
      .map(e => e.txt.replace(/[.:]+$/, '').trim()))].slice(0, 8);
    paginas.set(n, { titulo, negrito: alto.some(e => e.negrito), letra: blocos.map(b => b[0].txt), estrofes: blocos.length ? Math.max(...blocos.map(b => b.length)) : 0,
      claves: cont2, pautasLinha: claves.length, chaves, clave: claves[0]?.tipo || null, rotulos });
  }
  return paginas;
}

/** Analisa as páginas pelo texto: [{ n, titulo, papel: 'canto'|'piano'|'partitura'|null, tempo, musical }] e os grupos (músicas). */
function estruturaDoTexto(texto, leiaute = null) {
  const paginas = texto.split('\f').map((t, i) => {
    const ls = t.split('\n').map(l => l.trim()).filter(Boolean);
    const glifos = (t.match(GLIFO) || []).length;
    const silabas = ls.filter(l => !GLIFO.test(l) && (l.match(/[A-Za-zÀ-ÿ]{2,}/g) || []).length >= 3).length;
    GLIFO.lastIndex = 0;
    // título: 1ª linha curta no alto da página que não é andamento nem glifo
    const cand = ls.slice(0, 2).find(l => l.length <= 40 && !ANDAMENTO.test(l) && !/[œŒ&?{}]/.test(l) && /[0-9A-Za-zÀ-ÿ]/.test(l));
    const and = ls.slice(0, 6).map(l => ANDAMENTO.exec(l)).find(Boolean);
    let tempo = null;
    if (and) { const unid = { q: 1, '♩': 1, '𝅘𝅥': 1, h: 2, '𝅗𝅥': 2, e: 0.5, '♪': 0.5 }[and[1]] || 1; tempo = Math.round(+and[3] * unid * (and[2] ? 1.5 : 1)); }
    const chave = (t.match(/\{/g) || []).length;
    // tem partitura: glifos musicais no texto ou a marcação de andamento no alto (♩ = 120)
    const musical = glifos >= 8 || tempo != null;
    const lx = leiaute?.get(i + 1);
    // papel da página pelas pautas: piano = duas pautas (sol + fá) ligadas pela chave; canto = uma pauta com letra;
    // instrumento = uma pauta sem letra (o da clave/rótulo); misto = piano junto com outras pautas no mesmo sistema
    const temLetra = silabas > 2 || !!lx?.letra?.length;
    let papel = null;
    if (musical) {
      const nCh = lx?.chaves ?? chave, nCl = lx?.pautasLinha || 0;
      if (nCh > 0 && nCl > 2 * nCh) papel = 'misto';
      else if (nCh > 0 || (nCl && lx.claves.G && lx.claves.F && lx.claves.G === lx.claves.F && !temLetra)) papel = 'piano';
      else if (temLetra) papel = 'canto';
      else papel = nCl ? 'instrumento' : 'partitura';
    }
    return { n: i + 1, titulo: lx?.titulo || cand || null, letra: ['canto', 'misto'].includes(papel) && lx?.letra?.length ? lx.letra : null, estrofes: lx?.estrofes || 0, musical,
      clave: lx?.clave || null, claves: lx?.claves || {}, rotulos: lx?.rotulos || [], pautas: lx?.chaves ? Math.round((lx.pautasLinha || 0) / lx.chaves) : null, papel, tempo, vezes: and?.[4] ? +and[4] : null };
  }).filter((p, i, a) => !(i === a.length - 1 && !p.titulo && !p.musical)); // sobra depois do último \f
  const grupos = [];
  for (const p of paginas) {
    if (!p.musical) continue; // capa, prefácio, índice: sem partitura, sem chamada à IA
    const ult = grupos.at(-1);
    if (ult && (p.titulo ? normT(p.titulo) === normT(ult.titulo) : ult.paginas.at(-1).n === p.n - 1)) ult.paginas.push(p);
    else grupos.push({ titulo: p.titulo, paginas: [p], tempo: p.tempo });
  }
  const musicais = paginas.filter(p => p.musical), comTitulo = musicais.filter(p => p.titulo);
  const titulos = grupos.map(g => normT(g.titulo || ''));
  // confiável: a maior parte das páginas com partitura tem título; os títulos não se repetem (não é cabeçalho corrido); grupos curtos
  const maior = grupos.length ? Math.max(...grupos.map(g => g.paginas.length)) : 0;
  const confiavel = musicais.length >= 2 && comTitulo.length >= musicais.length * 0.8 && grupos.length >= 1 && new Set(titulos).size >= grupos.length * 0.95 && maior <= 8;
  // por que a estrutura não serviu (mostrado nas etapas da importação)
  const motivo = confiavel ? null : !musicais.length ? 'o PDF não tem texto selecionável (partitura digitalizada como imagem)'
    : musicais.length < 2 ? 'só uma página com partitura reconhecível pelo texto'
    : comTitulo.length < musicais.length * 0.8 ? `só ${comTitulo.length} de ${musicais.length} páginas com partitura têm um título no alto`
    : new Set(titulos).size < grupos.length * 0.95 ? 'o mesmo título se repete em músicas separadas (cabeçalho corrido)'
    : `uma das músicas ficaria com ${maior} páginas`;
  return { paginas, grupos, confiavel, motivo };
}
const normT = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Lê um PDF longo em lotes de OMR_PAGINAS_POR_LOTE páginas (padrão 4). Arquivos curtos, imagens, PDF inválido
 * ou sem qpdf: uma leitura só (lerPartitura). aoProgresso({ feitas, total, motor }) a cada lote.
 * Um lote que falhe em todos os motores não derruba a importação: as páginas vão em "falhas".
 * estado/aoSalvar: ponto de retomada salvo a cada lote ({ total, feitas, partes, falhas, motores, truncado }),
 * para continuar de onde parou depois de um reinício do servidor.
 */
// aoEvento({ nivel: 'info'|'ok'|'aviso'|'erro', etapa, texto, detalhe?, tecnico?, texto_musica? }): passo a passo da leitura,
// mostrado ao usuário (o campo "tecnico" só ao administrador)
// aoMusicas(texto, { completa }): o que já foi lido, a cada música (ou lote), para gravar aos poucos; completa=false
// quando a última música do texto pode continuar no próximo lote
async function lerEmLotes(buf, mime, { validar, aoProgresso, aoSalvar, aoEvento, aoMusicas, estado, porLote = +(E('OMR_PAGINAS_POR_LOTE') || 4) } = {}) {
  const ev = (nivel, etapa, texto, extra = {}) => { try { aoEvento?.({ nivel, etapa, texto, ...extra }); } catch (e) { /* o passo a passo não pode parar a leitura */ } };
  const lerTudo = async motivo => {
    ev('info', 'leitura', motivo);
    const r = await comEspera(() => lerPartitura(buf, mime, { validar, limites: new Map() }), ev);
    ev('ok', 'leitura', 'Arquivo lido.', { texto_musica: r.texto });
    return r;
  };
  if (mime !== 'application/pdf' || porLote < 1) return lerTudo(mime === 'application/pdf' ? 'Lendo o PDF inteiro de uma vez.' : 'Lendo a imagem da partitura.');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tocata-lote-'));
  try {
    const orig = path.join(dir, 'orig.pdf');
    fs.writeFileSync(orig, buf);
    let total;
    try { total = +(await qpdf(['--show-npages', orig])); } catch (e) {
      console.error('[omr] qpdf indisponível ou PDF ilegível, leitura única:', e.message.split('\n')[0]);
      ev('aviso', 'arquivo', 'Não foi possível separar as páginas do PDF (arquivo protegido ou fora do padrão).', { tecnico: e.message });
      return lerTudo('Lendo o PDF inteiro de uma vez.');
    }
    ev('info', 'arquivo', `PDF com ${total} página${total > 1 ? 's' : ''}.`);
    ev('info', 'estrutura', 'Procurando os títulos, as pautas e as letras no texto do PDF…');
    // PDF com texto: a estrutura (que páginas formam cada música, canto/piano, título, andamento) vem do próprio arquivo
    let est = null;
    let leiaute = null;
    try { leiaute = leiauteDoXml(await pdftohtml(orig)); } catch (e) { console.error('[omr] pdftohtml indisponível:', String(e.message).split('\n')[0]); ev('aviso', 'estrutura', 'Não foi possível ler o leiaute do PDF (fontes e negrito).', { tecnico: e.message }); }
    try { est = estruturaDoTexto(await pdftotext(orig), leiaute); } catch (e) { console.error('[omr] pdftotext indisponível:', String(e.message).split('\n')[0]); ev('aviso', 'estrutura', 'Não foi possível ler o texto do PDF.', { tecnico: e.message }); }
    if (est?.confiavel) {
      const PAPEL = { canto: 'canto', piano: 'piano', instrumento: 'instrumento', misto: 'várias pautas', partitura: 'partitura' };
      const puladas = est.paginas.filter(p => !p.musical).map(p => p.n);
      const nG = est.grupos.length, sG = nG > 1 ? 's' : '', nP = puladas.length, sP = nP > 1 ? 's' : '';
      ev('ok', 'estrutura', `${nG} música${sG} encontrada${sG} pelo título no alto da página` + (nP ? `; ${nP} página${sP} sem partitura pulada${sP} (capa, textos).` : '.'), {
        detalhe: (nP ? `Páginas sem partitura: ${pageRangesTxt(puladas)}\n` : '') + est.grupos.map(g => `${g.titulo || 'sem título'}: ` + g.paginas.map(p => `p. ${p.n} ${PAPEL[p.papel] || ''}${p.rotulos?.[0] ? ` (${p.rotulos[0]})` : ''}${p.letra ? `, letra em ${p.letra.length} sistema${p.letra.length > 1 ? 's' : ''}` : ''}`).join(' + ') + (g.tempo ? ` · semínima = ${g.tempo}` : '')).join('\n')
      });
      return await lerPorMusica({ orig, dir, total, est, mime, validar, aoProgresso, aoSalvar, aoMusicas, estado, ev });
    }
    ev('info', 'estrutura', est?.motivo ? `A divisão das músicas não pôde ser lida pelo texto do PDF: ${est.motivo}. As páginas serão lidas em lotes, e a divisão fica com a leitura.` : 'As páginas serão lidas em lotes, e a divisão das músicas fica com a leitura.');
    if (!(total > porLote)) return lerTudo('Lendo o PDF inteiro de uma vez.');
    const { loteNote } = await modPrompt();
    const pular = new Set(), limites = new Map(), partes = [], falhas = [], motores = new Set();
    let truncado = false, ultima = null, primeiroErro = null, inicio = 1;
    if (estado && estado.total === total && estado.feitas > 0 && Array.isArray(estado.partes)) {
      partes.push(...estado.partes); falhas.push(...(estado.falhas || [])); (estado.motores || []).forEach(m => motores.add(m));
      truncado = !!estado.truncado; ultima = ultimaMusica(partes.join('\n')); inicio = estado.feitas + 1;
      console.error('[omr] retomando a leitura na página', inicio, 'de', total);
    }
    aoProgresso?.({ feitas: inicio - 1, total });
    for (let ini = inicio; ini <= total; ini += porLote) {
      const fim = Math.min(total, ini + porLote - 1);
      const arq = path.join(dir, `p${ini}.pdf`);
      await qpdf(['--empty', '--pages', orig, `${ini}-${fim}`, '--', arq]);
      ev('info', 'lote', `Lendo as páginas ${rangeTxt(ini, fim)} de ${total}…`);
      try {
        const r = await comEspera(() => lerPartitura(fs.readFileSync(arq), mime, {
          extra: loteNote(ini, fim, total, ultima), pular, limites,
          validar: async x => vazio(x.texto) || !validar || validar(x)
        }), ev);
        const tits = [...r.texto.matchAll(/^\s*@title\s+(.+)$/gm)].map(m => m[1].trim());
        ev('ok', 'lote', vazio(r.texto) ? `Páginas ${rangeTxt(ini, fim)}: sem partitura.` : `Páginas ${rangeTxt(ini, fim)} lidas` + (tits.length ? `: ${tits.join(', ')}.` : ' (continuação da música anterior).'), { texto_musica: r.texto });
        motores.add(r.motor);
        truncado ||= r.truncado;
        const paginas = porPagina(r.texto);
        if (paginas) {
          // confere se a IA leu todas as páginas do lote; a que faltar é relida sozinha
          for (let n = ini; n <= fim; n++) {
            let t = paginas.get(n);
            if (t == null) {
              console.error('[omr] página', n, 'ausente na resposta do lote: relendo sozinha');
              ev('aviso', 'pagina', `A página ${n} ficou de fora: lendo de novo sozinha.`);
              const arq1 = path.join(dir, `u${n}.pdf`);
              try {
                await qpdf(['--empty', '--pages', orig, String(n), '--', arq1]);
                const r1 = await comEspera(() => lerPartitura(fs.readFileSync(arq1), mime, { extra: loteNote(n, n, total, ultima), pular, limites, validar: async x => vazio(x.texto) || vazio(porPagina(x.texto)?.get(n) || '') || !validar || validar(x) }), ev);
                motores.add(r1.motor); truncado ||= r1.truncado;
                t = porPagina(r1.texto)?.get(n) ?? r1.texto;
              } catch (e) { if (e.pausa) throw e; falhas.push(String(n)); t = ''; ev('erro', 'pagina', `A página ${n} não pôde ser lida.`, { tecnico: e.message }); } finally { fs.rmSync(arq1, { force: true }); }
            }
            const txt = textoDaPagina(n, t, !!ultima);
            if (txt.trim()) { partes.push(txt); ultima = ultimaMusica(partes.join('\n')) || ultima; }
          }
        } else if (!vazio(r.texto)) {
          // resposta sem marcadores de página: continuação sem cabeçalho conta a 1ª página do lote
          const antesDoTitulo = r.texto.split(/^\s*@title\b/im)[0];
          const continua = ultima && /^\s*[^@\s]/m.test(antesDoTitulo.replace(/^\s*@part.*$/gim, ''));
          partes.push(continua && !/^\s*@pages\b/im.test(antesDoTitulo) ? `@pages ${ini}\n${r.texto}` : r.texto);
          ultima = ultimaMusica(partes.join('\n')) || ultima;
        }
      } catch (e) {
        // cota da IA esgotada: pausa aqui; o que já foi lido segue junto para ser gravado, e a leitura recomeça neste lote
        if (e.pausa) throw Object.assign(e, { parcial: partes.length ? { texto: partes.join('\n'), formato: 'tocata', motor: [...motores].join(', '), truncado, paginas: total, falhas: [...falhas] } : null, feitas: ini - 1, total });
        primeiroErro ||= e;
        falhas.push(rangeTxt(ini, fim));
        ev('erro', 'lote', `As páginas ${rangeTxt(ini, fim)} não puderam ser lidas.`, { tecnico: e.message });
        if (!motoresOMR().some(m => !pular.has(m) && m !== 'audiveris')) { // nenhum motor com crédito: pausa e tenta mais tarde
          falhas.pop();
          throw Object.assign(e, { pausa: ESPERA_DIA() * 3, semCredito: true, feitas: ini - 1, total, parcial: partes.length ? { texto: partes.join('\n'), formato: 'tocata', motor: [...motores].join(', '), truncado, paginas: total, falhas: [...falhas] } : null });
        }
      } finally { fs.rmSync(arq, { force: true }); }
      aoSalvar?.({ total, feitas: fim, partes, falhas, motores: [...motores], truncado });
      try { if (partes.length) aoMusicas?.(partes.join('\n'), { completa: false }); } catch (e) { console.error('[omr] gravação aos poucos:', e.message); }
      aoProgresso?.({ feitas: fim, total, motor: [...motores].at(-1) });
    }
    if (!partes.length) throw primeiroErro || new Error('nenhuma partitura encontrada no arquivo');
    return { texto: partes.join('\n'), formato: 'tocata', motor: [...motores].join(', '), truncado, paginas: total, falhas };
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// uma chamada por música (grupo de páginas com o mesmo título), com o papel de cada página já dito à IA
async function lerPorMusica({ orig, dir, total, est, mime, validar, aoProgresso, aoSalvar, aoMusicas, estado, ev = () => {} }) {
  const { grupoNote } = await modPrompt();
  const pular = new Set(), limites = new Map(), partes = [], falhas = [], motores = new Set();
  let truncado = false, feitas = 0, primeiroErro = null;
  if (estado && estado.total === total && estado.modo === 'musica' && Array.isArray(estado.partes)) {
    partes.push(...estado.partes); falhas.push(...(estado.falhas || [])); (estado.motores || []).forEach(m => motores.add(m)); truncado = !!estado.truncado; feitas = estado.feitas || 0;
    console.error('[omr] retomando a leitura por música depois da página', feitas);
    ev('info', 'retomada', `Retomando de onde parou: ${partes.length} música${partes.length === 1 ? '' : 's'} já lida${partes.length === 1 ? '' : 's'}.`);
  }
  const PAPEL = { canto: 'canto', piano: 'piano', instrumento: 'instrumento', misto: 'várias pautas', partitura: 'partitura' };
  console.error(`[omr] estrutura pelo texto do PDF: ${est.grupos.length} músicas em ${total} páginas`);
  aoProgresso?.({ feitas, total });
  for (const [k, g] of est.grupos.entries()) {
    const a = g.paginas[0].n, b = g.paginas.at(-1).n;
    if (b <= feitas) continue;
    const titulo = g.titulo || `Página ${a}`;
    ev('info', 'musica', `Música ${k + 1} de ${est.grupos.length}: ${titulo} (p. ${rangeTxt(a, b)}: ${[...new Set(g.paginas.map(p => p.rotulos?.[0] || PAPEL[p.papel] || 'partitura'))].join(' + ')})…`);
    const arq = path.join(dir, `g${a}.pdf`);
    try {
      await qpdf(['--empty', '--pages', orig, g.paginas.map(p => p.n).join(','), '--', arq]);
      const extra = grupoNote(titulo, g.paginas, total, g.tempo ? `semínima = ${g.tempo}` : null);
      const r = await comEspera(() => lerPartitura(fs.readFileSync(arq), mime, { extra, pular, limites, validar: async x => !validar || validar(x) }), ev);
      motores.add(r.motor); truncado ||= r.truncado;
      let texto = r.texto;
      // página do grupo que a IA deixou de fora: relida sozinha, com o mesmo título e papel
      const pp = porPagina(texto);
      if (pp && g.paginas.length > 1) for (const p of g.paginas.filter(p => !pp.has(p.n))) {
        console.error('[omr]', titulo, '— página', p.n, 'ausente na resposta: relendo sozinha');
        ev('aviso', 'pagina', `${titulo}: a página ${p.n} ficou de fora; lendo de novo sozinha.`);
        const arq1 = path.join(dir, `g${a}-${p.n}.pdf`);
        try {
          await qpdf(['--empty', '--pages', orig, String(p.n), '--', arq1]);
          const r1 = await comEspera(() => lerPartitura(fs.readFileSync(arq1), mime, { extra: grupoNote(titulo, [p], total, null), pular, limites, validar: async x => !validar || validar(x) }), ev);
          motores.add(r1.motor);
          texto += `\n@pagina ${p.n}\n` + (porPagina(r1.texto)?.get(p.n) ?? r1.texto);
        } catch (e) { if (e.pausa) throw e; falhas.push(`${titulo} (p. ${p.n})`); ev('erro', 'pagina', `${titulo}: a página ${p.n} não pôde ser lida.`, { tecnico: e.message }); } finally { fs.rmSync(arq1, { force: true }); }
      }
      const montada = montarMusica(texto, { titulo, paginas: g.paginas, tempo: g.tempo });
      partes.push(montada);
      ev('ok', 'musica', `${titulo} lida.`, { texto_musica: montada });
    } catch (e) {
      // cota da IA esgotada, ou nenhum provedor com crédito: pausa nesta música; o que já foi lido é gravado e a leitura continua depois
      const semMotor = !motoresOMR().some(m => !pular.has(m) && m !== 'audiveris');
      if (e.pausa || semMotor) throw Object.assign(e, { pausa: e.pausa || ESPERA_DIA() * 3, semCredito: !e.pausa, feitas, total, musicas: est.grupos.length, lidas: partes.length,
        parcial: partes.length ? { texto: partes.join('\n'), formato: 'tocata', motor: [...motores].join(', '), truncado, paginas: total, falhas: [...falhas], musicas: est.grupos.length } : null });
      primeiroErro ||= e; falhas.push(`${titulo} (p. ${rangeTxt(a, b)})`);
      ev('erro', 'musica', `${titulo} não pôde ser lida (p. ${rangeTxt(a, b)}). As outras músicas continuam.`, { tecnico: e.message });
    } finally { fs.rmSync(arq, { force: true }); }
    feitas = b;
    aoSalvar?.({ modo: 'musica', total, feitas, partes, falhas, motores: [...motores], truncado });
    try { if (partes.length) aoMusicas?.(partes.join('\n'), { completa: true }); } catch (e) { console.error('[omr] gravação aos poucos:', e.message); }
    aoProgresso?.({ feitas, total, motor: [...motores].at(-1) });
  }
  if (!partes.length) throw primeiroErro || new Error('nenhuma partitura encontrada no arquivo');
  return { texto: partes.join('\n'), formato: 'tocata', motor: [...motores].join(', '), truncado, paginas: total, falhas, musicas: est.grupos.length };
}
/**
 * Texto de uma música lida em grupo: título e andamento vêm do PDF; cada página vira uma seção; a página de piano depois
 * da de canto (ou vice-versa) recomeça no compasso 1, então as partes ficam juntas (paralelas), não emendadas.
 */
// "voz" de uma página: páginas seguidas da mesma voz continuam a música; de vozes diferentes (canto e piano, violino e
// flauta) recomeçam no compasso 1 e tocam juntas
const vozDaPagina = p => p.papel === 'instrumento' ? `instrumento|${p.rotulos?.[0] || p.clave || ''}` : p.papel;
function montarMusica(texto, { titulo, paginas, tempo }) {
  const pp = porPagina(texto);
  const corpo = [];
  const secoes = pp ? paginas.map(p => [p, pp.get(p.n) || '']) : [[paginas[0], texto]];
  let anterior = null;
  for (const [p, t] of secoes) {
    let linhas = String(t).split('\n').filter(l => !/^\s*@(vazio|title|pagina|p[aá]gina)\b/i.test(l));
    if (!linhas.some(l => /\S/.test(l))) { anterior = p; continue; }
    const temCompasso = linhas.some(l => /^\s*@compasso\b/i.test(l));
    // troca de papel (canto ↔ piano) na mesma música: recomeça no compasso 1, partes paralelas
    if (anterior && pp && !temCompasso && vozDaPagina(anterior) !== vozDaPagina(p)) linhas = ['@compasso 1', ...linhas];
    if (anterior && pp && temCompasso && vozDaPagina(anterior) !== vozDaPagina(p)) linhas = linhas.map(l => /^\s*@compasso\b/i.test(l) ? '@compasso 1' : l);
    corpo.push(...linhas);
    anterior = p;
  }
  // um só cabeçalho: o @title do PDF, as páginas reais e o andamento impresso (se houver)
  let cab = [`@title ${titulo}`, `@pages ${pageRangesTxt(paginas.map(p => p.n))}`];
  const sem = corpo.filter(l => !/^\s*@pages\b/i.test(l) && !(tempo && /^\s*@tempo\b/i.test(l)));
  if (tempo) cab.push(`@tempo ${tempo}`);
  // cabeçalho da IA (composer, time, key, instrumentation) que vier antes da 1ª parte sobe para o topo
  const iPart = sem.findIndex(l => /^\s*@(part|compasso)\b/i.test(l));
  const topo = (iPart < 0 ? [] : sem.slice(0, iPart)).filter(l => /^\s*@/.test(l) && !(tempo && /^\s*@tempo\b/i.test(l)));
  return [...cab, ...topo, ...(iPart < 0 ? sem : sem.slice(iPart))].join('\n');
}
const pageRangesTxt = ns => { const a = [...new Set(ns)].sort((x, y) => x - y), out = []; for (let i = 0; i < a.length; i++) { const s0 = a[i]; while (a[i + 1] === a[i] + 1) i++; out.push(s0 === a[i] ? `${s0}` : `${s0}-${a[i]}`); } return out.join(', '); };

module.exports = { lerPartitura, lerEmLotes, motoresOMR, PROVEDORES, estruturaDoTexto, leiauteDoXml };
