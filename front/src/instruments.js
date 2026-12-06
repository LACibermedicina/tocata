// Tocata — instrumentos, extensões, transposição e tabelas de dedilhado
// Alturas em MIDI (altura real/soando). Instrumentos transpositores: escrita = real - transp.
export const INSTRUMENTS = {
  piano: { id: 'piano', family: 'teclado', name: { pt: 'Piano / teclado', en: 'Piano / keyboard', es: 'Piano / teclado', it: 'Pianoforte / tastiera', fr: 'Piano / clavier' }, lo: 48, hi: 84, transp: 0, voice: 'piano', view: 'piano', poly: true },
  recorder: { id: 'recorder', family: 'sopro', name: { pt: 'Flauta doce soprano', en: 'Soprano recorder', es: 'Flauta dulce soprano', it: 'Flauto dolce soprano', fr: 'Flûte à bec soprano' }, lo: 72, hi: 98, transp: 12, voice: 'recorder', view: 'recorder', comfort: 0.22 },
  flute: { id: 'flute', family: 'sopro', name: { pt: 'Flauta transversal', en: 'Flute', es: 'Flauta traversa', it: 'Flauto traverso', fr: 'Flûte traversière' }, lo: 60, hi: 93, transp: 0, voice: 'flute', view: 'flute', comfort: 0.35 },
  altosax: { id: 'altosax', family: 'sopro', name: { pt: 'Saxofone alto (Mi♭)', en: 'Alto sax (E♭)', es: 'Saxofón alto (Mi♭)', it: 'Sax contralto (Mi♭)', fr: 'Saxophone alto (Mi♭)' }, lo: 49, hi: 80, transp: -9, voice: 'sax', view: 'sax' },
  tenorsax: { id: 'tenorsax', family: 'sopro', name: { pt: 'Saxofone tenor (Si♭)', en: 'Tenor sax (B♭)', es: 'Saxofón tenor (Si♭)', it: 'Sax tenore (Si♭)', fr: 'Saxophone ténor (Si♭)' }, lo: 44, hi: 75, transp: -14, voice: 'sax', view: 'sax' },
  clarinet: { id: 'clarinet', family: 'sopro', name: { pt: 'Clarinete (Si♭)', en: 'Clarinet (B♭)', es: 'Clarinete (Si♭)', it: 'Clarinetto (Si♭)', fr: 'Clarinette (Si♭)' }, lo: 50, hi: 82, transp: -2, voice: 'clarinet', view: 'clarinet' },
  guitar: { id: 'guitar', family: 'cordas', name: { pt: 'Violão', en: 'Guitar', es: 'Guitarra', it: 'Chitarra', fr: 'Guitare' }, lo: 40, hi: 79, transp: 0, voice: 'guitar', view: 'frets', strings: [40, 45, 50, 55, 59, 64], frets: 15, stringNames: ['Mi', 'Lá', 'Ré', 'Sol', 'Si', 'Mi'] },
  ukulele: { id: 'ukulele', family: 'cordas', name: { pt: 'Ukulele', en: 'Ukulele', es: 'Ukelele', it: 'Ukulele', fr: 'Ukulélé' }, lo: 60, hi: 81, transp: 0, voice: 'ukulele', view: 'frets', strings: [67, 60, 64, 69], frets: 12, stringNames: ['Sol', 'Dó', 'Mi', 'Lá'] },
  violin: { id: 'violin', family: 'cordas', name: { pt: 'Violino', en: 'Violin', es: 'Violín', it: 'Violino', fr: 'Violon' }, lo: 55, hi: 88, transp: 0, voice: 'violin', view: 'violin', strings: [55, 62, 69, 76], stringNames: ['Sol', 'Ré', 'Lá', 'Mi'] },
  voice: { id: 'voice', family: 'voz', name: { pt: 'Voz', en: 'Voice', es: 'Voz', it: 'Voce', fr: 'Voix' }, lo: 48, hi: 79, transp: 0, voice: 'voice', view: 'voice' }
};
export const INSTRUMENT_ORDER = ['recorder', 'piano', 'flute', 'altosax', 'tenorsax', 'clarinet', 'guitar', 'ukulele', 'violin', 'voice'];

