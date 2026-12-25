// Tocata — modelo de notas e utilitários musicais (compartilhado: navegador e servidor)
export const STEP_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export const NAMES_EN = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
export const NAMES_SOLF = ['Dó', 'Dó♯', 'Ré', 'Mi♭', 'Mi', 'Fá', 'Fá♯', 'Sol', 'Lá♭', 'Lá', 'Si♭', 'Si'];
export const NAMES_SOLF_IT = ['Do', 'Do♯', 'Re', 'Mi♭', 'Mi', 'Fa', 'Fa♯', 'Sol', 'La♭', 'La', 'Si♭', 'Si'];
// Cores Boomwhacker (convenção de educação musical) por classe de altura
export const PC_COLORS = ['#e5302b', '#f0562a', '#f58a1f', '#f6b21b', '#f2d51a', '#5cb946', '#1fa38f', '#1a8fd6', '#3f63c4', '#6a4ba1', '#a24fa6', '#e04e96'];

export function midiName(m, style = 'en') {
  const pc = ((m % 12) + 12) % 12, oct = Math.floor(m / 12) - 1;
  const arr = style === 'solf' ? NAMES_SOLF : style === 'it' ? NAMES_SOLF_IT : NAMES_EN;
  return arr[pc] + oct;
}
export const pcName = (m, style = 'en') => midiName(m, style).replace(/-?\d+$/, '');
export const midiToHz = (m, a4 = 440) => a4 * Math.pow(2, (m - 69) / 12);
export const hzToMidi = (hz, a4 = 440) => 69 + 12 * Math.log2(hz / a4);
export const pcColor = m => PC_COLORS[((Math.round(m) % 12) + 12) % 12];

// ---------- Notação compacta Tocata (texto editável) ----------
// @title, @tempo, @time 3/4, @key -1, @part Nome ; compassos separados por "|"
// token: C#5:q.  C4+E4+G4:h  r:e  E4:q~ (liga)  G4:q_Bri (letra)  durações w h q e s t, "." pontuado, "3" quiáltera
const DUR = { w: 4, h: 2, q: 1, e: 0.5, s: 0.25, t: 0.125 };
const PITCH_RE = /^([A-Ga-g])(##|bb|#|b|n|♯|♭)?(-?\d)$/;
export function parsePitch(tok) {
  const m = PITCH_RE.exec(tok.trim());
  if (!m) return null;
  const acc = { '#': 1, '♯': 1, '##': 2, b: -1, '♭': -1, bb: -2, n: 0 }[m[2] || 'n'] || 0;
  return (parseInt(m[3], 10) + 1) * 12 + STEP_PC[m[1].toUpperCase()] + acc;
}
export function parseDur(code) {
  if (!code) return 1;
  const m = /^([whqest])(\.{0,2})(3)?$/.exec(code);
  if (!m) {
    const n = parseFloat(code);
    return isFinite(n) && n > 0 ? n : null;
  }
  let d = DUR[m[1]];
  if (m[2] === '.') d *= 1.5; else if (m[2] === '..') d *= 1.75;
  if (m[3]) d *= 2 / 3;
  return d;
}

// clave: G (sol), F (fá), C (dó); aceita "sol", "fá", "treble", "bass", "𝄞"…
export function normClef(v) {
  const x = String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/^(f|fa|bass|baixo|𝄢)/.test(x)) return 'F';
  if (/^(c|do|ut|alto|tenor|𝄡)/.test(x)) return 'C';
  return 'G';
}
export const CLEF_SYMBOL = { G: '𝄞', F: '𝄢', C: '𝄡' };
export function parseTocata(text) {
  const score = { title: 'Sem título', composer: '', tempo: 96, timeSig: [4, 4], keyFifths: 0, parts: [] };
  const errors = [];
  let part = null;
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  let measureTexts = [], clefPendente = null;
  const flush = () => {
    if (!part) return;
    let beat = 0, mIndex = 0;
    const measLen = score.timeSig[0] * 4 / score.timeSig[1];
    const starts = [];
    const pendingTies = new Map();
    measureTexts.forEach((mt, i) => {
      const toks = mt.trim().split(/\s+/).filter(Boolean);
      if (!toks.length) return;
      mIndex++;
      starts.push(beat);
      let local = 0;
      for (const tok of toks) {
        let body = tok, lyric = '';
        const us = body.indexOf('_');
        if (us >= 0) { lyric = body.slice(us + 1).replace(/~/g, ' '); body = body.slice(0, us); }
        let tie = false;
        if (body.endsWith('~')) { tie = true; body = body.slice(0, -1); }
        const [pp, dc] = body.split(':');
        const dur = parseDur(dc);
        if (dur == null) { errors.push(`Compasso ${mIndex}: duração inválida em "${tok}"`); continue; }
        if (pp.toLowerCase() !== 'r') {
          const pitches = pp.split('+').map(parsePitch);
          if (pitches.some(p => p == null)) { errors.push(`Compasso ${mIndex}: altura inválida em "${tok}"`); local += dur; continue; }
          pitches.forEach((midi, k) => {
            const prev = pendingTies.get(midi);
            if (prev && Math.abs(prev.start + prev.dur - (beat + local)) < 1e-6) {
              prev.dur += dur;
              if (!tie) pendingTies.delete(midi);
              return;
            }
            const n = { midi, start: beat + local, dur, measure: mIndex };
            if (lyric && k === 0) n.lyric = lyric;
            part.notes.push(n);
            if (tie) pendingTies.set(midi, n); else pendingTies.delete(midi);
          });
        }
        local += dur;
      }
      const isLast = i === measureTexts.length - 1;
      if (Math.abs(local - measLen) > 1e-6 && !((i === 0 || isLast) && local < measLen)) {
        errors.push(`Compasso ${mIndex} (${part.name}): soma ${+local.toFixed(3)} tempos, esperado ${measLen}`);
      }
      // anacruse: primeiro compasso incompleto conta só o que tem
      beat += (i === 0 && local < measLen) ? local : Math.max(local, measLen);
    });
    part.measureStarts = starts;
    part.length = beat;
    measureTexts = [];
  };
  for (const raw of lines) {
    const line = raw.replace(/\/\/.*$/, '').trim();
    if (!line) continue;
    if (line.startsWith('@')) {
      const sp = line.indexOf(' ');
      const key = (sp < 0 ? line.slice(1) : line.slice(1, sp)).toLowerCase();
      const val = sp < 0 ? '' : line.slice(sp + 1).trim();
      if (key === 'part') { flush(); part = { name: val || `Parte ${score.parts.length + 1}`, notes: [] }; score.parts.push(part); if (clefPendente) { part.clef = clefPendente; clefPendente = null; } }
      else if (key === 'clef') { const c = normClef(val); if (part) part.clef = c; else clefPendente = c; }
      else if (key === 'track') { if (part && val) part.track = val; } // pautas do mesmo instrumento (piano: duas pautas) formam uma track
      else if (key === 'instrumentation') score.instrumentation = val;
      else if (key === 'instrument') { if (part) part.instrument = val.toLowerCase(); else score.instrument = val.toLowerCase(); }
      else if (key === 'title') score.title = val;
      else if (key === 'composer') score.composer = val;
      else if (key === 'tempo') score.tempo = Math.max(20, Math.min(300, parseFloat(val) || 96));
      else if (key === 'time') { const [a, b] = val.split('/').map(Number); if (a > 0 && b > 0) score.timeSig = [a, b]; }
      else if (key === 'key') score.keyFifths = parseInt(val, 10) || 0;
      else if (key === 'pages') score.pages = val.replace(/[^\d,\- ]/g, '').trim();
      continue;
    }
    if (!part) { part = { name: 'Melodia', notes: [] }; score.parts.push(part); }
    measureTexts.push(...line.split('|').filter(s => s.trim()));
  }
  flush();
  finalizeScore(score);
  if (!score.parts.some(p => p.notes.length)) errors.push('Nenhuma nota encontrada.');
  return { score, errors };
}

