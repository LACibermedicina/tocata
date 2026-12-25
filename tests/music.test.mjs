// Tocata — testes do núcleo musical (sem navegador): notação, ligaduras, importação MIDI, extensões, dedilhados e juiz
import assert from 'node:assert/strict';
import { parseTocata, toTocata, melodyLine, octaveFit, partRange, splitPieces, mergePageChunks, summarize, pageRanges, detectarFormacao, adaptar, transposeKey, bassLine, fundir, diagnosticar, aplicarEdicoes, tokensDoTexto, tracksDe, parteDaTrack, juntarMesmoNumero } from '../front/src/music.js';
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
ok('PDF com várias músicas: separa por título e junta continuação', () => {
  const t = '@title Valsa\n@pages 1\n@time 3/4\n@part M\nC4 D4 E4 | F4:h.\n@title Marcha\n@time 2/4\n@part M\nC5 C5 | G4:h';
  const ps = splitPieces(t);
  assert.deepEqual(ps.map(p => p.title), ['Valsa', 'Marcha']);
  assert.equal(parseTocata(ps[1].text).score.timeSig.join('/'), '2/4');
  // página 2 continua a Valsa (sem título, mesmas partes) e começa a Marcha; página 3 repete o título da Marcha
  const pg = mergePageChunks(['@title Valsa\n@time 3/4\n@part MD\nC4 D4 E4\n@part ME\nC3:h.', '@part MD\nF4:h.\n@part ME\nF3:h.\n@title Marcha\n@time 2/4\n@part M\nC5 C5', '@title Marcha\n@part M\nG4:h']);
  assert.equal(pg.length, 2);
  assert.equal(pg[0].pages, '1-2'); assert.equal(pg[1].pages, '2-3');
  const v = parseTocata(pg[0].text).score;
  assert.deepEqual(v.parts.map(p => p.notes.length), [4, 2]); assert.equal(v.measures, 2); assert.equal(v.pages, '1-2');
  assert.equal(parseTocata(pg[1].text).score.measures, 2);
  assert.equal(pageRanges([5, 1, 2, 3, 7]), '1-3, 5, 7');
  // sem título: usa o nome do arquivo; texto sem notas é descartado
  assert.deepEqual(splitPieces('@part M\nC4 D4 E4 F4\n@title Capa', { fallbackTitle: 'apostila' }).map(p => p.title), ['apostila']);
  assert.deepEqual(splitPieces('@title Só capa\n@composer X'), []);
});
ok('resumo da música: duração, contorno e cores', () => {
  const { score, errors } = parseTocata(DEMOS.find(d => d.id === 'ode').text);
  const r = summarize(score, errors);
  assert.equal(r.measures, score.measures); assert.equal(r.contour.length, 48);
  assert.ok(r.secs > 10 && r.secs < 120); assert.ok(r.contour.every(v => v >= 0 && v <= 1));
  assert.ok(r.pcs.length >= 1 && r.pcs.length <= 3); assert.equal(r.errors, 0);
  assert.match(toTocata({ ...score, pages: '2-3' }), /@pages 2-3/);
});
// hino para canto e piano em duas pautas (SATB): soprano+contralto na clave de sol, tenor+baixo na clave de fá
const HINO = `@title 12 – Castelo Forte
@instrumentation Canto e piano
@time 4/4
@key -1
@part Mão direita
@clef G
F4+C5 F4+C5 E4+C5 F4+A4 | F4+C5:h F4+A4:h
@part Mão esquerda
@clef F
A3+F2 A3+F2 G3+C3 C3+F2 | A3+F2:h C3+F2:h`;
ok('formação: claves da leitura, deduzidas pelas alturas, e instrumento sugerido', () => {
  const sc = parseTocata(HINO).score;
  assert.deepEqual(sc.parts.map(p => p.clef), ['G', 'F']); assert.equal(sc.instrumentation, 'Canto e piano');
  assert.deepEqual(detectarFormacao(sc), { texto: 'Canto e piano', pautas: [{ nome: 'Mão direita', clave: 'G' }, { nome: 'Mão esquerda', clave: 'F' }], sugerido: 'piano' });
  // sem @clef e sem @instrumentation: duas pautas sol/fá viram "Piano"
  const sem = parseTocata(HINO.replace(/@clef \w\n|@instrumentation.*\n/g, '').replace(/Mão direita/, 'P1').replace(/Mão esquerda/, 'P2')).score;
  assert.deepEqual(detectarFormacao(sem), { texto: 'Piano', pautas: [{ nome: 'P1', clave: 'G' }, { nome: 'P2', clave: 'F' }], sugerido: 'piano' });
  assert.equal(detectarFormacao(parseTocata('@part Soprano\nC5\n@part Contralto\nA4\n@part Tenor\nF4\n@part Baixo\nF3').score).texto, 'Coral SATB');
  assert.equal(detectarFormacao(parseTocata('@part Melodia\nC5 D5 E5 F5').score).texto, 'Melodia');
  const r = summarize(sc, []); assert.equal(r.formacao, 'Canto e piano'); assert.deepEqual(r.claves, ['G', 'F']);
  // @clef e @instrumentation sobrevivem à divisão em músicas e à ida e volta pelo texto
  const ida = splitPieces(HINO)[0].text; assert.match(ida, /@instrumentation Canto e piano/); assert.match(ida, /@part Mão esquerda\n@clef F/);
  assert.deepEqual(parseTocata(toTocata(sc)).score.parts.map(p => p.clef), ['G', 'F']);
});
ok('adaptar: melodia (voz de cima) para flauta doce, baixo para violão, piano mantém as pautas', () => {
  const sc = parseTocata(HINO).score;
  const fl = adaptar(sc, { ...INSTRUMENTS.recorder, nome: 'Flauta doce soprano' });
  assert.equal(fl.fora, 0); assert.equal(fl.score.parts.length, 1);
  assert.deepEqual(fl.score.parts[0].notes.map(n => n.midi - fl.semitons), [72, 72, 72, 69, 72, 69]); // soprano do hino
  assert.ok(fl.extensao[0] >= 72 && fl.extensao[1] <= 98);
  const txt = toTocata(fl.score);
  assert.match(txt, /@title 12 – Castelo Forte \(Flauta doce soprano\)/); assert.match(txt, /@instrument recorder/);
  const vt = parseTocata(txt).score; assert.equal(vt.instrument, 'recorder'); assert.equal(vt.measures, 2);
  const bx = adaptar(sc, { ...INSTRUMENTS.guitar, nome: 'Violão' }, { fonte: 'baixo', transpor: 'oitava' });
  assert.deepEqual(bx.score.parts[0].notes.map(n => n.midi - bx.semitons), [41, 41, 48, 41, 41, 41]);
  assert.equal(bx.semitons % 12, 0);
  const pn = adaptar(sc, { ...INSTRUMENTS.piano, nome: 'Piano' }, { transpor: 'oitava' });
  assert.deepEqual(pn.score.parts.map(p => [p.name, p.clef]), [['Mão direita', 'G'], ['Mão esquerda', 'F']]); assert.equal(pn.semitons, 0);
  // transposição pedida: +2 semitons de Fá maior = Sol maior
  const t2 = adaptar(sc, { ...INSTRUMENTS.flute, nome: 'Flauta' }, { transpor: 2 });
  assert.equal(((t2.semitons % 12) + 12) % 12, 2); assert.equal(t2.score.keyFifths, 1);
  assert.equal(transposeKey(-1, 2), 1); assert.equal(transposeKey(0, -2), -2); assert.equal(transposeKey(2, 0), 2);
  // automático: prefere manter o tom quando cabe só mudando de oitava
  const auto = adaptar(sc, { ...INSTRUMENTS.violin, nome: 'Violino' });
  assert.equal(auto.semitons % 12, 0); assert.equal(auto.score.keyFifths, -1);
  assert.equal(bassLine(sc.parts[1]).length, 6);
});
ok('fundir em concerto: partes com instrumento e clave, grade do mais longo, avisos', () => {
  const hino = parseTocata(HINO).score;
  const fl = adaptar(hino, { ...INSTRUMENTS.recorder, nome: 'Flauta doce' }).score;
  const r = fundir([{ score: fl }, { score: hino, rotulo: 'Piano', instrumento: 'piano' }]);
  assert.deepEqual(r.avisos, []);
  assert.deepEqual(r.score.parts.map(p => [p.name, p.instrument, p.clef]), [['Flauta doce', 'recorder', 'G'], ['Piano · Mão direita', 'piano', 'G'], ['Piano · Mão esquerda', 'piano', 'F']]);
  assert.equal(r.score.title, '12 – Castelo Forte (concerto)'); assert.equal(r.score.instrumentation, 'Concerto: Flauta doce, Piano');
  const back = parseTocata(toTocata(r.score)).score;
  assert.deepEqual(back.parts.map(p => [p.instrument, p.clef, p.notes.length]), [['recorder', 'G', 6], ['piano', 'G', 12], ['piano', 'F', 12]]);
  assert.equal(back.measures, 2); assert.equal(back.instrument, undefined);
  // @instrument da parte sobrevive à divisão em músicas
  assert.match(splitPieces(toTocata(r.score))[0].text, /@part Flauta doce\n@clef G\n@instrument recorder/);
  // tom, compasso e tamanho diferentes geram avisos; a grade vem da música mais longa
  const outra = parseTocata('@title Longa\n@time 4/4\n@key 2\n@part Violino\nD5 D5 D5 D5 | E5:w | F#5:w').score;
  const r2 = fundir([{ score: hino }, { score: outra }]);
  assert.deepEqual(r2.avisos.map(a => a.tipo), ['tom', 'tamanho']); assert.equal(r2.score.measures, 3);
  assert.equal(parseTocata(toTocata(r2.score)).score.measures, 3);
  const valsa = parseTocata('@title V\n@time 3/4\n@part M\nC4 D4 E4').score;
  assert.ok(fundir([{ score: hino }, { score: valsa }]).avisos.some(a => a.tipo === 'compasso'));
  // nomes repetidos ganham número; menos de duas músicas é erro
  assert.deepEqual(fundir([{ score: fl }, { score: fl }]).score.parts.map(p => p.name), ['Flauta doce', 'Flauta doce (2)']);
  assert.throws(() => fundir([{ score: fl }]), /duas músicas/);
});
ok('verificação: ritmo, harmonia, dissonância e oitava, com correções que mexem só no trecho', () => {
  const H = `@title 12
@time 4/4
@key -1
@part Mão direita
@clef G
F4+C5 F4+C5 E4+C5 F4+A4 | F4+C5:h F4+A4 | F4+C5 F4+C#5:h F4+A4 // comentário
F4+B4 E4+Bb4 D4+A4 C4+A4
@part Mão esquerda
@clef F
A3+F2 A3+F2 G3+C3 C3+F2 | A3+F2:h C3+F2:h | A3+F2 A3+F2 A3+F2 A3+F2
D3+Bb2 C3+C3 F3+D3 F3+F2`;
  const d = diagnosticar(H);
  assert.deepEqual(d.map(x => [x.tipo, x.compasso, x.parte]), [['ritmo', 2, 'Mão direita'], ['harmonia', 3, 'Mão direita'], ['dissonancia', 4, 'Mão direita']]);
  assert.match(d[1].msg, /Dó♯5 não forma acorde/); assert.equal(d[1].opcoes[0].rotulo, 'Trocar Dó♯5 por Dó5');
  assert.deepEqual(d[0].opcoes.map(o => o.rotulo), ['Pôr ponto no acorde Fá4+Dó5 (mínima → mínima pontuada)', 'Prolongar o acorde Fá4+Lá4 (semínima → mínima)', 'Completar com pausa (semínima)']);
  // aplicar: só o token muda, comentário e resto do texto intactos
  const h1 = aplicarEdicoes(H, d[1].opcoes[0].edicoes);
  assert.equal(h1.split('\n')[5], 'F4+C5 F4+C5 E4+C5 F4+A4 | F4+C5:h F4+A4 | F4+C5 F4+C5:h F4+A4 // comentário');
  assert.equal(h1.replace('F4+C5:h F4+A4 |', '').length, H.replace('F4+C5:h F4+A4 |', '').length - 1);
  const h2 = aplicarEdicoes(h1, diagnosticar(h1)[0].opcoes[2].edicoes);
  assert.match(h2, /F4\+C5:h F4\+A4 r:q \|/);
  const h3 = aplicarEdicoes(h2, diagnosticar(h2).find(x => x.tipo === 'dissonancia').opcoes[0].edicoes);
  assert.deepEqual(diagnosticar(h3), []); assert.equal(parseTocata(h3).errors.length, 0);
  // ritmo que sobra: tirar o ponto; oitava fora do lugar
  const M = '@title m\n@time 3/4\n@key 0\n@part M\nC5 D5 E5 | G5 C4 G5 | E5:h. | E5 D5:q. C5:e. | C5:h';
  const dm = diagnosticar(M);
  assert.deepEqual(dm.map(x => [x.tipo, x.compasso]), [['oitava', 2], ['ritmo', 4]]);
  assert.equal(dm[1].opcoes.length, 1); assert.match(aplicarEdicoes(M, dm[1].opcoes[0].edicoes), /E5 D5:q\. C5:e \| C5:h/);
  assert.match(aplicarEdicoes(M, dm[0].opcoes[0].edicoes), /G5 C5 G5/);
  // hino correto: nenhum alarme; tokens guardam linha e coluna
  assert.deepEqual(diagnosticar('@title L\n@time 4/4\n@key 0\n@part S\nE4 E4 F4 G4 | G4 F4 E4 D4 | C4 C4 D4 E4 | E4:q. D4:e D4:h\n@part B\nC3 C3 F2 E2 | B2 B2 C3 G2 | A2 A2 G2 C3 | G2 G2 G2:h'), []);
  const tk = tokensDoTexto('@part X\nC4  D4:h | E4').parts[0].measures;
  assert.deepEqual(tk.map(m => m.tokens.map(t => [t.col, t.len, t.dur])), [[[0, 2, 1], [4, 4, 2]], [[11, 2, 1]]]);
});
ok('mesma música: título repetido, só o número ou "Hino N" juntam; números iguais com nomes diferentes não', () => {
  const t = (...ts) => splitPieces(ts.map((x, i) => `@title ${x}\n@part M\nC4 D4 E4 F4`).join('\n')).map(p => p.title);
  assert.deepEqual(t('12', '12 – Castelo Forte'), ['12 – Castelo Forte']);
  assert.deepEqual(t('12 – Castelo Forte', 'Castelo forte', '12'), ['12 – Castelo Forte']);
  assert.deepEqual(t('Castelo Forte', 'Outro hino'), ['Castelo Forte', 'Outro hino']);
  assert.deepEqual(t('Hino 5', '5. Saudosa Lembrança'), ['5. Saudosa Lembrança']);
  assert.deepEqual(t('12 – A', '12 – B'), ['12 – A', '12 – B']);
  assert.deepEqual(t('12', '13'), ['12', '13']);
  assert.deepEqual(t('3/4 Valsa', '3/4 Valsa'), ['3/4 Valsa']);
});
ok('hinário: mesma música recomeçando no compasso 1 com outras pautas soa junto; compasso seguindo continua', () => {
  const t = ['@compasso 1', '@title 001', '@pages 1', '@time 4/4', '@part Canto', '@clef G', 'C4 D4 E4 F4 | G4:w',
    '@compasso 1', '@title 001', '@pages 2', '@part Mão direita', '@clef G', 'C4+E4 D4+F4 E4+G4 F4+A4 | G4+B4:w', '@part Mão esquerda', '@clef F', 'C3:h G2:h | C3:w',
    '@compasso 1', '@title 002', '@pages 3', '@part Canto', 'A4 A4 A4 A4', '@compasso 2', '@pages 4', '@part Canto', 'B4 B4 B4 B4'].join('\n');
  const pc = splitPieces(t);
  assert.deepEqual(pc.map(p => [p.title, p.pages]), [['001', '1-2'], ['002', '3-4']]);
  const h1 = parseTocata(pc[0].text).score;
  assert.deepEqual(h1.parts.map(p => [p.name, p.clef, p.notes.length]), [['Canto', 'G', 5], ['Mão direita', 'G', 10], ['Mão esquerda', 'F', 3]]);
  assert.equal(h1.measures, 2); assert.equal(detectarFormacao(h1).texto, 'Canto e piano');
  assert.equal(parseTocata(pc[1].text).score.measures, 2);
  assert.ok(!/@compasso/.test(pc[0].text + pc[1].text));
  // a IA repetiu o nome "Canto" na página que recomeça: vira "Canto (2)", paralela, sem emendar no fim
  const r = splitPieces('@title 7\n@part Canto\nC4 D4 E4 F4\n@compasso 1\n@title 7\n@part Canto\nE4 F4 G4 A4');
  assert.deepEqual(parseTocata(r[0].text).score.parts.map(p => [p.name, p.notes.length]), [['Canto', 4], ['Canto (2)', 4]]);
  assert.equal(parseTocata(r[0].text).score.measures, 1);
  // sem @compasso, o comportamento antigo vale (continuação emenda)
  assert.equal(parseTocata(splitPieces('@title 8\n@part M\nC4 D4 E4 F4\n@title 8\n@part M\nG4 A4 B4 C5')[0].text).score.measures, 2);
});
ok('tracks: o piano une as duas pautas numa track; @track explícito; letra preservada no canto', () => {
  const { score } = parseTocata('@title 001\n@part Canto\nC4:q_Gló D4:q_ria E4:h\n@part Mão direita\nE4+G4:w\n@part Mão esquerda\n@clef F\nC3:w\n@part Órgão\n@track Órgão\nC4:w\n@part Pedal\n@track Órgão\n@clef F\nC2:w\n@part Violino\nG4:w');
  assert.deepEqual(tracksDe(score).map(t => [t.nome, t.partes]), [['Canto', [0]], ['Piano', [1, 2]], ['Órgão', [3, 4]], ['Violino', [5]]]);
  const pi = parteDaTrack(score, tracksDe(score)[1]);
  assert.deepEqual(pi.notes.map(n => n.midi), [67, 64, 48]); assert.deepEqual(pi.pautas, [1, 2]);
  assert.deepEqual(score.parts[0].notes.map(n => n.lyric || ''), ['Gló', 'ria', '']);
  const txt = toTocata(score);
  assert.match(txt, /@part Pedal\n@clef F\n@track Órgão/); assert.match(txt, /C4_Gló D4_ria/);
  assert.deepEqual(tracksDe(parseTocata('@part Piano MD\nC4:w\n@part Piano ME\nC3:w').score).map(t => t.nome), ['Piano']);
});
ok('canto e piano do mesmo número lidos separados viram uma música com as duas tracks', () => {
  const P = (t, b) => ({ title: t, pages: '', text: `@title ${t}\n@time 4/4\n${b}` });
  const canto = '@part Canto\nC4:q_Gló D4:q_ria E4 F4 | G4:w', piano = '@part Mão direita\nC4+E4:w | G4:w\n@part Mão esquerda\n@clef F\nC3:w | C3:w';
  const r = juntarMesmoNumero([P('001', canto), P('001 (2)', piano), P('002 – Castelo Forte', canto), P('002 – Piano', piano), P('003', canto), P('004 Canto', canto), P('004 Piano', piano), P('Ave Maria', canto), P('Ave Maria (2)', piano), P('Ave Verum', canto)]);
  assert.deepEqual(r.map(x => x.title), ['001', '002 – Castelo Forte', '003', '004', 'Ave Maria', 'Ave Verum']);
  for (const k of [0, 1, 3, 4]) { const sc = parseTocata(r[k].text).score; assert.deepEqual(tracksDe(sc).map(t => t.nome), ['Canto', 'Piano']); assert.equal(sc.measures, 2); }
  assert.deepEqual(r[0].membros, ['001', '001 (2)']);
  assert.deepEqual(splitPieces('@title 001\n@part Canto\nC4:w\n@title 001 – Piano\n@part P\nC3:w').map(p => p.title), ['001']);
});
console.log(`\n${n} testes de música ok`);
