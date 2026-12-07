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

export function parseTocata(text) {
  const score = { title: 'Sem título', composer: '', tempo: 96, timeSig: [4, 4], keyFifths: 0, parts: [] };
  const errors = [];
  let part = null;
  const lines = String(text || '').replace(/\r/g, '').split('\n');
  let measureTexts = [];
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
      if (key === 'part') { flush(); part = { name: val || `Parte ${score.parts.length + 1}`, notes: [] }; score.parts.push(part); }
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
  out.push(`@tempo ${Math.round(score.tempo)}`, `@time ${score.timeSig[0]}/${score.timeSig[1]}`, `@key ${score.keyFifths}`);
  const ms = score.measureStarts;
  for (const p of score.parts) {
    out.push(`@part ${p.name}`);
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
const HEADER_ORDER = ['composer', 'pages', 'tempo', 'time', 'key'];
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
function assemble(chunks, { fallbackTitle = 'Sem título' } = {}) {
  const pieces = [];
  let cur = null;
  const novo = title => { cur = { title, header: new Map(), parts: new Map(), pages: new Set(), pagesAI: new Set(), pagesText: '' }; pieces.push(cur); };
  for (const { text, page } of chunks) {
    let part = null;
    for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
      const l = raw.replace(/\/\/.*$/, '').trim();
      if (!l || l.startsWith('```')) continue;
      if (l.startsWith('@')) {
        const sp = l.indexOf(' ');
        const key = (sp < 0 ? l.slice(1) : l.slice(1, sp)).toLowerCase();
        const val = sp < 0 ? '' : l.slice(sp + 1).trim();
        if (key === 'title') {
          if (!(cur && val && normTitle(val) === normTitle(cur.title))) novo(val);
          part = null;
          if (page) cur.pages.add(page);
          continue;
        }
        if (!cur) novo('');
        if (page) cur.pages.add(page);
        if (key === 'part') { part = val || 'Melodia'; if (!cur.parts.has(part)) cur.parts.set(part, []); continue; }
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
      if (!part) { part = [...cur.parts.keys()][0] || 'Melodia'; if (!cur.parts.has(part)) cur.parts.set(part, []); }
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
    notes: score.parts.reduce((s, p) => s + p.notes.length, 0), contour, pcs, errors: errors.length
  };
}