/**
 * Tracks da música: cada track reúne as pautas de um mesmo instrumento. O piano (órgão, harpa) une duas pautas numa
 * track só; o canto e os demais instrumentos têm uma pauta cada. Vem de @track na parte; sem ele, as mãos do piano
 * ("Mão direita"/"Mão esquerda", "Piano MD/ME", "RH/LH") se juntam numa track "Piano".
 * Devolve [{ nome, partes: [índices das partes], instrumento }].
 */
const MAO = /^(?:(piano|[óo]rg[ãa]o|harpa|teclado|cravo)\s*[-–(:]?\s*)?(m[ãa]o\s+(direita|esquerda)|md|me|m\.\s?[de]\.?|rh|lh|right\s+hand|left\s+hand|(?:pauta\s+)?(?:superior|inferior)|1|2)\)?$/i;
export function tracksDe(score) {
  const out = [], porNome = new Map();
  (score?.parts || []).forEach((p, i) => {
    let nome = p.track;
    if (!nome) {
      const m = MAO.exec(String(p.name || '').trim());
      if (m && (m[1] || !/^[12]$/.test(m[2]))) nome = m[1] ? m[1][0].toUpperCase() + m[1].slice(1).toLowerCase() : 'Piano';
    }
    const chave = nome ? 'T:' + nome.toLowerCase() : 'P:' + i;
    if (!porNome.has(chave)) { const tk = { nome: nome || p.name, partes: [], instrumento: p.instrument || null }; porNome.set(chave, tk); out.push(tk); }
    porNome.get(chave).partes.push(i);
  });
  return out;
}
/** Uma parte que soma as pautas de uma track (as duas mãos do piano): notas juntas, em ordem de tempo. */
export function parteDaTrack(score, tk) {
  if (!tk || tk.partes.length < 2) return score.parts[tk?.partes?.[0] ?? 0];
  const ps = tk.partes.map(i => score.parts[i]);
  const notes = ps.flatMap(p => p.notes.map(n => ({ ...n }))).sort((a, b) => a.start - b.start || b.midi - a.midi);
  return { name: tk.nome, notes, clef: ps[0].clef || 'G', instrument: tk.instrumento || ps.find(p => p.instrument)?.instrument, track: tk.nome, pautas: tk.partes.slice(), measureStarts: ps[0].measureStarts, length: Math.max(...ps.map(p => p.length || 0)) };
}

export function finalizeScore(score) {
  score.parts.forEach(p => p.notes.sort((a, b) => a.start - b.start || b.midi - a.midi));
  const len = Math.max(0, ...score.parts.map(p => p.length || Math.max(0, ...p.notes.map(n => n.start + n.dur))));
  score.length = len;
  const measLen = score.timeSig[0] * 4 / score.timeSig[1];
  const ref = score.parts.find(p => p.measureStarts && p.measureStarts.length);
  score.measureStarts = ref ? ref.measureStarts.slice() : [];
  if (!score.measureStarts.length) for (let b = 0; b < len - 1e-6; b += measLen) score.measureStarts.push(b);
  score.measures = score.measureStarts.length;
  score.parts.forEach(p => p.notes.forEach(n => { if (!n.measure) n.measure = measureAt(score, n.start); }));
  return score;
}
export function measureAt(score, beat) {
  const ms = score.measureStarts;
  let lo = 0;
  for (let i = 0; i < ms.length; i++) if (ms[i] <= beat + 1e-6) lo = i;
  return lo + 1;
}
export function measureRange(score, a, b) {
  const ms = score.measureStarts;
  const s = ms[Math.max(0, a - 1)] ?? 0;
  const e = b >= ms.length ? score.length : ms[b];
  return [s, e];
}

