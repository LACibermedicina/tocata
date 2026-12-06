// Tocata — testes do núcleo musical (sem navegador): notação, ligaduras, importação MIDI, extensões, dedilhados e juiz
import assert from 'node:assert/strict';
import { parseTocata, toTocata, melodyLine, octaveFit, partRange } from '../front/src/music.js';
import { parseMIDI } from '../front/src/importers.js';
import { DEMOS } from '../front/src/demos.js';
import { INSTRUMENTS, fingeringFor, RECORDER, FLUTE, SAX, CLARINET } from '../front/src/instruments.js';
import { Judge, simulateStudent } from '../front/src/judge.js';
let n = 0;
const ok = (nome, fn) => { fn(); n++; console.log('ok', n, nome); };

ok('demos sem erros e com ida e volta pelo texto', () => {
  for (const d of DEMOS) {
    const { score, errors } = parseTocata(d.text);
    assert.deepEqual(errors, [], d.id);
    const back = parseTocata(toTocata(score));
    assert.deepEqual(back.errors, []);
    assert.deepEqual(back.score.parts.map(p => p.notes.map(x => [x.midi, x.start, x.dur])), score.parts.map(p => p.notes.map(x => [x.midi, x.start, x.dur])));
  }
});
ok('ligadura atravessando compasso', () => {
  const r = parseTocata('@time 3/4\n@part A\nG4 A4:e B4:e F#5~ | F#5 r G4+D5');
  assert.deepEqual(r.errors, []);
  const f = r.score.parts[0].notes.find(x => x.midi === 78);
  assert.equal(f.dur, 2);
  assert.match(toTocata(r.score), /F#5~ \| F#5/);
});
ok('erros apontam o compasso', () => {
  const r = parseTocata('@time 4/4\n@part M\nC4 D4 E4 F4 | C4 Q9 | E4 E4 E4 E4');
  assert.ok(r.errors.some(e => e.includes('Compasso 2')));
});
ok('anacruse e último compasso incompletos são aceitos', () => {
  const r = parseTocata('@time 3/4\n@part M\nD4 | G4 G4 A4 | B4:h');
  assert.deepEqual(r.errors, []);
  assert.equal(r.score.parts[0].notes[1].start, 1);
});
ok('MIDI simples', () => {
  const ev = [0x00, 0xff, 0x51, 0x03, 0x07, 0xa1, 0x20];
  [60, 64, 67].forEach(m => ev.push(0x00, 0x90, m, 90, 0x83, 0x60, 0x80, m, 0));
  ev.push(0x00, 0xff, 0x2f, 0x00);
  const hdr = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0x01, 0xe0];
  const trk = [0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, ev.length, ...ev];
  const sc = parseMIDI(new Uint8Array([...hdr, ...trk]).buffer);
  assert.equal(sc.tempo, 120);
  assert.deepEqual(sc.parts[0].notes.map(x => x.midi), [60, 64, 67]);
  assert.equal(sc.parts[0].notes[1].start, 1);
});
ok('tabelas de dedilhado cobrem a extensão', () => {
  for (let m = 72; m <= 96; m++) assert.ok(RECORDER[m], 'flauta doce ' + m);
  for (let m = 60; m <= 93; m++) assert.ok(FLUTE[m], 'transversal ' + m);
  for (let m = 58; m <= 89; m++) assert.ok(SAX[m], 'sax ' + m);
  for (let m = 52; m <= 84; m++) assert.ok(CLARINET[m], 'clarinete ' + m);
});
ok('cada instrumento acha dedilhado para as demos', () => {
  for (const d of DEMOS) {
    const { score } = parseTocata(d.text);
    for (const id of Object.keys(INSTRUMENTS)) {
      const inst = INSTRUMENTS[id], sh = octaveFit(partRange(score.parts[0]), inst);
      const mel = melodyLine(score.parts[0], sh);
      const f = fingeringFor(id, mel);
      assert.equal(f.filter(x => x.missing || x.s === -1).length, 0, `${d.id} em ${id}`);
    }
  }
});
ok('flauta doce prefere o registro grave', () => {
  const { score } = parseTocata(DEMOS.find(d => d.id === 'estrela').text);
  assert.equal(octaveFit(partRange(score.parts[0]), INSTRUMENTS.recorder), 12);
});
ok('violão: posição com dedo 1-4 e cordas soltas', () => {
  const notes = [52, 55, 57, 59, 60].map((midi, i) => ({ midi, start: i, dur: 1 }));
  const f = fingeringFor('guitar', notes);
  f.forEach(x => { assert.ok(x.s >= 0); assert.ok(x.finger >= 0 && x.finger <= 4); });
});
ok('juiz: perfeito, atrasado, nota errada e perdida', () => {
  const tg = [60, 62, 64, 65].map((midi, i) => ({ midi, start: i, dur: 1, measure: 1 }));
  const j = new Judge(tg, { bps: 2, level: 'intermediario' });
  const ev = [];
  j.on(e => ev.push(e.kind));
  j.onset({ midi: 60.05, beat: 0.02, cents: 5 });
  j.onset({ midi: 62, beat: 1.24, cents: 0 });      // 120 ms atrasado
  j.onset({ midi: 63, beat: 2.0, cents: 0 });       // errada
  j.update(5);
  const s = j.stats();
  assert.equal(s.perfect, 1); assert.equal(s.good, 1); assert.equal(s.wrong, 1); assert.equal(s.miss, 1);
  assert.ok(ev.includes('late'));
});
ok('juiz: modo espera aceita na segunda tentativa como "bom"', () => {
  const j = new Judge([{ midi: 67, start: 0, dur: 1, measure: 1 }], { wait: true, bps: 2 });
  j.onset({ midi: 66, beat: 0 }); j.onset({ midi: 67, beat: 0 });
  assert.equal(j.stats().good, 1);
});
ok('aluno simulado fica entre 60% e 95%', () => {
  const { score } = parseTocata(DEMOS[0].text);
  const mel = melodyLine(score.parts[0]);
  const j = new Judge(mel, { bps: 1.6 });
  const evs = simulateStudent(mel, 1.6, 0.8, 11);
  let k = 0;
  for (let b = 0; b <= score.length + 1; b += 0.05) { while (k < evs.length && evs[k].beat <= b) j.onset(evs[k++]); j.update(b); }
  const acc = j.stats().accuracy;
  assert.ok(acc > 0.6 && acc < 0.95, String(acc));
});
console.log(`\n${n} testes de música ok`);