// ---------- Flauta doce soprano barroca (altura real) ----------
// [polegar, 1,2,3, 4,5, 6, 7]  0 aberto, 1 fechado, 2 meio (polegar beliscado / furo duplo meio)
const R = s => s.split('').map(Number);
export const RECORDER = {
  72: R('11111111'), 73: R('11111112'), 74: R('11111110'), 75: R('11111120'), 76: R('11111100'),
  77: R('11110111'), 78: R('11101100'), 79: R('11110000'), 80: R('11101120'), 81: R('11100000'),
  82: R('11011000'), 83: R('11000000'), 84: R('10100000'), 85: R('01100000'), 86: R('00100000'),
  87: R('00111110'), 88: R('21111100'), 89: R('21111010'), 90: R('21110100'), 91: R('21110000'),
  92: R('21101000'), 93: R('21100000'), 94: R('21110110'), 95: R('21101100'), 96: R('21001100'), 98: R('21011010')
};
export const RECORDER_HOLES = ['Polegar (atrás)', '1 · indicador E', '2 · médio E', '3 · anelar E', '4 · indicador D', '5 · médio D', '6 · anelar D', '7 · mínimo D'];

// ---------- Flauta transversal (Boehm simplificado, altura real) ----------
export const FLUTE_KEYS = ['Lth', 'L1', 'L2', 'L3', 'Gs', 'R1', 'R2', 'R3', 'Ds', 'Cs', 'C'];
export const FLUTE_KEY_NAMES = { Lth: 'Polegar E (Si)', L1: 'Indicador E', L2: 'Médio E', L3: 'Anelar E', Gs: 'Sol♯ (mínimo E)', R1: 'Indicador D', R2: 'Médio D', R3: 'Anelar D', Ds: 'Ré♯ (mínimo D)', Cs: 'Dó♯ grave (pé)', C: 'Dó grave (pé)' };
const F = s => s.split(' ').filter(Boolean);
const FL_LOW = {
  60: F('Lth L1 L2 L3 R1 R2 R3 C'), 61: F('Lth L1 L2 L3 R1 R2 R3 Cs'), 62: F('Lth L1 L2 L3 R1 R2 R3'), 63: F('Lth L1 L2 L3 R1 R2 R3 Ds'),
  64: F('Lth L1 L2 L3 R1 R2 Ds'), 65: F('Lth L1 L2 L3 R1 Ds'), 66: F('Lth L1 L2 L3 R3 Ds'), 67: F('Lth L1 L2 L3 Ds'),
  68: F('Lth L1 L2 L3 Gs Ds'), 69: F('Lth L1 L2 Ds'), 70: F('Lth L1 R1 Ds'), 71: F('Lth L1 Ds'), 72: F('L1 Ds'), 73: F('Ds')
};
export const FLUTE = { ...FL_LOW, 74: F('Lth L2 L3 R1 R2 R3'), 75: F('Lth L2 L3 R1 R2 R3 Ds') };
for (let m = 76; m <= 85; m++) FLUTE[m] = FL_LOW[m - 12];
Object.assign(FLUTE, { 86: F('Lth L1 L2 Ds'), 87: F('Lth L1 L2 L3 Gs R1 R2 R3 Ds'), 88: F('Lth L1 L2 R1 R2 Ds'), 89: F('Lth L1 L3 R1 Ds'), 90: F('Lth L1 L3 R3 Ds'), 91: F('Lth L2 L3 Ds'), 92: F('L2 L3 Gs Ds'), 93: F('Lth L1 L3 R1') });