// Serializa o modelo de volta à notação compacta (para revisão/edição)
const DUR_CODES = [[4, 'w'], [3, 'h.'], [2, 'h'], [1.5, 'q.'], [1, 'q'], [0.75, 'e.'], [0.5, 'e'], [1 / 3, 'e3'], [0.375, 's.'], [0.25, 's'], [1 / 6, 's3'], [0.125, 't']];
function durCode(d) {
  for (const [v, c] of DUR_CODES) if (Math.abs(v - d) < 1e-3) return c;
  return String(+d.toFixed(4));
}
function splitDur(d) {
  const out = [];
  let rest = d;
  for (const [v] of DUR_CODES) while (rest >= v - 1e-6 && v >= 0.125) { out.push(v); rest -= v; if (out.length > 8) break; }
  if (rest > 1e-3) out.push(rest);
  return out;
}
const sharpName = m => { const pc = ((m % 12) + 12) % 12; return ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'][pc] + (Math.floor(m / 12) - 1); };
const flatName = m => { const pc = ((m % 12) + 12) % 12; return ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'][pc] + (Math.floor(m / 12) - 1); };
export function toTocata(score) {
  const nm = score.keyFifths < 0 ? flatName : sharpName;
  const out = [`@title ${score.title}`];
  if (score.composer) out.push(`@composer ${score.composer}`);
  if (score.pages) out.push(`@pages ${score.pages}`);
  if (score.instrumentation) out.push(`@instrumentation ${score.instrumentation}`);
  if (score.instrument) out.push(`@instrument ${score.instrument}`);
  out.push(`@tempo ${Math.round(score.tempo)}`, `@time ${score.timeSig[0]}/${score.timeSig[1]}`, `@key ${score.keyFifths}`);
  const ms = score.measureStarts;
  for (const p of score.parts) {
    out.push(`@part ${p.name}`);
    if (p.clef) out.push(`@clef ${p.clef}`);
    if (p.track) out.push(`@track ${p.track}`);
    if (p.instrument) out.push(`@instrument ${p.instrument}`);
    const groups = new Map();
    for (const n of p.notes) {
      const k = n.start.toFixed(4);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(n);
    }
    const events = [...groups.values()].map(g => ({ start: g[0].start, dur: Math.min(...g.map(n => n.dur)), notes: g }));
    const lines = [];
    let carry = null; // {pitches, rest}
    for (let i = 0; i < ms.length; i++) {
      const s = ms[i], e = i + 1 < ms.length ? ms[i + 1] : score.length;
      const toks = [];
      let t = s;
      const emit = (pitches, dur, tieOut, lyric) => {
        const parts = splitDur(dur);
        parts.forEach((d, k) => {
          let tk = pitches + (Math.abs(d - 1) < 1e-6 ? '' : ':' + durCode(d));
          if (k < parts.length - 1 || tieOut) tk += '~';
          if (k === 0 && lyric) tk += '_' + lyric.replace(/\s/g, '~');
          toks.push(tk);
        });
      };
      if (carry) {
        const d = Math.min(carry.rest, e - s);
        emit(carry.pitches, d, carry.rest - d > 1e-6);
        t = s + d;
        carry = carry.rest - d > 1e-6 ? { pitches: carry.pitches, rest: carry.rest - d } : null;
      }
      for (const ev of events) {
        if (ev.start < s - 1e-6 || ev.start >= e - 1e-6 || ev.start < t - 1e-6) continue;
        if (ev.start > t + 1e-6) splitDur(ev.start - t).forEach(d => toks.push('r:' + durCode(d)));
        const pitches = ev.notes.map(n => nm(n.midi)).join('+');
        const over = ev.start + ev.dur - e;
        const dur = over > 1e-6 && i < ms.length - 1 ? e - ev.start : ev.dur;
        emit(pitches, dur, over > 1e-6 && i < ms.length - 1, ev.notes[0].lyric);
        if (over > 1e-6 && i < ms.length - 1) carry = { pitches, rest: over };
        t = ev.start + dur;
      }
      if (t < e - 1e-6 && i < ms.length - 1) splitDur(e - t).forEach(d => toks.push('r:' + durCode(d)));
      lines.push(toks.join(' ') || 'r:' + durCode(e - s));
    }
    for (let i = 0; i < lines.length; i += 4) out.push(lines.slice(i, i + 4).join(' | '));
  }
  return out.join('\n');
}

// Faixa de alturas de uma parte
export function partRange(part) {
  if (!part || !part.notes.length) return [60, 72];
  let lo = 127, hi = 0;
  for (const n of part.notes) { lo = Math.min(lo, n.midi); hi = Math.max(hi, n.midi); }
  return [lo, hi];
}
// Transposição por oitavas para caber numa extensão [lo, hi]
export function octaveFit(range, inst) {
  const [lo, hi] = range;
  let best = 0, bestScore = -1e9;
  for (let k = -4; k <= 4; k++) {
    const a = lo + 12 * k, b = hi + 12 * k;
    const out = Math.max(0, inst.lo - a) + Math.max(0, b - inst.hi);
    const comfort = inst.lo + (inst.hi - inst.lo) * (inst.comfort ?? 0.4);
    const centre = Math.abs((a + b) / 2 - comfort);
    const s = -out * 100 - centre;
    if (s > bestScore) { bestScore = s; best = k * 12; }
  }
  return best;
}
// Nota principal (melodia) de cada ataque: a mais aguda de um acorde
export function melodyLine(part, shift = 0) {
  const out = [];
  let last = null;
  for (const n of part.notes) {
    if (last && Math.abs(last.start - n.start) < 1e-6) {
      if (n.midi + shift > last.midi) { last.midi = n.midi + shift; }
      last.chord = (last.chord || [last.midi]).concat(n.midi + shift);
      continue;
    }
    last = { midi: n.midi + shift, start: n.start, dur: n.dur, measure: n.measure, lyric: n.lyric };
    out.push(last);
  }
  // remove sobreposição: cada nota termina antes da próxima (monofônico)
  for (let i = 0; i < out.length - 1; i++) out[i].dur = Math.min(out[i].dur, out[i + 1].start - out[i].start);
  return out;
}

// ---------- Várias peças num mesmo arquivo ----------
// Um PDF pode trazer várias músicas; cada uma começa com o próprio @title. O leitor (IA) às vezes repete o título
// na página seguinte da mesma música: títulos iguais em sequência são tratados como continuação.
const normTitle = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const HEADER_ORDER = ['composer', 'pages', 'instrumentation', 'tempo', 'time', 'key'];
export function pageRanges(nums) {
  const a = [...new Set(nums)].filter(n => n > 0).sort((x, y) => x - y);
  const out = [];
  for (let i = 0; i < a.length; i++) {
    let j = i;
    while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++;
    out.push(i === j ? String(a[i]) : `${a[i]}-${a[j]}`);
    i = j;
  }
  return out.join(', ');
}
const numeroDoTitulo = t => (/^\s*(?:n[ºo°.]?\s*|hino\s+|h\.\s*)?(\d{1,4})\b(?![.,:]\d)/i.exec(String(t || '')) || [])[1] || null;
// título que, tirado o número, só diz a parte ("001 – Piano", "12 Canto"): não serve de título da música
const soPapel = t => /^(canto|voz|vozes|melodia|letra|piano|acompanhamento|acomp|teclado|orgao|instrumental|parte \d+|\d{1,2})$/.test(normTitle(String(t).replace(/^\s*(?:n[ºo°.]?\s*|hino\s+|h\.\s*)?\d{1,4}\s*[-–—.:)]?\s*/i, '')));
function mesmaMusica(a, b) {
  if (!a || !b) return false;
  if (normTitle(a) === normTitle(b)) return true;
  const na = numeroDoTitulo(a), nb = numeroDoTitulo(b);
  const resto = t => normTitle(String(t).replace(/^\s*(?:n[ºo°.]?\s*|hino\s+|h\.\s*)?\d{1,4}\s*[-–—.:)]?\s*/i, ''));
  // um tem número e o outro é o mesmo nome sem número ("12 – Castelo Forte" e "Castelo Forte")
  if ((na && !nb && resto(a) && resto(a) === normTitle(b)) || (nb && !na && resto(b) && resto(b) === normTitle(a))) return true;
  if (!na || !nb || +na !== +nb) return false; // "002" e "2" são o mesmo número
  // mesmo número: é a mesma se um dos títulos é só o número ou se o resto do título coincide
  return !resto(a) || !resto(b) || resto(a) === resto(b);
}
function assemble(chunks, { fallbackTitle = 'Sem título' } = {}) {
  const pieces = [];
  let cur = null;
  const novo = title => { cur = { title, header: new Map(), parts: new Map(), pages: new Set(), pagesAI: new Set(), pagesText: '' }; pieces.push(cur); reinicio = false; ren.clear(); };
  // "@compasso 1" numa música que já tem notas = a mesma música recomeçando com outras pautas (ex.: página do canto e,
  // em seguida, a do piano): as partes dessa seção são paralelas; nome repetido ganha "(2)" para não emendar no fim
  let reinicio = false;
  const ren = new Map();
  const temNotas = p => p && [...p.parts.values()].some(ls => ls.some(l => !l.startsWith('@')));
  const nomeLivre = base => { let k = 2, n = `${base} (${k})`; while (cur.parts.has(n)) n = `${base} (${++k})`; return n; };
  for (const { text, page } of chunks) {
    let part = null;
    for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
      const l = raw.replace(/\/\/.*$/, '').trim();
      if (!l || l.startsWith('```')) continue;
      if (l.startsWith('@')) {
        const sp = l.indexOf(' ');
        const key = (sp < 0 ? l.slice(1) : l.slice(1, sp)).toLowerCase();
        const val = sp < 0 ? '' : l.slice(sp + 1).trim();
        if (key === 'compasso') {
          const n = parseInt(val, 10);
          reinicio = n === 1 && temNotas(cur); ren.clear(); part = null;
          continue;
        }
        if (key === 'title') {
          // mesma música: mesmo título, ou mesmo número no início ("12" e "12 – Castelo Forte", cabeçalho repetido na página seguinte)
          if (cur && val && mesmaMusica(val, cur.title)) { if (val.length > cur.title.length && !soPapel(val)) cur.title = val; }
          else novo(val);
          part = null;
          if (page) cur.pages.add(page);
          continue;
        }
        if (!cur) novo('');
        if (page) cur.pages.add(page);
        if (key === 'part') {
          part = val || 'Melodia';
          if (reinicio && cur.parts.get(part)?.some(l => !l.startsWith('@'))) { if (!ren.has(part)) ren.set(part, nomeLivre(part)); part = ren.get(part); }
          if (!cur.parts.has(part)) cur.parts.set(part, []);
          continue;
        }
        if ((key === 'clef' || key === 'instrument') && part) { const ls = cur.parts.get(part); if (!ls.some(x => x.startsWith('@' + key))) { let k = 0; while (k < ls.length && ls[k].startsWith('@')) k++; ls.splice(k, 0, `@${key} ${val}`); } continue; }
        if (key === 'pages') {
          if (!cur.pagesText) cur.pagesText = val;
          // "3", "3-4", "3–5, 7": a música que continua em outro lote soma as páginas
          for (const [, a, b] of val.matchAll(/(\d+)\s*(?:[-–]\s*(\d+))?/g)) { const i = +a, f = b ? +b : i; if (f >= i && f - i < 200) for (let k = i; k <= f; k++) cur.pagesAI.add(k); }
          continue;
        }
        if (!cur.header.has(key)) cur.header.set(key, val);
        continue;
      }
      if (!cur) novo('');
      if (page) cur.pages.add(page);
      if (!part) {
        part = [...cur.parts.keys()][0] || 'Melodia';
        if (reinicio && cur.parts.get(part)?.some(l => !l.startsWith('@'))) part = nomeLivre(part);
        if (!cur.parts.has(part)) cur.parts.set(part, []);
      }
      cur.parts.get(part).push(l);
    }
  }
  const out = [];
  const comNotas = pieces.filter(p => [...p.parts.values()].some(ls => ls.length));
  comNotas.forEach((p, i) => {
    const title = p.title || (comNotas.length > 1 ? `${fallbackTitle} (${i + 1})` : fallbackTitle);
    const pages = p.pages.size ? pageRanges([...p.pages]) : p.pagesAI.size ? pageRanges([...p.pagesAI]) : p.pagesText;
    const lines = [`@title ${title}`];
    for (const k of HEADER_ORDER) {
      if (k === 'pages') { if (pages) lines.push(`@pages ${pages}`); continue; }
      if (p.header.has(k)) lines.push(`@${k} ${p.header.get(k)}`);
    }
    for (const [k, v] of p.header) if (!HEADER_ORDER.includes(k)) lines.push(`@${k} ${v}`);
    for (const [name, ls] of p.parts) { if (!ls.length) continue; lines.push(`@part ${name}`, ...ls); }
    out.push({ title, pages, text: lines.join('\n') });
  });
  return out;
}
// Texto com uma ou mais peças (resposta da IA no servidor, arquivo .txt) → [{ title, pages, text }]
export function splitPieces(text, opts) { return assemble([{ text }], opts); }
/**
 * Junta num mesmo projeto as transcrições de vários arquivos (ex.: a melodia numa foto e a harmonia em outra, ou um
 * livro de melodias e outro de acompanhamentos): cada arquivo com uma só música vai para a mesma música; com várias,
 * as músicas se encontram pelo título/número ("012" com "12 – Castelo Forte"). As partes dos arquivos seguintes
 * entram paralelas (desde o compasso 1), tocando juntas; o cabeçalho (título, andamento, compasso, tom) é o do primeiro.
 * Música sem par vira uma música própria. Devolve [{ title, pages, text }].
 */
