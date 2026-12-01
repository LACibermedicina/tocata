// Tocata — importadores MusicXML (.musicxml/.xml/.mxl) e MIDI (.mid)
import { STEP_PC, finalizeScore } from './music.js';

// ---------- MusicXML ----------
export function parseMusicXML(xmlText) {
  const doc = new DOMParser().parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('MusicXML inválido');
  const root = doc.querySelector('score-partwise');
  if (!root) throw new Error('Só MusicXML "partwise" é suportado (exporte do MuseScore/Finale/Sibelius).');
  const txt = (el, sel) => el.querySelector(sel)?.textContent?.trim() || '';
  const score = { title: txt(doc, 'work > work-title') || txt(doc, 'movement-title') || 'Partitura importada', composer: txt(doc, 'identification creator[type="composer"]'), tempo: 96, timeSig: [4, 4], keyFifths: 0, parts: [] };
  const names = {};
  doc.querySelectorAll('part-list > score-part').forEach(sp => { names[sp.getAttribute('id')] = txt(sp, 'part-name') || sp.getAttribute('id'); });
  let tempoSet = false, firstPart = true;
  for (const pEl of root.querySelectorAll(':scope > part')) {
    const id = pEl.getAttribute('id');
    const staves = new Map();
    let divisions = 1, beat = 0, measLen = 4;
    const measureStarts = [];
    let mIdx = 0;
    const ties = new Map();
    for (const mEl of pEl.querySelectorAll(':scope > measure')) {
      mIdx++;
      measureStarts.push(beat);
      let cursor = 0, maxCursor = 0, lastStart = 0;
      for (const el of mEl.children) {
        const tag = el.tagName;
        if (tag === 'attributes') {
          const d = parseInt(txt(el, 'divisions'), 10); if (d > 0) divisions = d;
          const f = txt(el, 'key > fifths'); if (f !== '' && firstPart) score.keyFifths = parseInt(f, 10) || 0;
          const b = parseInt(txt(el, 'time > beats'), 10), bt = parseInt(txt(el, 'time > beat-type'), 10);
          if (b > 0 && bt > 0) { measLen = b * 4 / bt; if (firstPart && mIdx === 1) score.timeSig = [b, bt]; }
        } else if (tag === 'direction' || tag === 'sound') {
          const s = tag === 'sound' ? el : el.querySelector('sound');
          const t = s && parseFloat(s.getAttribute('tempo'));
          if (t > 0 && !tempoSet) { score.tempo = t; tempoSet = true; }
          const pm = el.querySelector('metronome per-minute');
          if (pm && !tempoSet) { const v = parseFloat(pm.textContent); if (v > 0) { score.tempo = v; tempoSet = true; } }
        } else if (tag === 'backup') {
          cursor -= (parseInt(txt(el, 'duration'), 10) || 0) / divisions;
        } else if (tag === 'forward') {
          cursor += (parseInt(txt(el, 'duration'), 10) || 0) / divisions;
          maxCursor = Math.max(maxCursor, cursor);
        } else if (tag === 'note') {
          const isChord = !!el.querySelector(':scope > chord');
          const isGrace = !!el.querySelector(':scope > grace');
          if (isGrace) continue;
          const dur = (parseInt(txt(el, ':scope > duration'), 10) || 0) / divisions;
          const start = isChord ? lastStart : cursor;
          const staff = parseInt(txt(el, ':scope > staff'), 10) || 1;
          if (!isChord) { lastStart = cursor; cursor += dur; maxCursor = Math.max(maxCursor, cursor); }
          if (el.querySelector(':scope > rest')) continue;
          const step = txt(el, 'pitch > step'), oct = parseInt(txt(el, 'pitch > octave'), 10), alter = parseFloat(txt(el, 'pitch > alter')) || 0;
          if (!step || isNaN(oct)) continue;
          const midi = (oct + 1) * 12 + STEP_PC[step] + Math.round(alter);
          const tieTypes = [...el.querySelectorAll(':scope > tie')].map(t => t.getAttribute('type'));
          const absStart = beat + start;
          if (!staves.has(staff)) staves.set(staff, []);
          const key = staff + ':' + midi;
          const prev = ties.get(key);
          if (tieTypes.includes('stop') && prev && Math.abs(prev.start + prev.dur - absStart) < 1e-3) {
            prev.dur += dur;
            if (!tieTypes.includes('start')) ties.delete(key);
            continue;
          }
          const n = { midi, start: absStart, dur, measure: mIdx };
          const ly = el.querySelector(':scope > lyric > text');
          if (ly) n.lyric = ly.textContent.trim() + (['begin', 'middle'].includes(txt(el, ':scope > lyric > syllabic')) ? '-' : '');
          staves.get(staff).push(n);
          if (tieTypes.includes('start')) ties.set(key, n);
        }
      }
      const implicit = mEl.getAttribute('implicit') === 'yes' && mIdx === 1;
      beat += implicit ? maxCursor : Math.max(maxCursor, measLen);
    }
    const base = names[id] || id;
    const keys = [...staves.keys()].sort((a, b) => a - b);
    const many = keys.length > 1;
    keys.forEach(k => {
      const label = many ? `${base} · ${k === 1 ? 'mão direita' : k === 2 ? 'mão esquerda' : 'pauta ' + k}` : base;
      score.parts.push({ name: label, notes: staves.get(k), measureStarts: measureStarts.slice(), length: beat });
    });
    firstPart = false;
  }
  return finalizeScore(score);
}