// ---------- Saxofone (altura ESCRITA; alto e tenor usam a mesma digitação) ----------
export const SAX_KEYS = ['Oct', 'PalmD', 'PalmEb', 'PalmF', 'L1', 'Bis', 'L2', 'L3', 'Gs', 'LowCs', 'LowB', 'LowBb', 'R1', 'R2', 'R3', 'SideE', 'LowEb', 'LowC'];
export const SAX_KEY_NAMES = { Oct: 'Chave de oitava (polegar E)', PalmD: 'Palma Ré', PalmEb: 'Palma Mi♭', PalmF: 'Palma Fá', L1: 'Indicador E', Bis: 'Bis (Si♭)', L2: 'Médio E', L3: 'Anelar E', Gs: 'Sol♯ (mínimo E)', LowCs: 'Dó♯ grave', LowB: 'Si grave', LowBb: 'Si♭ grave', R1: 'Indicador D', R2: 'Médio D', R3: 'Anelar D', SideE: 'Lateral Mi agudo', LowEb: 'Mi♭ grave (mínimo D)', LowC: 'Dó grave (mínimo D)' };
const SX_LOW = {
  58: F('L1 L2 L3 LowBb R1 R2 R3'), 59: F('L1 L2 L3 LowB R1 R2 R3'), 60: F('L1 L2 L3 R1 R2 R3 LowC'), 61: F('L1 L2 L3 LowCs R1 R2 R3 LowC'),
  62: F('L1 L2 L3 R1 R2 R3'), 63: F('L1 L2 L3 R1 R2 R3 LowEb'), 64: F('L1 L2 L3 R1 R2'), 65: F('L1 L2 L3 R1'), 66: F('L1 L2 L3 R2'),
  67: F('L1 L2 L3'), 68: F('L1 L2 L3 Gs'), 69: F('L1 L2'), 70: F('L1 Bis'), 71: F('L1'), 72: F('L2'), 73: F('')
};
export const SAX = { ...SX_LOW };
for (let m = 74; m <= 85; m++) SAX[m] = ['Oct', ...SX_LOW[m - 12]];
Object.assign(SAX, { 86: F('Oct PalmD'), 87: F('Oct PalmD PalmEb'), 88: F('Oct PalmD PalmEb SideE'), 89: F('Oct PalmD PalmEb SideE PalmF') });

// ---------- Clarinete em Si♭ (altura ESCRITA) ----------
export const CLAR_KEYS = ['Reg', 'Th', 'A', 'Gs', 'L1', 'L2', 'L3', 'LE', 'LF', 'R1', 'R2', 'R3', 'RFs', 'RGs', 'Side'];
export const CLAR_KEY_NAMES = { Reg: 'Chave de registro', Th: 'Furo do polegar', A: 'Chave de Lá', Gs: 'Chave de Sol♯', L1: 'Indicador E', L2: 'Médio E', L3: 'Anelar E', LE: 'Mi/Si (mínimo E)', LF: 'Fá/Dó (mínimo E)', R1: 'Indicador D', R2: 'Médio D', R3: 'Anelar D', RFs: 'Fá♯/Dó♯ (mínimo D)', RGs: 'Sol♯/Ré♯ (mínimo D)', Side: 'Chave lateral' };
const CL_LOW = {
  52: F('Th L1 L2 L3 LE R1 R2 R3'), 53: F('Th L1 L2 L3 LF R1 R2 R3'), 54: F('Th L1 L2 L3 R1 R2 R3 RFs'), 55: F('Th L1 L2 L3 R1 R2 R3'),
  56: F('Th L1 L2 L3 R1 R2 R3 RGs'), 57: F('Th L1 L2 L3 R1 R2'), 58: F('Th L1 L2 L3 R2'), 59: F('Th L1 L2 L3 R1'), 60: F('Th L1 L2 L3'),
  61: F('Th L1 L2 L3 Side'), 62: F('Th L1 L2'), 63: F('Th L1 L2 Side'), 64: F('Th L1'), 65: F('Th'), 66: F('L1'), 67: F(''), 68: F('Gs'), 69: F('A'), 70: F('A Reg')
};
export const CLARINET = { ...CL_LOW };
for (let m = 71; m <= 84; m++) CLARINET[m] = ['Reg', ...(CL_LOW[m - 19] || [])];