/**
 * Peças da mesma música lidas como músicas separadas (o canto e o piano do hino 001 viram "001" e "001 (2)", ou
 * "001 – Canto" e "001 – Piano"): junta numa música só, com as partes paralelas (tracks), na ordem em que vieram.
 * O título fica o da primeira, sem o "(2)". Peças de números/títulos diferentes não se misturam.
 */
const PAPEIS = /\b(canto|voz|vozes|melodia|letra|piano|acompanhamento|acomp|teclado|[óo]rg[ãa]o|instrumental|partitura|parte|cifra)\b/g;
export function juntarMesmoNumero(pecas) {
  const chave = t => {
    const s = String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\(\s*\d+\s*\)\s*$/, '').replace(PAPEIS, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
    const n = numeroDoTitulo(s);
    return n ? 'n' + (+n) + '|' + s.replace(/^\s*(?:n[ºo°.]?\s*|hino\s+|h\.\s*)?\d{1,4}\b/, '').trim().split(' ').slice(0, 3).join(' ') : 't|' + s;
  };
  const grupos = new Map(), ordem = [];
  const pos = new Map(pecas.map((pc, i) => [pc, i]));
  for (const pc of pecas) {
    const k = chave(pc.title);
    if (!grupos.has(k)) { grupos.set(k, []); ordem.push(k); }
    grupos.get(k).push(pc);
  }
  // número com nome em uma peça e só o número na outra ("001 – Glória" e "001"): também é a mesma
  for (const k of [...ordem]) {
    if (!k.startsWith('n') || !grupos.has(k)) continue;
    const [num, resto] = k.split('|');
    if (resto) continue;
    const irma = ordem.find(x => x !== k && x.startsWith(num + '|') && grupos.has(x));
    if (irma) { grupos.get(irma).unshift(...grupos.get(k)); grupos.delete(k); }
  }
  return ordem.filter(k => grupos.has(k)).map(k => {
    const g = grupos.get(k).sort((a, b) => pos.get(a) - pos.get(b));
    if (g.length < 2) return g[0];
    // título: o mais completo (com o nome do hino), sem "(2)" nem só "Piano"/"Canto"
    const resto = t => chave(t).split('|')[1] || '';
    const melhor = [...g].sort((a, b) => resto(b.title).length - resto(a.title).length || pos.get(a) - pos.get(b))[0];
    const t0 = melhor.title.replace(/\s*\(\s*\d+\s*\)\s*$/, '').replace(/(\S)\s*(?:[-–:]\s*)?(canto|voz|melodia|piano|acompanhamento)\s*$/i, '$1');
    const j = juntarPartes(g.map(pc => pc.text.replace(/^\s*@title\b.*$/m, `@title ${t0}`)), { fallbackTitle: t0 });
    const pages = [...new Set(g.map(pc => pc.pages).filter(Boolean))].join(', ');
    return { ...(j[0] || g[0]), title: t0, pages: pages || j[0]?.pages, membros: g.map(pc => pc.title) };
  });
}
export function juntarPartes(textos, { fallbackTitle = 'Sem título' } = {}) {
  const arquivos = textos.map(t => splitPieces(t, { fallbackTitle })).filter(a => a.length);
  if (!arquivos.length) return [];
  const umaCada = arquivos.every(a => a.length === 1);
  const base = arquivos[0].map(p => ({ ...p, extras: [] }));
  for (const pcs of arquivos.slice(1)) for (const pc of pcs) {
    const alvo = umaCada ? base[0] : base.find(b => mesmaMusica(b.title, pc.title));
    if (alvo) alvo.extras.push(pc); else base.push({ ...pc, extras: [] });
  }
  const semCabecalho = t => t.split('\n').filter(l => !/^\s*@(title|composer|pages|tempo|time|key|instrumentation)\b/i.test(l)).join('\n');
  return base.map(b => b.extras.length ? splitPieces([b.text, ...b.extras.map(x => '@compasso 1\n' + semCabecalho(x.text))].join('\n'), { fallbackTitle: b.title })[0] : { title: b.title, pages: b.pages, text: b.text });
}
// Transcrições página a página (navegador) → peças; a página 1 do lote é firstPage
export function mergePageChunks(chunks, { firstPage = 1, ...opts } = {}) {
  return assemble(chunks.map((text, i) => ({ text, page: firstPage + i })), opts);
}