// .mxl = zip; descompacta com DecompressionStream (sem bibliotecas)
export async function unzip(buffer) {
  const dv = new DataView(buffer), u8 = new Uint8Array(buffer);
  let eocd = -1;
  for (let i = u8.length - 22; i >= Math.max(0, u8.length - 65557); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('Arquivo .mxl corrompido');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const files = {};
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (dv.getUint32(p, true) !== 0x02014b50) break;
    const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
    const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nlen));
    const lnlen = dv.getUint16(off + 26, true), lelen = dv.getUint16(off + 28, true);
    const data = u8.subarray(off + 30 + lnlen + lelen, off + 30 + lnlen + lelen + csize);
    files[name] = { method, data };
    p += 46 + nlen + elen + clen;
  }
  const read = async name => {
    const f = files[name];
    if (!f) return null;
    if (f.method === 0) return dec.decode(f.data);
    const ds = new DecompressionStream('deflate-raw');
    const out = await new Response(new Blob([f.data]).stream().pipeThrough(ds)).arrayBuffer();
    return dec.decode(out);
  };
  return { names: Object.keys(files), read };
}
export async function parseMXL(buffer) {
  const z = await unzip(buffer);
  const container = await z.read('META-INF/container.xml');
  let path = container && /full-path="([^"]+)"/.exec(container)?.[1];
  if (!path) path = z.names.find(n => /\.(musicxml|xml)$/i.test(n) && !n.startsWith('META-INF'));
  const xml = await z.read(path);
  return parseMusicXML(xml);
}

// ---------- MIDI (SMF 0/1) ----------
export function parseMIDI(buffer) {
  const dv = new DataView(buffer);
  let p = 0;
  const str = n => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(dv.getUint8(p + i)); return s; };
  if (str(4) !== 'MThd') throw new Error('Arquivo MIDI inválido');
  const hlen = dv.getUint32(4); const ntracks = dv.getUint16(10); const tpq = dv.getUint16(12);
  if (tpq & 0x8000) throw new Error('MIDI com SMPTE não suportado');
  p = 8 + hlen;
  const score = { title: 'MIDI importado', composer: '', tempo: 120, timeSig: [4, 4], keyFifths: 0, parts: [] };
  let tempoSet = false;
  const varLen = () => { let v = 0, b; do { b = dv.getUint8(p++); v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
  for (let t = 0; t < ntracks && p < dv.byteLength; t++) {
    if (str(4) !== 'MTrk') break;
    const len = dv.getUint32(p + 4); p += 8;
    const end = p + len;
    let tick = 0, status = 0, name = '';
    const on = new Map();
    const byCh = new Map();
    while (p < end) {
      tick += varLen();
      let b = dv.getUint8(p);
      if (b & 0x80) { status = b; p++; } else if (!status) { p++; continue; }
      const type = status & 0xf0, ch = status & 0x0f;
      if (status === 0xff) {
        const mt = dv.getUint8(p++); const l = varLen();
        if (mt === 0x51 && !tempoSet) { const us = (dv.getUint8(p) << 16) | (dv.getUint8(p + 1) << 8) | dv.getUint8(p + 2); score.tempo = Math.round(60e6 / us); tempoSet = true; }
        else if (mt === 0x58 && tick === 0) { score.timeSig = [dv.getUint8(p), Math.pow(2, dv.getUint8(p + 1))]; }
        else if (mt === 0x59 && tick === 0) { score.keyFifths = dv.getInt8(p); }
        else if (mt === 0x03) { name = new TextDecoder().decode(new Uint8Array(buffer, p, l)); }
        p += l;
      } else if (status === 0xf0 || status === 0xf7) { p += varLen(); }
      else if (type === 0x90 || type === 0x80) {
        const note = dv.getUint8(p), vel = dv.getUint8(p + 1); p += 2;
        const k = ch * 128 + note;
        if (type === 0x90 && vel > 0) on.set(k, tick);
        else if (on.has(k)) {
          const st = on.get(k); on.delete(k);
          if (ch === 9) continue;
          if (!byCh.has(ch)) byCh.set(ch, []);
          byCh.get(ch).push({ midi: note, start: st / tpq, dur: Math.max(1 / 16, (tick - st) / tpq) });
        }
      } else if (type === 0xc0 || type === 0xd0) p += 1; else p += 2;
    }
    p = end;
    for (const [ch, notes] of byCh) if (notes.length) score.parts.push({ name: name ? (byCh.size > 1 ? `${name} (canal ${ch + 1})` : name) : `Faixa ${score.parts.length + 1}`, notes });
  }
  // quantiza levemente para 1/48 de semínima
  score.parts.forEach(pt => pt.notes.forEach(n => { n.start = Math.round(n.start * 48) / 48; n.dur = Math.max(1 / 48, Math.round(n.dur * 48) / 48); }));
  return finalizeScore(score);
}