// ---------- Cordas: escolha de corda/casa com menor deslocamento (Viterbi) ----------
export function fretPath(notes, inst) {
  const S = inst.strings, maxF = inst.frets || 7;
  const cands = notes.map(n => {
    const c = [];
    S.forEach((open, s) => { const f = n.midi - open; if (f >= 0 && f <= maxF) c.push({ s, f }); });
    return c.length ? c : [{ s: -1, f: -1 }];
  });
  const handOf = c => (c.f <= 0 ? null : Math.max(1, c.f - 1));
  const cost = [], back = [];
  cands.forEach((cs, i) => {
    cost[i] = []; back[i] = [];
    cs.forEach((c, j) => {
      const own = c.f < 0 ? 50 : c.f * 0.35 + (c.f === 0 ? -0.2 : 0);
      if (i === 0) { cost[i][j] = own; back[i][j] = -1; return; }
      let best = Infinity, bj = 0;
      cands[i - 1].forEach((p, k) => {
        const hp = handOf(p), hc = handOf(c);
        const move = hp == null || hc == null ? 0 : Math.max(0, Math.abs(hc - hp) - 1) * 1.6;
        const v = cost[i - 1][k] + move + Math.abs(c.s - p.s) * 0.15;
        if (v < best) { best = v; bj = k; }
      });
      cost[i][j] = best + own; back[i][j] = bj;
    });
  });
  const out = new Array(notes.length);
  if (!notes.length) return out;
  let j = cost[notes.length - 1].indexOf(Math.min(...cost[notes.length - 1]));
  for (let i = notes.length - 1; i >= 0; i--) { out[i] = cands[i][j]; j = back[i][j]; }
  // dedo: posição da mão = menor casa da janela
  let hand = 1;
  out.forEach(c => {
    if (c.f <= 0) { c.finger = 0; return; }
    if (c.f < hand || c.f > hand + 3) hand = Math.max(1, c.f - (c.f > hand + 3 ? 3 : 0));
    c.finger = Math.min(4, Math.max(1, c.f - hand + 1));
  });
  return out;
}

// Violino 1ª posição: corda mais aguda possível, dedo por semitons
export function violinPath(notes, inst) {
  const S = inst.strings;
  return notes.map(n => {
    let best = null;
    for (let s = S.length - 1; s >= 0; s--) {
      const off = n.midi - S[s];
      if (off >= 0 && off <= 7) { best = { s, f: off }; if (off <= 6) break; }
    }
    if (!best) {
      const s = n.midi < S[0] ? -1 : S.length - 1;
      return { s, f: s < 0 ? -1 : n.midi - S[S.length - 1], finger: s < 0 ? -1 : 4, outOfPosition: true };
    }
    best.finger = [0, 1, 1, 2, 2, 3, 3, 4][best.f];
    return best;
  });
}

// Piano mão direita: posição de 5 dedos que muda quando a nota sai da janela
const isBlack = m => [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);
export function pianoFingers(notes) {
  const whiteIdx = m => { const o = Math.floor(m / 12), pc = ((m % 12) + 12) % 12; return o * 7 + [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6][pc]; };
  let base = null;
  return notes.map((n, i) => {
    const w = whiteIdx(n.midi);
    if (base == null) {
      const look = notes.slice(i, i + 8).map(x => whiteIdx(x.midi));
      base = Math.max(Math.min(...look), Math.max(...look) - 4);
    }
    if (w < base || w > base + 4) {
      // nova posição: cobre a nota atual e o máximo das próximas
      const look = notes.slice(i, i + 6).map(x => whiteIdx(x.midi));
      const lo = Math.min(...look), hi = Math.max(...look);
      base = w < base ? Math.min(w, Math.max(lo, hi - 4)) : Math.max(w - 4, Math.min(lo, w));
      if (w < base) base = w;
      if (w > base + 4) base = w - 4;
    }
    let f = w - base + 1;
    if (isBlack(n.midi) && f === 1) f = 2;
    return { finger: Math.min(5, Math.max(1, f)) };
  });
}

// Dedilhado/posição para uma lista de notas (altura real) de um instrumento
export function fingeringFor(instId, notes) {
  const inst = INSTRUMENTS[instId];
  if (inst.view === 'frets') return fretPath(notes, inst);
  if (inst.view === 'violin') return violinPath(notes, inst);
  if (inst.view === 'piano') return pianoFingers(notes);
  return notes.map(n => windFingering(instId, n.midi));
}
export function windFingering(instId, midi) {
  const inst = INSTRUMENTS[instId];
  const written = midi - inst.transp;
  if (inst.view === 'recorder') { const h = RECORDER[midi]; return h ? { holes: h } : { missing: true }; }
  if (inst.view === 'flute') { const k = FLUTE[midi]; return k ? { keys: k } : { missing: true }; }
  if (inst.view === 'sax') { const k = SAX[written]; return k ? { keys: k, written } : { missing: true, written }; }
  if (inst.view === 'clarinet') { const k = CLARINET[written]; return k ? { keys: k, written } : { missing: true, written }; }
  return {};
}
export const fingeringTableSize = { recorder: Object.keys(RECORDER).length, flute: Object.keys(FLUTE).length, sax: Object.keys(SAX).length, clarinet: Object.keys(CLARINET).length };