// Resumo para a lista de músicas: duração, compassos, contorno da melodia (forma de onda) e cores da capa
export function summarize(score, errors = []) {
  const tempo = score.tempo || 96;
  const len = score.length || 0;
  const part = score.parts.find(p => p.notes.length) || { notes: [] };
  const N = 48, bins = new Array(N).fill(null);
  if (len > 0) for (const n of part.notes) {
    const a = Math.max(0, Math.floor(n.start / len * N)), b = Math.min(N - 1, Math.floor((n.start + n.dur - 1e-6) / len * N));
    for (let i = a; i <= b; i++) bins[i] = bins[i] == null ? n.midi : Math.max(bins[i], n.midi);
  }
  const vals = bins.filter(v => v != null);
  const lo = vals.length ? Math.min(...vals) : 0, hi = vals.length ? Math.max(...vals) : 0;
  const contour = bins.map(v => v == null ? 0 : +(0.25 + 0.75 * (hi > lo ? (v - lo) / (hi - lo) : 0.5)).toFixed(2));
  const w = new Array(12).fill(0);
  for (const p of score.parts) for (const n of p.notes) w[((n.midi % 12) + 12) % 12] += n.dur;
  const pcs = w.map((v, i) => [v, i]).filter(x => x[0] > 0).sort((a, b) => b[0] - a[0]).slice(0, 3).map(x => x[1]);
  return {
    secs: Math.round(len / (tempo / 60)), measures: score.measures || 0, tempo: Math.round(tempo),
    time: `${score.timeSig[0]}/${score.timeSig[1]}`, key: score.keyFifths || 0, parts: score.parts.map(p => p.name),
    notes: score.parts.reduce((s, p) => s + p.notes.length, 0), contour, pcs, errors: errors.length,
    ...(() => { const f = detectarFormacao(score); return { formacao: f.texto, claves: f.pautas.map(x => x.clave), sugerido: f.sugerido }; })()
  };
}

// ---------- Formação (para que instrumento a partitura foi escrita) ----------
const norm = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const mediana = notes => { if (!notes.length) return 60; const a = notes.map(n => n.midi).sort((x, y) => x - y); return a[a.length >> 1]; };
const VOZ = /\b(canto|voz|vocal|soprano|contralto|alto|tenor|baixo|bass|coro|coral)\b/;
const PIANO = /\b(mao|md|me|piano|teclado|orgao|direita|esquerda|rh|lh)\b/;
/** Formação da partitura: claves de cada pauta (dita pela leitura ou deduzida das alturas), texto ("Canto e piano") e instrumento sugerido. */
export function detectarFormacao(score) {
  const ps = score.parts.filter(p => p.notes.length);
  const pautas = ps.map(p => ({ nome: p.name, clave: p.clef || (mediana(p.notes) < 57 ? 'F' : 'G') }));
  const nomes = ps.map(p => norm(p.name));
  const ehPiano = nomes.map(n => PIANO.test(n)), ehVoz = nomes.map((n, i) => !ehPiano[i] && VOZ.test(n));
  let texto = score.instrumentation || '', sugerido = null;
  const satb = nomes.length === 4 && ['soprano', 'contralto|alto', 'tenor', 'baixo|bass'].every((r, i) => new RegExp(`^(${r}|${r[0]})\\b`).test(nomes[i]));
  const nPiano = ehPiano.filter(Boolean).length, nVoz = ehVoz.filter(Boolean).length;
  const gf = pautas.length === 2 && pautas[0].clave === 'G' && pautas[1].clave === 'F';
  if (satb) { texto ||= 'Coral SATB'; sugerido = 'voice'; }
  else if (nVoz && (nPiano || gf)) { texto ||= 'Canto e piano'; sugerido = 'piano'; }
  else if (nPiano || (gf && !nVoz)) { texto ||= 'Piano'; sugerido = 'piano'; }
  else if (ps.length === 1) { texto ||= nVoz ? 'Canto' : 'Melodia'; sugerido = nVoz ? 'voice' : null; }
  else texto ||= ps.map(p => p.name).join(', ');
  if (score.instrumentation) { const f = norm(score.instrumentation); sugerido = /piano|teclado|orgao/.test(f) ? 'piano' : /coral|coro|satb|canto|voz/.test(f) ? 'voice' : sugerido; }
  return { texto, pautas, sugerido };
}

// ---------- Adaptação para um instrumento ----------
// Linha do baixo: a nota mais grave de cada ataque, sem sobreposição
export function bassLine(part, shift = 0) {
  const out = [];
  let last = null;
  for (const n of part.notes) {
    if (last && Math.abs(last.start - n.start) < 1e-6) { if (n.midi + shift < last.midi) last.midi = n.midi + shift; continue; }
    last = { midi: n.midi + shift, start: n.start, dur: n.dur, measure: n.measure, lyric: n.lyric };
    out.push(last);
  }
  for (let i = 0; i < out.length - 1; i++) out[i].dur = Math.min(out[i].dur, out[i + 1].start - out[i].start);
  return out;
}
const PC_FIFTHS = { 0: 0, 7: 1, 2: 2, 9: 3, 4: 4, 11: 5, 6: 6, 1: -5, 8: -4, 3: -3, 10: -2, 5: -1 };
export function transposeKey(fifths, semis) {
  const pc = (((fifths * 7) % 12) + 12 + semis) % 12;
  const f = PC_FIFTHS[((pc % 12) + 12) % 12];
  return f === 6 && fifths < 0 ? -6 : f;
}
/** Parte de onde sai a melodia: canto/voz, senão a pauta mais aguda em clave de sol. */
export function parteDaMelodia(score) {
  const ps = score.parts.filter(p => p.notes.length);
  const voz = ps.find(p => /\b(canto|voz|vocal|melodia|soprano)\b/.test(norm(p.name)));
  if (voz) return voz;
  return [...ps].sort((a, b) => mediana(b.notes) - mediana(a.notes))[0] || score.parts[0];
}
/**
 * Adapta a partitura para um instrumento ({ id, nome, lo, hi, comfort, poly }).
 * fonte: 'melodia' (voz de cima) | 'baixo' (voz mais grave) | 'todas' (instrumento polifônico) | índice da parte.
 * transpor: 'auto' (escolhe a transposição que cabe melhor; prefere a tonalidade original) | 'oitava' | nº de semitons.
 * Devolve { score, semitons, fora, extensao }.
 */
export function adaptar(score, inst, { fonte = inst.poly ? 'todas' : 'melodia', transpor = 'auto' } = {}) {
  const ps = score.parts.filter(p => p.notes.length);
  let linhas;
  if (fonte === 'todas') linhas = ps.map(p => ({ name: p.name, clef: p.clef, notes: p.notes.map(n => ({ ...n })) }));
  else if (fonte === 'baixo') { const p = [...ps].sort((a, b) => mediana(a.notes) - mediana(b.notes))[0]; linhas = [{ notes: bassLine(p) }]; }
  else if (typeof fonte === 'number' && score.parts[fonte]) linhas = [{ notes: melodyLine(score.parts[fonte]) }];
  else linhas = [{ notes: melodyLine(parteDaMelodia(score)) }];
  const todas = linhas.flatMap(l => l.notes);
  const fora = sh => todas.filter(n => n.midi + sh < inst.lo || n.midi + sh > inst.hi).length;
  // instrumento polifônico com todas as pautas (piano → piano): a partitura fica na oitava escrita
  const comOitava = fonte === 'todas' ? (s => s) : s => { let lo = 127, hi = 0; for (const n of todas) { lo = Math.min(lo, n.midi + s); hi = Math.max(hi, n.midi + s); } return s + octaveFit([lo, hi], inst); };
  let semitons;
  if (typeof transpor === 'number') semitons = comOitava(transpor);
  else if (transpor === 'oitava') semitons = comOitava(0);
  else {
    let best = null;
    for (let s = -6; s <= 6; s++) {
      const sh = comOitava(s), k = transposeKey(score.keyFifths || 0, s);
      const custo = fora(sh) * 100 + (s === 0 ? 0 : 3 + Math.abs(s) * 0.5) + Math.abs(k) * 0.3;
      if (!best || custo < best.custo) best = { custo, sh };
    }
    semitons = best.sh;
  }
  const semisTom = ((semitons % 12) + 12) % 12;
  const nome = inst.nome || inst.id;
  const parts = linhas.map((l, i) => ({
    name: linhas.length > 1 ? l.name : nome, clef: linhas.length > 1 ? l.clef : (inst.clef || 'G'),
    notes: l.notes.map(n => ({ midi: n.midi + semitons, start: n.start, dur: n.dur, measure: n.measure, ...(n.lyric ? { lyric: n.lyric } : {}) })),
    length: score.length, measureStarts: score.measureStarts
  }));
  const novo = finalizeScore({
    title: `${score.title} (${nome})`, composer: score.composer, pages: score.pages, tempo: score.tempo, timeSig: score.timeSig.slice(),
    keyFifths: transposeKey(score.keyFifths || 0, semisTom > 6 ? semisTom - 12 : semisTom), instrumentation: nome, instrument: inst.id, parts
  });
  const ns = parts.flatMap(p => p.notes);
  return { score: novo, semitons, fora: fora(semitons), extensao: ns.length ? [Math.min(...ns.map(n => n.midi)), Math.max(...ns.map(n => n.midi))] : null };
}

// ---------- Fusão em modo concerto: várias músicas viram uma partitura com várias partes/instrumentos ----------
/**
 * itens: [{ score, rotulo?, instrumento? }] na ordem das partes (instrumento: id que vale para todas as pautas da música). Cada parte guarda o instrumento (@instrument da parte ou da música).
 * Usa compasso, andamento e tonalidade da primeira; a grade de compassos é a da mais longa.
 * Devolve { score, avisos: [{ tipo: 'compasso'|'andamento'|'tom'|'tamanho', titulo }] }.
 */
export function fundir(itens, { titulo } = {}) {
  const validos = itens.filter(x => x.score?.parts.some(p => p.notes.length));
  if (validos.length < 2) throw new Error('Escolha pelo menos duas músicas com notas.');
  const base = validos[0].score, avisos = [];
  const mesmo = (a, b) => a.timeSig[0] === b.timeSig[0] && a.timeSig[1] === b.timeSig[1];
  for (const { score: sc } of validos.slice(1)) {
    if (!mesmo(sc, base)) avisos.push({ tipo: 'compasso', titulo: sc.title });
    if (Math.abs(sc.tempo - base.tempo) > base.tempo * 0.05) avisos.push({ tipo: 'andamento', titulo: sc.title });
    if ((sc.keyFifths || 0) !== (base.keyFifths || 0)) avisos.push({ tipo: 'tom', titulo: sc.title });
    if (sc.measures !== base.measures) avisos.push({ tipo: 'tamanho', titulo: sc.title });
  }
  const ref = validos.filter(x => mesmo(x.score, base)).sort((a, b) => b.score.measures - a.score.measures)[0].score;
  const nomes = new Set(), parts = [];
  for (const { score: sc, rotulo, instrumento } of validos) {
    const ps = sc.parts.filter(p => p.notes.length);
    const r = rotulo || sc.instrumentation || sc.title;
    for (const p of ps) {
      let nome = ps.length === 1 ? r : `${r} · ${p.name}`;
      for (let k = 2; nomes.has(nome); k++) nome = `${ps.length === 1 ? r : `${r} · ${p.name}`} (${k})`;
      nomes.add(nome);
      parts.push({ name: nome, clef: p.clef, instrument: instrumento || p.instrument || sc.instrument || null, notes: p.notes.map(n => ({ ...n, measure: undefined })), length: sc.length });
    }
  }
  const len = Math.max(...validos.map(x => x.score.length));
  const ms = ref.measureStarts.slice(), mLen = base.timeSig[0] * 4 / base.timeSig[1];
  while (ms.length && ms[ms.length - 1] + mLen < len - 1e-6) ms.push(ms[ms.length - 1] + mLen);
  parts.forEach(p => { p.measureStarts = ms; p.length = len; });
  const rotulos = [...new Set(validos.map(x => x.rotulo || x.score.instrumentation || x.score.title))];
  const score = finalizeScore({
    title: titulo || `${base.title.replace(/\s*\([^)]*\)\s*$/, '')} (concerto)`, composer: base.composer, pages: base.pages, tempo: base.tempo,
    timeSig: base.timeSig.slice(), keyFifths: base.keyFifths || 0, instrumentation: `Concerto: ${rotulos.join(', ')}`, parts
  });
  score.length = len;
  return { score, avisos };
}

// ---------- Verificação da transcrição: pontos suspeitos de ritmo, harmonia e oitava, com correções ----------
// Trabalha sobre o TEXTO (linha e coluna de cada token), para corrigir só o trecho apontado, sem reescrever o resto.
export function tokensDoTexto(text) {
  const linhas = String(text || '').split('\n');
  const r = { keyFifths: 0, timeSig: [4, 4], parts: [] };
  let part = null;
  linhas.forEach((raw, li) => {
    const semComentario = raw.replace(/\/\/.*$/, '');
    const t = semComentario.trim();
    if (!t) return;
    if (t.startsWith('@')) {
      const sp = t.indexOf(' '), key = (sp < 0 ? t.slice(1) : t.slice(1, sp)).toLowerCase(), val = sp < 0 ? '' : t.slice(sp + 1).trim();
      if (key === 'part') { part = { name: val || `Parte ${r.parts.length + 1}`, clef: null, measures: [] }; r.parts.push(part); }
      else if (key === 'clef' && part) part.clef = normClef(val);
      else if (key === 'key') r.keyFifths = parseInt(val, 10) || 0;
      else if (key === 'time') { const [a, b] = val.split('/').map(Number); if (a > 0 && b > 0) r.timeSig = [a, b]; }
      return;
    }
    if (!part) { part = { name: 'Melodia', clef: null, measures: [] }; r.parts.push(part); }
    let col = 0;
    for (const seg of semComentario.split('|')) {
      const tokens = [];
      for (const m of seg.matchAll(/\S+/g)) {
        const rawTok = m[0];
        let body = rawTok, sufixo = '';
        const us = body.indexOf('_'); if (us >= 0) { sufixo = body.slice(us); body = body.slice(0, us); }
        let tie = false; if (body.endsWith('~')) { tie = true; body = body.slice(0, -1); }
        const [pp, dc] = body.split(':');
        const dur = parseDur(dc);
        const rest = pp.toLowerCase() === 'r';
        const pitches = rest ? [] : pp.split('+').map(parsePitch);
        tokens.push({ raw: rawTok, line: li, col: col + m.index, len: rawTok.length, pp, dur, tie, sufixo, rest, pitches, ok: dur != null && !pitches.some(p => p == null) });
      }
      if (tokens.length) {
        let local = 0; for (const tk of tokens) { tk.local = local; local += tk.dur || 0; }
        part.measures.push({ tokens, soma: local });
      }
      col += seg.length + 1;
    }
  });
  return r;
}
const nomeNota = (m, kf) => (kf < 0 ? flatName : sharpName)(m);
function refazToken(tk, { pp = tk.pp, dur = tk.dur } = {}) { return `${pp}${Math.abs(dur - 1) < 1e-6 && !tk.raw.includes(':') ? '' : ':' + durCode(dur)}${tk.tie ? '~' : ''}${tk.sufixo}`; }
const edicaoToken = (tk, novo) => ({ line: tk.line, col: tk.col, len: tk.len, novo });
/** Aplica edições { line, col, len, novo } (de diagnosticar) ao texto. */
export function aplicarEdicoes(text, edicoes) {
  const ls = String(text).split('\n');
  for (const e of [...edicoes].sort((a, b) => b.line - a.line || b.col - a.col)) { const l = ls[e.line] ?? ''; ls[e.line] = l.slice(0, e.col) + e.novo + l.slice(e.col + e.len); }
  return ls.join('\n');
}
const NOMES_PT = ['Dó', 'Dó♯', 'Ré', 'Mi♭', 'Mi', 'Fá', 'Fá♯', 'Sol', 'Sol♯', 'Lá', 'Si♭', 'Si'];
const NOMES_PT_B = ['Dó', 'Ré♭', 'Ré', 'Mi♭', 'Mi', 'Fá', 'Sol♭', 'Sol', 'Lá♭', 'Lá', 'Si♭', 'Si'];
// grafia do próprio texto ("C#5" → "Dó♯5")
const LETRA_PT = { C: 'Dó', D: 'Ré', E: 'Mi', F: 'Fá', G: 'Sol', A: 'Lá', B: 'Si' };
const grafiaPT = txt => { const m = /^([A-Ga-g])(##|bb|#|b|n|♯|♭)?(-?\d)$/.exec(String(txt).trim()); return m ? LETRA_PT[m[1].toUpperCase()] + ({ '#': '♯', '♯': '♯', '##': '𝄪', b: '♭', '♭': '♭', bb: '𝄫' }[m[2]] || '') + m[3] : txt; };
export const notaPT = (m, kf = 0) => (kf < 0 ? NOMES_PT_B : NOMES_PT)[((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const DUR_PT = [[4, 'semibreve'], [3, 'mínima pontuada'], [2, 'mínima'], [1.5, 'semínima pontuada'], [1, 'semínima'], [0.75, 'colcheia pontuada'], [0.5, 'colcheia'], [0.25, 'semicolcheia']];
export const duracaoPT = d => (DUR_PT.find(([v]) => Math.abs(v - d) < 1e-3) || [0, `${+d.toFixed(3)} tempos`])[1];

/**
 * Pontos passíveis de correção: [{ id, tipo: 'ritmo'|'dissonancia'|'harmonia'|'fora_do_tom'|'oitava', compasso, parte, parteIdx, tokenIdx, msg, opcoes: [{ rotulo, edicoes }] }].
 * Heurísticas (não é uma verdade musical): ritmo = soma do compasso diferente da fórmula; harmonia = nota fora do campo do tom
 * ou em choque de 2ª menor/7ª maior com o que soa junto, quando um vizinho (±1–2 semitons) encaixa claramente melhor;
 * oitava = salto isolado de mais de uma oitava.
 */
export function diagnosticar(text, { max = 200 } = {}) {
  const tx = tokensDoTexto(text);
  const kf = tx.keyFifths, mLen = tx.timeSig[0] * 4 / tx.timeSig[1];
  const out = [];
  const nMed = Math.max(0, ...tx.parts.map(p => p.measures.length));
  const pick = Math.min(mLen, Math.max(0, ...tx.parts.map(p => p.measures[0]?.soma || 0)) || mLen);
  const inicio = c => c === 1 ? 0 : pick + (c - 2) * mLen;
  // 1) ritmo
  tx.parts.forEach((p, pi) => p.measures.forEach((m, mi) => {
    const c = mi + 1, d = +(m.soma - mLen).toFixed(4);
    if (Math.abs(d) < 1e-3 || (d < 0 && (c === 1 || c === p.measures.length))) return;
    if (m.tokens.some(tk => !tk.ok)) return; // erro de leitura do token: aparece no editor
    const toks = m.tokens, ult = toks.length - 1, ultNota = toks.map((tk, i) => [tk, i]).reverse().find(([tk]) => !tk.rest);
    const op = [];
    const notas = tk => tk.pp.split('+').map(grafiaPT).join('+');
    const nomeTk = tk => tk.rest ? 'a pausa' : tk.pitches.length > 1 ? `o acorde ${notas(tk)}` : notas(tk);
    const em = tk => tk.rest ? 'na pausa' : tk.pitches.length > 1 ? `no acorde ${notas(tk)}` : `em ${notas(tk)}`;
    const de = tk => tk.rest ? 'da pausa' : tk.pitches.length > 1 ? `do acorde ${notas(tk)}` : `de ${notas(tk)}`;
    const Mai = x => x.charAt(0).toUpperCase() + x.slice(1);
    if (d < 0) {
      const f = -d;
      toks.forEach((tk, i) => { if (op.length < 2 && Math.abs(tk.dur * 0.5 - f) < 1e-3 && DUR_CODES.some(([v]) => Math.abs(v - tk.dur * 1.5) < 1e-3)) op.push({ rotulo: `Pôr ponto ${em(tk)} (${duracaoPT(tk.dur)} → ${duracaoPT(tk.dur * 1.5)})`, edicoes: [edicaoToken(tk, refazToken(tk, { dur: tk.dur * 1.5 }))] }); });
      if (ultNota && DUR_CODES.some(([v]) => Math.abs(v - (ultNota[0].dur + f)) < 1e-3)) op.push({ rotulo: `Prolongar ${nomeTk(ultNota[0])} (${duracaoPT(ultNota[0].dur)} → ${duracaoPT(ultNota[0].dur + f)})`, edicoes: [edicaoToken(ultNota[0], refazToken(ultNota[0], { dur: ultNota[0].dur + f }))] });
      const last = toks[ult];
      op.push({ rotulo: `Completar com pausa (${splitDur(f).map(duracaoPT).join(' + ')})`, edicoes: [edicaoToken(last, last.raw + ' ' + splitDur(f).map(v => 'r:' + durCode(v)).join(' '))] });
    } else {
      toks.forEach((tk, i) => {
        if (op.length >= 2) return;
        if (Math.abs(tk.dur / 3 - d) < 1e-3 && DUR_CODES.some(([v]) => Math.abs(v - tk.dur * 2 / 3) < 1e-3) && /\.$/.test(durCode(tk.dur))) op.push({ rotulo: `Tirar o ponto ${de(tk)} (${duracaoPT(tk.dur)} → ${duracaoPT(tk.dur * 2 / 3)})`, edicoes: [edicaoToken(tk, refazToken(tk, { dur: tk.dur * 2 / 3 }))] });
        else if (Math.abs(tk.dur / 2 - d) < 1e-3 && DUR_CODES.some(([v]) => Math.abs(v - tk.dur / 2) < 1e-3)) op.push({ rotulo: `${Mai(nomeTk(tk))} com a metade da duração (${duracaoPT(tk.dur)} → ${duracaoPT(tk.dur / 2)})`, edicoes: [edicaoToken(tk, refazToken(tk, { dur: tk.dur / 2 }))] });
      });
      const last = toks[ult];
      if (last.dur - d > 1e-3 && DUR_CODES.some(([v]) => Math.abs(v - (last.dur - d)) < 1e-3)) op.push({ rotulo: `Encurtar ${nomeTk(last)} (${duracaoPT(last.dur)} → ${duracaoPT(last.dur - d)})`, edicoes: [edicaoToken(last, refazToken(last, { dur: last.dur - d }))] });
    }
    const falta = d < 0;
    out.push({ tipo: 'ritmo', compasso: c, parte: p.name, parteIdx: pi, tokenIdx: falta ? ult : -1, msg: `A soma das durações é ${+m.soma.toFixed(3)} tempos, mas o compasso ${tx.timeSig[0]}/${tx.timeSig[1]} pede ${mLen}: ${falta ? `faltam ${+(-d).toFixed(3)}` : `sobram ${+d.toFixed(3)}`}.`, opcoes: op.slice(0, 3) });
  }));
  // eventos com tempo absoluto (pela grade de compassos, para comparar as partes mesmo com ritmo errado)
  const ev = [];
  tx.parts.forEach((p, pi) => p.measures.forEach((m, mi) => m.tokens.forEach((tk, ti) => {
    if (!tk.ok || tk.rest) return;
    tk.pitches.forEach((midi, k) => ev.push({ pi, mi, ti, k, tk, midi, t: inicio(mi + 1) + tk.local, dur: tk.dur, forte: Math.abs(tk.local - Math.round(tk.local)) < 1e-6 }));
  })));
  const tonica = ((kf * 7) % 12 + 12) % 12;
  const escala = new Set([0, 2, 4, 5, 7, 9, 11].map(x => (tonica + x) % 12));
  escala.add((tonica + 8) % 12); // sensível da relativa menor (menor harmônica)
  const soando = e => ev.filter(o => o !== e && o.t <= e.t + 1e-6 && o.t + o.dur > e.t + 1e-6 && Math.min(o.t + o.dur, e.t + e.dur) - e.t >= 0.5 - 1e-6);
  const choques = (m, outros) => outros.filter(o => [1, 11].includes(((m - o.midi) % 12 + 12) % 12)).length;
  const consonancias = (m, outros) => outros.filter(o => [0, 3, 4, 7, 8, 9].includes(((m - o.midi) % 12 + 12) % 12)).length;
  // a nota forma, com o que soa junto, um acorde conhecido (maior, menor, com sétima, diminuto)?
  const MOLDES = [[0, 4, 7], [0, 3, 7], [0, 4, 7, 10], [0, 3, 7, 10], [0, 4, 7, 11], [0, 3, 6], [0, 3, 6, 9], [0, 3, 6, 10]];
  const acorde = (m, outros) => { const pcs = new Set([m, ...outros.map(o => o.midi)].map(x => ((x % 12) + 12) % 12)); for (let r = 0; r < 12; r++) for (const md of MOLDES) { const al = new Set(md.map(x => (x + r) % 12)); if ([...pcs].every(x => al.has(x))) return true; } return false; };
  const nota = (m, outros, orig) => (escala.has(((m % 12) + 12) % 12) ? 3 : 0) - 4 * choques(m, outros) + consonancias(m, outros) + (outros.length >= 2 && acorde(m, outros) ? 4 : 0) - 0.5 * Math.abs(m - orig);
  const vistos = new Set();
  for (const e of ev) {
    if (e.dur < 0.5 - 1e-6) continue; // notas de passagem curtas: deixa como está
    const outros = soando(e);
    if (!outros.length && escala.has(((e.midi % 12) + 12) % 12)) continue;
    const base = nota(e.midi, outros, e.midi);
    const cands = [-2, -1, 1, 2].map(d => e.midi + d).map(m => ({ m, s: nota(m, outros, e.midi) })).sort((a, b) => b.s - a.s);
    const best = cands[0], ch = choques(e.midi, outros), dentro = escala.has(((e.midi % 12) + 12) % 12);
    // num choque entre uma nota do tom e outra fora dele, a suspeita é só a de fora
    if (ch && dentro && outros.filter(o => [1, 11].includes(((e.midi - o.midi) % 12 + 12) % 12)).every(o => !escala.has(((o.midi % 12) + 12) % 12))) continue;
    // nota da escala com choque só conta quando atacada junto com o outro som (2ª menor simultânea num hino é quase sempre erro de leitura)
    const choqueSimultaneo = outros.some(o => Math.abs(o.t - e.t) < 1e-6 && [1, 11].includes(((e.midi - o.midi) % 12 + 12) % 12) && o.dur >= 1 - 1e-6);
    // fora de acorde: atacada junto com pelo menos duas outras notas, não forma acorde, e um vizinho forma
    const foraDeAcorde = outros.filter(o => Math.abs(o.t - e.t) < 1e-6).length >= 2 && !acorde(e.midi, outros) && acorde(best.m, outros);
    if (best.s - base < 3 || (dentro && !choqueSimultaneo && !foraDeAcorde) || (!e.forte && e.dur < 1 - 1e-6 && !ch)) continue;
    const chave = `${e.pi}|${e.mi}|${e.ti}`; if (vistos.has(chave)) continue; vistos.add(chave);
    const tk = e.tk, partesPP = tk.pp.split('+'), orig = grafiaPT(partesPP[e.k]);
    const op = cands.filter(c => c.s - base >= 3 && escala.has(((c.m % 12) + 12) % 12)).slice(0, 2).map(c => {
      const novoPP = partesPP.map((x, k) => k === e.k ? nomeNota(c.m, kf) : x).join('+');
      return { rotulo: `Trocar ${orig} por ${notaPT(c.m, kf)}`, edicoes: [edicaoToken(tk, refazToken(tk, { pp: novoPP }))] };
    });
    if (!op.length) continue;
    const com = outros.filter(o => [1, 11].includes(((e.midi - o.midi) % 12 + 12) % 12)).map(o => grafiaPT(o.tk.pp.split('+')[o.k]));
    out.push({
      tipo: ch ? 'dissonancia' : dentro ? 'harmonia' : 'fora_do_tom', compasso: e.mi + 1, parte: tx.parts[e.pi].name, parteIdx: e.pi, tokenIdx: e.ti,
      msg: ch ? `${orig} forma dissonância forte (2ª menor/7ª maior) com ${[...new Set(com)].join(', ')}${dentro ? '' : ' e está fora do tom'}.`
        : dentro ? `${orig} não forma acorde com o que soa junto (${[...new Set(outros.map(o => grafiaPT(o.tk.pp.split('+')[o.k])))].join(', ')}).`
        : `${orig} está fora do campo harmônico do tom e não combina com o que soa junto.`,
      opcoes: op
    });
  }
  // oitava: salto isolado de mais de uma oitava (nota lida na linha errada)
  tx.parts.forEach((p, pi) => {
    const seq = p.measures.flatMap((m, mi) => m.tokens.map((tk, ti) => ({ tk, mi, ti }))).filter(x => x.tk.ok && x.tk.pitches.length === 1);
    for (let i = 1; i < seq.length - 1; i++) {
      const a = seq[i - 1].tk.pitches[0], b = seq[i].tk.pitches[0], c = seq[i + 1].tk.pitches[0];
      if (Math.abs(b - a) >= 12 && Math.abs(b - c) >= 12 && Math.abs(a - c) <= 7 && Math.sign(b - a) === Math.sign(b - c)) {
        const nv = b + (b > a ? -12 : 12), tk = seq[i].tk;
        if (vistos.has(`${pi}|${seq[i].mi}|${seq[i].ti}`)) continue;
        out.push({ tipo: 'oitava', compasso: seq[i].mi + 1, parte: p.name, parteIdx: pi, tokenIdx: seq[i].ti, msg: `${grafiaPT(tk.pp)} salta mais de uma oitava em relação às notas vizinhas (${grafiaPT(seq[i - 1].tk.pp)}, ${grafiaPT(seq[i + 1].tk.pp)}).`, opcoes: [{ rotulo: `Trocar por ${notaPT(nv, kf)} (uma oitava ${b > a ? 'abaixo' : 'acima'})`, edicoes: [edicaoToken(tk, refazToken(tk, { pp: nomeNota(nv, kf) }))] }] });
      }
    }
  });
  // a mesma edição oferecida por dois caminhos aparece uma vez só
  for (const x of out) { const vistas = new Set(); x.opcoes = x.opcoes.filter(o => { const k = JSON.stringify(o.edicoes); if (vistas.has(k)) return false; vistas.add(k); return true; }); }
  out.sort((a, b) => a.compasso - b.compasso || a.parteIdx - b.parteIdx);
  return out.slice(0, max).map((x, i) => ({ ...x, id: `${x.tipo}-${x.parteIdx}-${x.compasso}-${x.tokenIdx}-${i}` }));
}
