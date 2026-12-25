// Tocata — aplicação v0.2: seções (Biblioteca, Praticar, Progresso, Ajuda), player e estação de prática
import { parseTocata, melodyLine, octaveFit, partRange, measureRange, midiName, hzToMidi, detectarFormacao, CLEF_SYMBOL, tracksDe, parteDaTrack } from './music.js';
import { DEMOS } from './demos.js';
import { INSTRUMENTS, INSTRUMENT_ORDER, fingeringFor, RECORDER_HOLES, FLUTE_KEY_NAMES, SAX_KEY_NAMES, CLAR_KEY_NAMES } from './instruments.js';
import { Synth, Transport, renderWav } from './synth.js';
import { mpm, Segmenter, analyzeBuffer } from './pitch.js';
import { Judge, simulateStudent } from './judge.js';
import { Stage } from './game.js';
import { Fingering3D } from './three-view.js';
import { LANGS, t, setLang, getLang, applyI18n } from './i18n.js';
import { initServer } from './server-mode.js';
import { LocalLibrary, ServerLibrary, DEMO } from './library.js';
import { createLibraryUI } from './biblioteca.js';
import { initDicas } from './dicas.js';
let srv = null, libUI = null, section = 'biblioteca';

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem('tocata.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('tocata.' + k, JSON.stringify(v)); } catch (e) { /* sem armazenamento */ } }
};

const st = {
  score: null, text: '', song: null, instId: store.get('inst', 'recorder'), partIdx: 0, transpose: 0,
  speed: 1, loopA: 1, loopB: 1, repeat: false, wait: false, view: 'fall', guide: true, accomp: true, metronome: true,
  level: store.get('level', 'intermediario'), input: 'sim', latency: store.get('latency', 120), a4: 440, names: store.get('names', 'solf'),
  staffShow: store.get('staffShow', 'all'), // partitura: all (todas as pautas) | part (só a parte escolhida) | voice (só a voz tocada)
  mudas: new Set(), // tracks (partes) silenciadas no acompanhamento
  mode: 'idle', // idle | practice | listen | review
  lastStats: null
};
let actx = null, synth = null, transport = null, stage = null, fing3d = null, judge = null;
let session = null;

// ---------- áudio ----------
function audio() {
  if (!actx) {
    actx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
    synth = new Synth(actx); synth.a4 = st.a4;
    transport = new Transport(synth);
  }
  if (actx.state === 'suspended' || actx.state === 'interrupted') actx.resume().catch(() => {});
  return actx;
}
// Safari (Mac e iOS) só libera o som se o áudio for ligado DENTRO de um gesto. Tocar uma música da biblioteca busca o
// texto no servidor antes de começar, e essa espera faz o Safari achar que o clique já passou: som mudo.
// Por isso o áudio é ligado no primeiro toque/tecla em qualquer lugar da página (e de novo se o sistema o suspender).
// iOS sem audioSession (antes do 17): com a chave do silencioso ligada, o Web Audio fica mudo. Um <audio> de silêncio
// tocando em loop põe a página na categoria "reprodução" e o som sai mesmo assim.
let silencioIOS = null;
function wavSilencio() {
  const n = 4410, b = new DataView(new ArrayBuffer(44 + n * 2)), w = (o, t) => [...t].forEach((ch, i) => b.setUint8(o + i, ch.charCodeAt(0)));
  w(0, 'RIFF'); b.setUint32(4, 36 + n * 2, true); w(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, 44100, true); b.setUint32(28, 88200, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); w(36, 'data'); b.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' }));
}
const ehIOS = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
function liberarAudio() {
  try {
    if (navigator.audioSession && navigator.audioSession.type !== 'playback') navigator.audioSession.type = 'playback'; // iOS: toca mesmo no modo silencioso
    else if (!navigator.audioSession && ehIOS && !silencioIOS) {
      silencioIOS = document.createElement('audio');
      silencioIOS.setAttribute('playsinline', ''); silencioIOS.setAttribute('x-webkit-airplay', 'deny');
      silencioIOS.loop = true; silencioIOS.preload = 'auto'; silencioIOS.src = wavSilencio();
      silencioIOS.play().catch(() => { silencioIOS = null; });
    }
  } catch (e) { /* navegador sem audioSession */ }
  const c = audio();
  if (!c.__liberado) {
    // um quadro de silêncio dentro do gesto destrava a saída no iOS
    const b = c.createBuffer(1, 1, 22050), s = c.createBufferSource(); s.buffer = b; s.connect(c.destination); s.start(0);
    c.__liberado = true;
  }
}
const GESTOS = ['pointerdown', 'keydown', 'touchend', 'click'];
const aoGesto = () => { if (!actx || actx.state !== 'running' || !actx.__liberado) liberarAudio(); };
GESTOS.forEach(ev => document.addEventListener(ev, aoGesto, { capture: true, passive: true }));
// voltar para a aba (ou desbloquear o celular): o sistema pode ter suspendido o áudio; religa no próximo toque e já tenta agora
const religar = () => { if (document.visibilityState === 'visible' && actx && actx.state !== 'running') { actx.__liberado = false; actx.resume().catch(() => {}); } };
document.addEventListener('visibilitychange', religar);
window.addEventListener('pageshow', religar);
// som bloqueado na hora de tocar: avisa e tenta de novo no próximo toque
function somBloqueado() { if (actx && actx.state !== 'running') { setCoach(t('audioBlocked'), 'bad'); return true; } return false; }

// ---------- partitura ----------
// song: { id, title, composer, kind, ... } da biblioteca; text: notação Tocata
function loadSong(song, text) {
  const { score, errors } = parseTocata(text);
  if (!score.parts.some(p => p.notes.length)) return false;
  stopAll(true);
  if (song?.title) score.title = song.title;
  if (srv) srv.markLoaded(song && /^\d+$/.test(song.id) ? song.id : null);
  st.score = score; st.text = text; st.song = song || null;
  // tracks: pautas do mesmo instrumento juntas (o piano une as duas pautas numa track só)
  st.tracks = tracksDe(score); st.trk = 0; st.trkPart = null;
  st.partIdx = st.tracks[0]?.partes[0] ?? 0; st.loopA = 1; st.loopB = score.measures; st.transpose = 0; st.speed = 1; st.mudas = new Set();
  // adaptação feita para um instrumento (@instrument): a prática já abre nele, sem mudar a preferência salva
  const instDaMusica = INSTRUMENTS[score.instrument] ? score.instrument : INSTRUMENTS[score.parts[0]?.instrument] ? score.parts[0].instrument : null;
  if (instDaMusica && instDaMusica !== st.instId) { st.instId = instDaMusica; $('#inst').value = st.instId; ajustarVista(); }
  $('#speed').value = 100; velTxt('100%'); $('#transpose').value = 0;
  renderPartSelect(); renderLoopSelects(); renderStudy(); updateLoopBadge();
  prepare();
  return errors;
}
// a track escolhida: uma pauta, ou as duas pautas do piano somadas numa parte só
// andamento na barra e no botão do painel (celular)
function velTxt(t) { $('#speed-v').textContent = t; const b = $('#vel-badge'); if (b) b.textContent = t; }
function currentPart() {
  const tk = st.tracks?.[st.trk];
  if (!tk) return st.score.parts[st.partIdx] || st.score.parts[0];
  if (!st.trkPart || st.trkPart.__trk !== st.trk) st.trkPart = Object.assign(parteDaTrack(st.score, tk), { __trk: st.trk });
  return st.trkPart;
}
const membros = () => new Set(st.tracks?.[st.trk]?.partes || [st.partIdx]);
function prepare() {
  const sc = st.score, inst = INSTRUMENTS[st.instId], part = currentPart();
  // track de piano (duas pautas) tocada no piano: as notas ficam na altura escrita, sem mudar de oitava
  const shift = (part.pautas?.length > 1 && inst.poly ? 0 : octaveFit(partRange(part), inst)) + st.transpose;
  const all = melodyLine(part, shift);
  const fings = fingeringFor(st.instId, all);
  all.forEach((n, i) => { n.fing = fings[i]; });
  const [sA, sB] = measureRange(sc, st.loopA, st.loopB);
  const targets = all.filter(n => n.start >= sA - 1e-6 && n.start < sB - 1e-6);
  const mem = membros();
  const others = sc.parts.filter((p, i) => !mem.has(i)).flatMap(p => p.notes);
  const bps = sc.tempo * st.speed / 60;
  judge = new Judge(targets, { level: st.level, wait: st.wait, bps, octaveOk: inst.id === 'voice' });
  judge.on(onJudge);
  session = { shift, all, targets, others, sA, sB, bps, sim: null, simIdx: 0, iter: 0, cur: null, next: null, waitBeat: sA, lastT: performance.now(), done: false };
  const view = st.view === 'highway' && !inst.strings ? 'fall' : st.view;
  stage.setup({ targets, others: others.map(n => ({ ...n })), instId: st.instId, score: sc, mode: view, names: st.names === 'en' ? 'en' : 'solf', transpDisplay: inst.transp ? -inst.transp : 0, staffShow: st.staffShow, partIdx: st.partIdx, partes: [...mem], shift });
  $('#staff-show-ctl').hidden = view !== 'staff';
  const r = partRange(part);
  fing3d.setInstrument(st.instId, [r[0] + shift, r[1] + shift]);
  updateNow(targets[0] || null, targets[1] || null, null, true);
  updateHUD();
  $('#overlay').hidden = false; $('#overlay-text').textContent = t('pressPlay');
  $('#hud-measure').textContent = `${st.loopA}/${sc.measures}`;
  $('#piece-title').textContent = sc.title;
  $('#piece-sub').textContent = [sc.composer, `${Math.round(sc.tempo * st.speed)} bpm`, `${sc.timeSig[0]}/${sc.timeSig[1]}`, `${sc.measures} ${t('measure').toLowerCase()}s`, st.song?.verificada === 0 ? t('unverified') : ''].filter(Boolean).join(' · ');
  $('#view-name').textContent = t(view === 'highway' ? 'highway' : view === 'staff' ? 'staff' : 'fall');
  $('#inst-title').textContent = inst.name[getLang()] || inst.name.pt;
  const outside = all.filter(n => n.midi < inst.lo || n.midi > inst.hi).length;
  setCoach(outside ? `${outside} nota(s) fora da extensão de ${inst.name.pt}. Ajuste a transposição em Ajustes.` : defaultCoach(), 'info');
}
function defaultCoach() {
  const inst = INSTRUMENTS[st.instId];
  const tips = { sopro: 'Respire antes da contagem e prepare o primeiro dedilhado.', cordas: 'Apoie a ponta do dedo logo atrás da casa indicada.', teclado: 'Mão relaxada, dedos curvos; o número indica o dedo.', voz: 'Cante em "lá" ou com o nome das notas; a bola mostra sua afinação.' };
  return tips[inst.family] || '';
}

// ---------- prática ----------
function startPractice(listen = false, { from = null, loop = st.repeat, player = false } = {}) {
  audio();
  setTimeout(somBloqueado, 400); // se o sistema ainda não liberou o som, diz como liberar
  stopAll(true);
  if (!session) prepare();
  session.pausedBeat = undefined;
  st.playerListen = listen && player;
  judge.reset();
  st.mode = listen ? 'listen' : 'practice';
  const sc = st.score, inst = INSTRUMENTS[st.instId];
  const mlen = sc.timeSig[0] * 4 / sc.timeSig[1];
  const part = currentPart();
  transport.bpm = sc.tempo; transport.speed = st.speed; transport.timeSig = sc.timeSig; transport.measureStarts = sc.measureStarts;
  const guideOn = listen || st.guide;
  transport.tracks = [
    // com microfone, a melodia toca mais baixa (com fone de ouvido, não interfere na detecção)
    { voice: inst.voice, notes: part.notes, shift: session.shift, gain: st.input === 'mic' && !listen ? 0.5 : 0.85, muted: !guideOn || st.wait },
    ...sc.parts.map((p, i) => ({ p, i })).filter(({ i }) => !membros().has(i)).map(({ p, i }) => ({ voice: vozDa(p), notes: p.notes, shift: 0, gain: 0.45, parte: i, muted: !st.accomp || st.wait || st.mudas.has(i) }))
  ];
  transport.metronome = st.metronome && !st.wait;
  transport.loop = loop ? [session.sA, session.sB] : null;
  session.bps = sc.tempo * st.speed / 60; judge.bps = session.bps;
  session.iter = 0; session.done = false;
  if (st.input === 'sim' && !listen) { session.sim = simulateStudent(session.targets, session.bps, 0.8, (Date.now() % 9973) + 1); session.simIdx = 0; }
  if (st.wait && !listen) {
    session.waitBeat = session.sA - mlen; session.lastT = performance.now();
    countIn(mlen);
  } else transport.start(listen ? (from ?? session.sA) : session.sA - mlen);
  $('#overlay').hidden = true;
  setPlayIcon(true);
  if (!listen) { if (st.input === 'mic') micStart(); else if (st.input === 'midi') midiStart(); }
}
function countIn(mlen) {
  // no modo espera o metrônomo marca só a contagem
  const bps = session.bps, now = audio().currentTime + 0.1;
  for (let k = 0; k < Math.round(mlen * st.score.timeSig[1] / 4); k++) synth.click(now + k * (4 / st.score.timeSig[1]) / bps, k === 0);
}
function stopAll(silent) {
  if (st.mode === 'listen' && transport?.playing && session) session.pausedBeat = transport.now();
  if (transport) transport.stop();
  if (reviewSrc) { try { reviewSrc.stop(); } catch (e) { /* ok */ } reviewSrc = null; }
  st.mode = 'idle';
  setPlayIcon(false);
  if (!silent && session) { $('#overlay').hidden = false; }
}
function togglePlay() {
  if (st.mode === 'practice' || st.mode === 'listen' || st.mode === 'review') { stopAll(); return; }
  startPractice(false);
}
function setPlayIcon(on) {
  $('#btn-play').innerHTML = on ? '<svg viewBox="0 0 24 24" width="22" height="22"><rect x="6" y="5" width="4" height="14" rx="1" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1" fill="currentColor"/></svg>' : '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M7 4.5v15l13-7.5z" fill="currentColor"/></svg>';
  $('#btn-play').setAttribute('aria-label', on ? t('pause') : t('play'));
}

function currentBeat() {
  if (!session) return 0;
  if (st.mode === 'review') return session.sA + (actx.currentTime - session.reviewT0) * session.bps;
  if (st.wait && st.mode === 'practice') return session.waitBeat;
  return transport && (transport.playing) ? transport.now() : session.sA - 0.0001;
}
let lastFrame = performance.now();
function frame() {
  requestAnimationFrame(frame);
  const nowMs = performance.now(), dt = Math.min(0.1, (nowMs - lastFrame) / 1000); lastFrame = nowMs;
  if (!session || !stage) return;
  const mlen = st.score.timeSig[0] * 4 / st.score.timeSig[1];
  // relógio do modo espera
  if (st.wait && st.mode === 'practice') {
    const nxt = judge.nextPending();
    const limit = nxt ? nxt.start : session.sB + 0.5;
    session.waitBeat = Math.min(limit, session.waitBeat + dt * session.bps);
    if (nxt && session.waitBeat >= nxt.start - 1e-6) {
      if (session.waitingFor !== nxt) { session.waitingFor = nxt; session.waitSince = nowMs; if (st.guide) synth.note(INSTRUMENTS[st.instId].voice, nxt.midi, actx.currentTime + 0.01, Math.min(0.8, nxt.dur / session.bps), 0.5); }
      if (st.input === 'sim' && nowMs - session.waitSince > 650) {
        const wrong = Math.random() < 0.15 && !nxt.wrongPlayed;
        const m = wrong ? nxt.midi + (Math.random() < 0.5 ? -1 : 1) : nxt.midi;
        const cents = Math.round((Math.random() - 0.5) * 40);
        simPlay(m, cents);
        judge.onset({ midi: m + cents / 100, beat: session.waitBeat, cents });
        session.waitSince = nowMs;
      }
    }
  }
  const beat = currentBeat();
  stage._beat = beat;
  // iteração do loop
  if (transport && transport.playing && st.repeat && st.mode === 'practice') {
    const it = transport.iteration();
    if (it !== session.iter) { finishPass(true); session.iter = it; judge.reset(); session.simIdx = 0; if (session.sim) session.sim = simulateStudent(session.targets, session.bps, 0.85, it * 31 + 7); }
  }
  // aluno simulado em tempo real
  if (st.mode === 'practice' && !st.wait && session.sim) {
    while (session.simIdx < session.sim.length && session.sim[session.simIdx].beat <= beat) {
      const e = session.sim[session.simIdx++];
      simPlay(Math.round(e.midi), e.cents);
      judge.onset(e);
    }
  }
  if (st.mode === 'practice') judge.update(beat);
  // nota atual e próxima
  const tg = session.targets;
  let ci = tg.findIndex(n => beat < n.start + n.dur - 0.02);
  if (ci < 0) ci = tg.length;
  const cur = tg[ci] || null;
  const nxt = tg[ci + 1] || null;
  if (cur !== session.cur || session.flashUntil && nowMs > session.flashUntil) { updateNow(cur, nxt, null); session.flashUntil = 0; }
  // fim
  if ((st.mode === 'practice' || st.mode === 'listen') && !(transport && transport.loop) && beat > session.sB + 0.6) {
    const was = st.mode;
    if (was === 'practice') finishPass(false);
    stopAll();
    if (was === 'listen') { session.pausedBeat = undefined; $('#overlay-text').textContent = t('pressPlay'); if (st.playerListen) libUI?.onListenEnd(); }
  }
  if (st.mode === 'review' && beat > session.sB + 1) { stopAll(); }
  // medidor ao vivo e indicador
  if (st.mode === 'review' && session.reviewFrames) {
    const tt = (beat - session.sA) / session.bps + session.reviewOffset;
    const fr = session.reviewFrames.find(f => f.t >= tt);
    stage.detected = fr && fr.midi > 0 && fr.clarity > 0.8 ? { midi: fr.midi, ok: false } : null;
  } else if (micState.live && (st.mode === 'practice')) {
    stage.detected = micState.live;
    fing3d.setLivePitch(micState.live?.midi || null);
  } else if (session.simShow && nowMs - session.simShow.at < 350) stage.detected = session.simShow;
  else if (keyState.live && nowMs - keyState.live.at < 400) stage.detected = keyState.live;
  else { stage.detected = null; if (INSTRUMENTS[st.instId].view === 'voice' && !micState.live) fing3d.setLivePitch(null); }
  if (INSTRUMENTS[st.instId].view === 'voice' && stage.detected && !micState.live) fing3d.setLivePitch(stage.detected.midi);
  // o que aparece na tela acompanha o que se OUVE: o som sai do alto-falante depois do relógio do áudio
  // (latência de saída: ~10–40 ms com fio, 150–300 ms no Bluetooth). O julgamento continua no relógio do áudio.
  const tocando = (st.mode === 'listen' || st.mode === 'review' || (st.mode === 'practice' && !st.wait)) && (transport?.playing || st.mode === 'review');
  const atraso = tocando ? ((actx.outputLatency || 0) + (actx.baseLatency || 0)) * session.bps : 0;
  const visto = beat - atraso;
  const mi = st.score.measureStarts.filter(m => m <= visto + 1e-6).length || 1;
  if (section !== 'praticar') return;
  $('#hud-measure').textContent = `${Math.max(1, mi)}/${st.score.measures}`;
  stage.draw(visto, session.bps, dt);
}
function simPlay(midi, cents) {
  if (!synth) return;
  synth.note(INSTRUMENTS[st.instId].voice, midi, actx.currentTime + 0.005, 0.32, 0.55);
  session.simShow = { midi: midi + (cents || 0) / 100, ok: false, at: performance.now() };
}
function finishPass(repeating) {
  const s = judge.stats();
  if (!s.total || s.pending === s.total) return;
  st.lastStats = { ...s, title: st.score.title, inst: st.instId, when: Date.now(), bars: `${st.loopA}–${st.loopB}`, speed: st.speed, wait: st.wait };
  const hist = store.get('hist', []);
  hist.unshift({ title: st.score.title, inst: st.instId, when: Date.now(), acc: Math.round(s.accuracy * 100), stars: s.stars, score: s.score, bars: `${st.loopA}–${st.loopB}`, speed: st.speed });
  store.set('hist', hist.slice(0, 30));
  store.set('xp', store.get('xp', 0) + s.xp);
  const today = new Date().toISOString().slice(0, 10), days = store.get('days', []);
  if (!days.includes(today)) { days.push(today); store.set('days', days.slice(-60)); }
  renderReport();
  if (srv) srv.savePractice({ titulo: st.score.title, instrumento: st.instId, compassos: `${st.loopA}–${st.loopB}`, andamento: st.speed, precisao: s.accuracy, estrelas: s.stars, pontos: s.score, xp: s.xp, detalhes: { perfect: s.perfect, good: s.good, wrong: s.wrong, miss: s.miss, avgCents: s.avgCents, avgDt: s.avgDt, byMeasure: s.byMeasure, espera: st.wait, andamento_bpm: Math.round(st.score.tempo * st.speed) } });
  const line = `${t('sessionDone')}: ${Math.round(s.accuracy * 100)}% · ${t('starsLine', { n: s.stars })}.`;
  setCoach(`${line} ${worstMeasureTip(s)}`, s.stars >= 2 ? 'good' : 'info');
  if (!repeating) { $('#overlay-text').textContent = line; libUI?.toast(line, { label: t('seeProgress'), fn: () => go('progresso') }); }
}
function worstMeasureTip(s) {
  const arr = Object.entries(s.byMeasure).map(([m, v]) => [+m, v.ok / v.n]).sort((a, b) => a[1] - b[1]);
  if (!arr.length || arr[0][1] > 0.9) return '';
  const m = arr[0][0];
  return `Repita o compasso ${m} em 75% (${Math.round(arr[0][1] * 100)}% de acertos).`;
}

// ---------- eventos do juiz → treinador ----------
function onJudge(ev) {
  const inst = INSTRUMENTS[st.instId];
  const nm = m => midiName(m + (inst.transp ? -inst.transp : 0), st.names === 'en' ? 'en' : 'solf');
  if (ev.kind === 'perfect' || ev.kind === 'good') {
    stage.flashTarget(ev.target, ev.kind, ev.kind === 'perfect' ? t('perfect') : t('good'));
    if (ev.octave) setCoach(t('hintOctave'), 'info');
    else if (ev.kind === 'perfect' && Math.random() < 0.15) setCoach(t('hintGreat'), 'good');
    meters(ev.cents, ev.dtMs);
  } else if (ev.kind === 'wrong') {
    stage.flashTarget(ev.target, 'wrong', t('wrongT'));
    setCoach(t('hintWrong', { played: nm(ev.played), target: nm(ev.target.midi) }) + ' ' + fingText(ev.target), 'bad');
    updateNow(ev.target, session.targets[ev.target.idx + 1], { kind: 'wrong', played: ev.played });
    session.flashUntil = performance.now() + 900;
  } else if (ev.kind === 'miss') {
    stage.flashTarget(ev.target, 'miss', t('missT'));
    setCoach(t('hintMiss', { target: nm(ev.target.midi) }) + ' ' + fingText(ev.target), 'bad');
  } else if (ev.kind === 'early' || ev.kind === 'late') {
    setCoach(t(ev.kind === 'early' ? 'hintEarly' : 'hintLate', { ms: Math.abs(ev.dtMs) }), 'info');
  } else if (ev.kind === 'sharp' || ev.kind === 'flat') {
    const fam = inst.family === 'cordas' ? 'String' : inst.family === 'voz' ? 'Voice' : inst.family === 'sopro' ? 'Wind' : null;
    if (fam) setCoach(t((ev.kind === 'sharp' ? 'sharp' : 'flat') + fam, { c: (ev.cents > 0 ? '+' : '') + ev.cents }), 'info');
  }
  updateHUD();
}
function updateHUD() {
  if (!judge) return;
  const s = judge.stats();
  $('#hud-score').textContent = s.score.toLocaleString('pt-BR');
  $('#hud-combo').textContent = judge.combo + (judge.combo >= 10 ? ` ×${Math.min(4, 1 + Math.floor(judge.combo / 10))}` : '');
  const judged = s.total - s.pending;
  $('#hud-acc').textContent = judged ? Math.round(s.accuracy * 100) + '%' : '–';
  $$('#hud-stars i').forEach((el, i) => el.classList.toggle('on', judged > 0 && s.stars > i));
}
function setCoach(text, tone) {
  const el = $('#coach-text');
  el.textContent = text;
  $('#coach').dataset.tone = tone || 'info';
}
function meters(cents, dtMs) {
  if (cents != null) { $('#m-cents').style.left = `${50 + Math.max(-50, Math.min(50, cents))}%`; $('#m-cents-v').textContent = (cents > 0 ? '+' : '') + cents + '¢'; }
  if (dtMs != null && !st.wait) { $('#m-time').style.left = `${50 + Math.max(-50, Math.min(50, dtMs / 4))}%`; $('#m-time-v').textContent = (dtMs > 0 ? '+' : '') + dtMs + ' ms'; }
}
function fingText(n) {
  if (!n || !n.fing) return '';
  const inst = INSTRUMENTS[st.instId], f = n.fing;
  if (inst.view === 'recorder' && f.holes) {
    const closed = f.holes.map((h, i) => h === 1 ? (i === 0 ? 'P' : String(i)) : h === 2 ? (i === 0 ? 'P½' : i + '½') : null).filter(Boolean);
    return `${t('closed')}: ${closed.join(' ') || '—'}`;
  }
  if (f.keys) {
    const names = inst.view === 'flute' ? FLUTE_KEY_NAMES : inst.view === 'sax' ? SAX_KEY_NAMES : CLAR_KEY_NAMES;
    const w = f.written != null ? ` (${t('written')} ${midiName(f.written, st.names === 'en' ? 'en' : 'solf')})` : '';
    return (f.keys.length ? `${t('keysPressed')}: ${f.keys.map(k => names[k] || k).join(', ')}` : t('noKeys')) + w;
  }
  if (f.s != null && f.s >= 0) {
    const sn = inst.stringNames[f.s];
    return f.f === 0 ? `${t('string_')} ${sn} ${t('open')}` : `${t('string_')} ${sn}, ${inst.view === 'violin' ? '' : t('fret') + ' ' + f.f + ', '}${t('finger')} ${f.finger}`;
  }
  if (f.finger) return `${t('finger')} ${f.finger}`;
  return '';
}
function updateNow(cur, next, flash, force) {
  if (!session) return;
  if (!force && cur === session.cur && !flash && !session.flashUntil) return;
  session.cur = cur;
  fing3d.show(cur, next, flash);
  const inst = INSTRUMENTS[st.instId];
  const nm = m => midiName(m + (inst.transp ? -inst.transp : 0), st.names === 'en' ? 'en' : 'solf');
  $('#now-note').textContent = cur ? nm(cur.midi) : '–';
  $('#now-note').style.setProperty('--nc', cur ? `var(--pc${((cur.midi % 12) + 12) % 12})` : 'transparent');
  $('#now-fing').textContent = cur ? fingText(cur) + (inst.transp && cur ? ` · ${t('sounds')} ${midiName(cur.midi, st.names === 'en' ? 'en' : 'solf')}` : '') : '';
  $('#next-note').textContent = next ? nm(next.midi) : '–';
}

// ---------- entrada: teclado do computador ----------
const KEYMAP = { a: 0, w: 1, s: 2, e: 3, d: 4, f: 5, t: 6, g: 7, y: 8, h: 9, u: 10, j: 11, k: 12, o: 13, l: 14 };
const keyState = { oct: null, down: new Set(), live: null };
function keyBase() {
  if (keyState.oct != null) return keyState.oct;
  const tg = session?.targets?.length ? session.targets : [{ midi: 60 }];
  const med = tg.map(n => n.midi).sort((a, b) => a - b)[Math.floor(tg.length / 2)];
  return Math.floor((med - 2) / 12) * 12;
}
window.addEventListener('keydown', e => {
  if (e.target.closest('input, textarea, select, [contenteditable]') || document.querySelector('.modal-bg, .menu')) return;
  const k = e.key.toLowerCase();
  if (k === ' ') {
    if (e.target.closest('button, a, summary')) return; // espaço ativa o botão em foco
    e.preventDefault();
    if (section === 'praticar') togglePlay(); else libUI?.togglePlayer();
    return;
  }
  if (section !== 'praticar') return;
  if (k === 'z' || k === 'x') { keyState.oct = keyBase() + (k === 'z' ? -12 : 12); return; }
  if (!(k in KEYMAP) || keyState.down.has(k) || e.repeat || e.metaKey || e.ctrlKey) return;
  keyState.down.add(k);
  audio();
  const midi = keyBase() + KEYMAP[k];
  synth.note(INSTRUMENTS[st.instId].voice, midi, actx.currentTime + 0.003, 0.4, 0.7);
  keyState.live = { midi, ok: false, at: performance.now() };
  if (st.mode === 'practice' && judge) judge.onset({ midi, beat: currentBeat(), cents: null });
});
window.addEventListener('keyup', e => keyState.down.delete(e.key.toLowerCase()));

// ---------- entrada: microfone ----------
const micState = { stream: null, an: null, buf: null, seg: null, live: null, raf: null };
async function micStart() {
  if (micState.stream) return true;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    micState.stream = stream;
    const src = audio().createMediaStreamSource(stream);
    const an = actx.createAnalyser(); an.fftSize = 2048; src.connect(an);
    micState.an = an; micState.buf = new Float32Array(an.fftSize); micState.seg = new Segmenter({ stableFrames: 3 });
    setCoach(t('micOn'), 'good');
    const loop = () => {
      micState.raf = requestAnimationFrame(loop);
      an.getFloatTimeDomainData(micState.buf);
      const r = mpm(micState.buf, actx.sampleRate, 70, 1500);
      const midi = r.hz ? hzToMidi(r.hz, st.a4) : 0;
      const fr = { t: actx.currentTime, midi, clarity: r.clarity, rms: r.rms };
      micState.live = midi && r.clarity > 0.85 ? { midi, ok: false } : null;
      if (micState.live && session?.cur) { micState.live.ok = Math.abs(midi - session.cur.midi) < 0.5; $('#m-cents').style.left = `${50 + Math.max(-50, Math.min(50, (midi - session.cur.midi) * 100))}%`; }
      micState.seg.push(fr, ev => {
        if (ev.type !== 'on' || st.mode !== 'practice') return;
        const fs = ev.note.frames, avg = fs.reduce((s, f) => s + f.midi, 0) / fs.length;
        const cents = Math.round((avg - Math.round(avg)) * 100);
        const lagBeats = (actx.currentTime - ev.t + st.latency / 1000) * session.bps;
        judge.onset({ midi: avg, beat: currentBeat() - lagBeats, cents });
      });
    };
    loop();
    return true;
  } catch (e) {
    setCoach(window.TOCATA_BASE ? t('micDenied') : t('micBlocked'), 'bad');
    st.input = 'keys'; $('#in-select').value = 'keys';
    return false;
  }
}
function micStop() { if (micState.stream) { micState.stream.getTracks().forEach(tr => tr.stop()); cancelAnimationFrame(micState.raf); } micState.stream = null; micState.live = null; }

// ---------- entrada: MIDI ----------
let midiAccess = null;
async function midiStart() {
  if (midiAccess) return;
  try {
    midiAccess = await navigator.requestMIDIAccess();
    const bind = () => midiAccess.inputs.forEach(inp => { inp.onmidimessage = m => {
      const [s, n, v] = m.data;
      if ((s & 0xf0) === 0x90 && v > 0) { audio(); synth.note(INSTRUMENTS[st.instId].voice, n, actx.currentTime + 0.003, 0.4, v / 127); keyState.live = { midi: n, ok: false, at: performance.now() }; if (st.mode === 'practice') judge.onset({ midi: n, beat: currentBeat(), cents: null }); }
    }; });
    bind(); midiAccess.onstatechange = bind;
    setCoach(`MIDI: ${midiAccess.inputs.size} entrada(s).`, 'good');
  } catch (e) { setCoach(t('midiBlocked'), 'bad'); st.input = 'keys'; $('#in-select').value = 'keys'; }
}

// ---------- playlist ----------
function playlistTracks() {
  const sc = st.score, n = sc.measures, multi = sc.parts.length > 1;
  const tr = [
    { id: 'full', title: t('wholePiece'), speed: 1, a: 1, b: n, mode: 'all' },
    { id: 'full75', title: t('wholePiece') + ' · 75%', speed: 0.75, a: 1, b: n, mode: 'all' },
    { id: 'full50', title: t('wholePiece') + ' · 50%', speed: 0.5, a: 1, b: n, mode: 'all' },
    { id: 'mel', title: t('melodyOnly') + ` · ${currentPart().name}`, speed: 1, a: 1, b: n, mode: 'melody' },
    { id: 'along', title: t('playAlong') + (multi ? '' : ' · ' + t('metronome')), speed: 1, a: 1, b: n, mode: 'along' }
  ];
  const step = n > 8 ? 4 : 2;
  for (let a = 1; a <= n; a += step) tr.push({ id: 'p' + a, title: t('bars', { a, b: Math.min(n, a + step - 1) }) + ' · 75%', speed: 0.75, a, b: Math.min(n, a + step - 1), mode: 'all', phrase: true });
  return tr;
}
function trackSecs(trk) { const [a, b] = measureRange(st.score, trk.a, trk.b); return (b - a) / (st.score.tempo * trk.speed / 60); }
const fmt = s => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;
function renderStudy() {
  if (!st.score) return;
  const list = playlistTracks();
  $('#playlist').innerHTML = list.map((trk, i) => `<li class="srow${trk.phrase ? ' phrase' : ''}">
    <button class="ic listen" data-i="${i}" aria-label="${esc(t('listen'))}: ${esc(trk.title)}"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M7 4.5v15l13-7.5z" fill="currentColor"/></svg></button>
    <span class="tt"><b>${esc(trk.title)}</b><small>${fmt(trackSecs(trk))} · ${Math.round(st.score.tempo * trk.speed)} bpm</small></span>
    <button class="ghost sm practice-trk" data-i="${i}">${esc(t('practiceThis'))}</button>
    <button class="ghost sm wav" data-i="${i}" aria-label="${esc(t('exportWav'))}: ${esc(trk.title)}">WAV</button></li>`).join('');
}
function applyTrack(trk, listen) {
  st.loopA = trk.a; st.loopB = trk.b; st.speed = trk.speed;
  $('#speed').value = Math.round(trk.speed * 100); velTxt(Math.round(trk.speed * 100) + '%');
  renderLoopSelects();
  prepare();
  if (listen) {
    const keepGuide = st.guide, keepAcc = st.accomp, keepMet = st.metronome;
    st.guide = trk.mode !== 'along'; st.accomp = trk.mode !== 'melody'; st.metronome = trk.mode === 'along';
    startPractice(true, { loop: st.repeat });
    st.guide = keepGuide; st.accomp = keepAcc; st.metronome = keepMet;
  } else startPractice(false);
}
async function exportTrack(trk) {
  const sc = st.score, inst = INSTRUMENTS[st.instId];
  const range = measureRange(sc, trk.a, trk.b);
  const mem = membros();
  const tracks = sc.parts.map((p, i) => ({ voice: mem.has(i) ? inst.voice : vozDa(p), notes: p.notes, shift: mem.has(i) ? session.shift : 0, gain: mem.has(i) ? 0.85 : 0.45, muted: (trk.mode === 'along' && mem.has(i)) || (trk.mode === 'melody' && !mem.has(i)) }));
  setCoach('Gerando áudio…', 'info');
  const blob = await renderWav(tracks, sc.tempo, trk.speed, range, trk.mode === 'along', sc.timeSig, sc.measureStarts);
  const filename = `${sc.title} - ${trk.title}.wav`.replace(/[\\/:*?"<>|]/g, '');
  try {
    const dl = window.claude?.use ? await window.claude.use('downloads') : null;
    if (dl) { await dl.save({ filename, data: blob }); setCoach('Áudio salvo.', 'good'); return; }
  } catch (e) { /* tenta link */ }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setCoach('Áudio gerado: ' + filename, 'good');
}

// ---------- análise de gravação ----------
let reviewSrc = null;
async function analyseRecording(file) {
  if (!file) return;
  audio();
  $('#rec-status').textContent = 'Decodificando áudio…';
  try {
    const buf = await actx.decodeAudioData(await file.arrayBuffer());
    const res = await analyzeBuffer(buf, st.a4, p => { $('#rec-status').textContent = `Analisando… ${Math.round(p * 100)}%`; });
    if (!res.onsets.length) { $('#rec-status').textContent = 'Nenhuma nota detectada. Grave mais perto do instrumento.'; return; }
    prepare();
    const first = res.onsets[0].t, bps = session.bps;
    judge.reset();
    res.onsets.forEach(o => {
      const fs = o.note.frames, avg = fs.reduce((s, f) => s + f.midi, 0) / fs.length;
      const beat = session.sA + (o.t - first) * bps;
      judge.update(beat);
      judge.onset({ midi: avg, beat, cents: Math.round((avg - Math.round(avg)) * 100) });
    });
    judge.update(session.sB + 2);
    const s = judge.stats();
    session.reviewBuf = buf; session.reviewFrames = res.frames; session.reviewOffset = first;
    st.lastStats = { ...s, title: st.score.title, inst: st.instId, when: Date.now(), bars: `${st.loopA}–${st.loopB}`, speed: st.speed, fromRecording: true };
    renderReport();
    $('#rec-status').textContent = `${res.onsets.length} notas detectadas · ${Math.round(s.accuracy * 100)}% de acertos · ${t('starsLine', { n: s.stars })}.`;
    $('#btn-review').disabled = false;
    updateHUD();
  } catch (e) { $('#rec-status').textContent = 'Não foi possível ler este áudio: ' + e.message; }
}
function startReview() {
  if (!session?.reviewBuf) return;
  audio(); stopAll(true);
  st.mode = 'review';
  const src = actx.createBufferSource(); src.buffer = session.reviewBuf; src.connect(synth.out);
  const t0 = actx.currentTime + 0.1;
  src.start(t0, Math.max(0, session.reviewOffset - 0.4));
  session.reviewT0 = t0 + 0.4 - Math.min(0.4, session.reviewOffset);
  reviewSrc = src;
  $('#overlay').hidden = true; setPlayIcon(true);
}

// ---------- relatório ----------
function renderReport() {
  const s = st.lastStats, el = $('#report');
  const xp = store.get('xp', 0), lvl = 1 + Math.floor(Math.sqrt(xp / 120));
  const days = store.get('days', []);
  let streak = 0; const d = new Date();
  for (;;) { const k = d.toISOString().slice(0, 10); if (days.includes(k)) { streak++; d.setDate(d.getDate() - 1); } else break; }
  const hist = store.get('hist', []);
  const star = on => `<svg viewBox="0 0 24 24" class="star${on ? ' on' : ''}"><path d="M12 2.8l2.8 6 6.5.7-4.9 4.4 1.4 6.4L12 17l-5.8 3.3 1.4-6.4-4.9-4.4 6.5-.7z"/></svg>`;
  let html = `<div class="rep-top"><div class="lvl"><b>${esc(t('level_n', { n: lvl }))}</b><span>${xp.toLocaleString('pt-BR')} XP · ${esc(t('streak', { n: streak }))}</span><div class="bar"><i style="width:${Math.min(100, ((Math.sqrt(xp / 120) % 1) * 100)).toFixed(0)}%"></i></div></div>`;
  if (s) {
    html += `<div class="res"><div class="stars">${star(s.stars > 0)}${star(s.stars > 1)}${star(s.stars > 2)}</div>
      <div class="big">${Math.round(s.accuracy * 100)}%<small>${esc(t('accuracy'))}${s.fromRecording ? ' · gravação' : ''}</small></div>
      <ul class="counts"><li><b>${s.perfect}</b> ${esc(t('perfect'))}</li><li><b>${s.good}</b> ${esc(t('good'))}</li><li><b>${s.wrong}</b> ${esc(t('wrongT'))}</li><li><b>${s.miss}</b> ${esc(t('missT'))}</li><li><b>${s.maxCombo}</b> combo máx.</li><li><b>${s.avgCents == null ? '–' : (s.avgCents > 0 ? '+' : '') + s.avgCents + '¢'}</b> ${esc(t('tuning'))}</li><li><b>${s.avgDt == null ? '–' : (s.avgDt > 0 ? '+' : '') + s.avgDt + ' ms'}</b> ${esc(t('timing'))}</li></ul></div></div>`;
    const ms = Object.keys(s.byMeasure).map(Number).sort((a, b) => a - b);
    html += `<h3>${esc(t('byMeasure'))}</h3><div class="heat">${ms.map(m => { const v = s.byMeasure[m], r = v.ok / v.n; return `<button class="cell" data-m="${m}" style="--r:${r.toFixed(2)}" title="${t('measure')} ${m}: ${Math.round(r * 100)}%"><b>${m}</b><small>${Math.round(r * 100)}%</small></button>`; }).join('')}</div><p class="muted">Toque num compasso para praticá-lo em loop a 75%.</p>`;
  } else html += `<p class="muted">Pratique um trecho para ver estrelas, precisão por compasso, afinação e tempo.</p></div>`;
  const ach = [];
  if (hist.some(h => h.stars >= 1)) ach.push('Primeira estrela');
  if (hist.some(h => h.stars === 3)) ach.push('Trecho perfeito');
  if (s && s.maxCombo >= 25) ach.push('Combo 25');
  if (streak >= 3) ach.push('3 dias seguidos');
  if (ach.length) html += `<h3>Conquistas</h3><p class="chips">${ach.map(a => `<span>${esc(a)}</span>`).join('')}</p>`;
  if (hist.length) html += `<h3>${esc(t('history'))}</h3><table class="hist"><thead><tr><th>Peça</th><th>Instrumento</th><th>Compassos</th><th class="r">Andamento</th><th class="r">Precisão</th><th class="r">Estrelas</th></tr></thead><tbody>${hist.slice(0, 10).map(h => `<tr><td>${esc(h.title)}</td><td>${esc(INSTRUMENTS[h.inst]?.name.pt || h.inst)}</td><td>${esc(h.bars)}</td><td class="r">${Math.round(h.speed * 100)}%</td><td class="r">${h.acc}%</td><td class="r">${'★'.repeat(h.stars)}${'☆'.repeat(3 - h.stars)}</td></tr>`).join('')}</tbody></table>`;
  el.innerHTML = html;
}

// ---------- interface ----------
// voz de cada parte no acompanhamento: o instrumento da parte (partitura de concerto) ou piano
const vozDa = p => INSTRUMENTS[p.instrument]?.voice || 'piano';
function ajustarVista() {
  const iv = INSTRUMENTS[st.instId];
  if (st.view === 'highway' && !iv.strings) setView('fall'); else if (iv.strings && st.view === 'fall' && iv.view === 'frets') setView('highway');
}
function renderPartSelect() {
  const sel = $('#part');
  const claves = new Map(detectarFormacao(st.score).pautas.map(x => [x.nome, x.clave]));
  const rot = tk => tk.partes.map(i => st.score.parts[i]).map(p => claves.has(p.name) ? CLEF_SYMBOL[claves.get(p.name)] : '').join('') + ' ' + tk.nome;
  sel.innerHTML = st.tracks.map((tk, k) => `<option value="${k}">${esc(rot(tk).trim())}</option>`).join('');
  sel.value = st.trk;
  renderTrackBar(rot);
}
// tracks: cada instrumento da música é uma track (o canto, o violino; o piano une as duas pautas numa só);
// escolhe-se a que se pratica e as outras tocam juntas como acompanhamento, cada uma podendo ser silenciada
function renderTrackBar(rot) {
  const bar = $('#trk-bar');
  if ((st.tracks || []).length < 2) { bar.innerHTML = ''; return; }
  const SPK = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M3 9h4l5-4v14l-5-4H3zm13.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4zM14 3.2v2.1a7 7 0 0 1 0 13.4v2.1a9 9 0 0 0 0-17.6z" fill="currentColor"/></svg>';
  const MUD = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M3 9h4l5-4v14l-5-4H3zm13.6 3 2.7-2.7-1.4-1.4-2.7 2.7-2.7-2.7-1.4 1.4 2.7 2.7-2.7 2.7 1.4 1.4 2.7-2.7 2.7 2.7 1.4-1.4z" fill="currentColor"/></svg>';
  bar.innerHTML = `<span class="trk-lbl" data-i18n="tracks">${esc(t('tracks'))}</span>` + st.tracks.map((tk, k) => {
    const sel = k === st.trk, muda = !sel && tk.partes.every(i => st.mudas.has(i));
    const pautas = tk.partes.length > 1 ? ` <small>${esc(t('staves', { n: tk.partes.length }))}</small>` : '';
    return `<span class="trk-c${muda ? ' mudo' : ''}"><button class="tk-sel" data-tk="${k}" aria-pressed="${sel}" data-explica="ex_track">${esc(rot(tk).trim())}${pautas}</button>${sel ? '' : `<button class="tk-mute" data-mute="${k}" aria-pressed="${muda}" aria-label="${esc(t(muda ? 'trackUnmute' : 'trackMute', { t: tk.nome }))}" data-explica="ex_trackMute">${muda ? MUD : SPK}</button>`}</span>`;
  }).join('');
}
function updateLoopBadge() {
  const b = $('#loop-badge'); if (!b || !st.score) return;
  const tudo = st.loopA === 1 && st.loopB === st.score.measures;
  b.textContent = tudo && !st.repeat ? '' : `${st.loopA}–${st.loopB}${st.repeat ? ' ↻' : ''}`;
}
function renderLoopSelects() {
  const n = st.score.measures;
  const opts = Array.from({ length: n }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join('');
  $('#loop-a').innerHTML = opts; $('#loop-b').innerHTML = opts;
  $('#loop-a').value = st.loopA; $('#loop-b').value = st.loopB;
}
function renderInstSelect() {
  const lg = getLang();
  $('#inst').innerHTML = ['sopro', 'teclado', 'cordas', 'voz'].map(f => `<optgroup label="${{ sopro: 'Sopros', teclado: 'Teclado', cordas: 'Cordas', voz: 'Voz' }[f]}">${INSTRUMENT_ORDER.filter(id => INSTRUMENTS[id].family === f).map(id => `<option value="${id}">${esc(INSTRUMENTS[id].name[lg] || INSTRUMENTS[id].name.pt)}</option>`).join('')}</optgroup>`).join('');
  $('#inst').value = st.instId;
}
function renderFlags() {
  const svg = { br: '<rect width="30" height="20" fill="#009c3b"/><path d="M15 2.5L27.5 10 15 17.5 2.5 10z" fill="#ffdf00"/><circle cx="15" cy="10" r="4.6" fill="#002776"/>', us: '<rect width="30" height="20" fill="#fff"/>' + [0, 2, 4, 6, 8, 10, 12].map(i => `<rect y="${i * 20 / 13}" width="30" height="${20 / 13}" fill="#b22234"/>`).join('') + '<rect width="13" height="10.8" fill="#3c3b6e"/>', es: '<rect width="30" height="20" fill="#aa151b"/><rect y="5" width="30" height="10" fill="#f1bf00"/>', it: '<rect width="10" height="20" fill="#009246"/><rect x="10" width="10" height="20" fill="#fff"/><rect x="20" width="10" height="20" fill="#ce2b37"/>', fr: '<rect width="10" height="20" fill="#0055a4"/><rect x="10" width="10" height="20" fill="#fff"/><rect x="20" width="10" height="20" fill="#ef4135"/>' };
  $('#flags').innerHTML = LANGS.map(l => `<button class="flag${l.id === getLang() ? ' on' : ''}" data-lang="${l.id}" aria-label="${l.label}" title="${l.label}"><svg viewBox="0 0 30 20" width="26" height="17">${svg[l.flag]}</svg></button>`).join('');
}
function relang(l) {
  setLang(l); store.set('lang', l);
  applyI18n(); renderFlags(); renderInstSelect(); renderStudy(); renderReport(); libUI?.relang(); if (st.score) renderPartSelect();
  if (session && st.mode === 'idle') prepare();
  if (session) { $('#inst-title').textContent = INSTRUMENTS[st.instId].name[l] || INSTRUMENTS[st.instId].name.pt; updateNow(session.cur, session.targets[(session.cur?.idx ?? -1) + 1], null, true); }
  $('#overlay-text').textContent = t('pressPlay');
}

function bind() {
  $('#btn-play').addEventListener('click', togglePlay);
  $('#btn-restart').addEventListener('click', () => { stopAll(true); prepare(); startPractice(false); });
  $('#inst').addEventListener('change', e => { st.instId = e.target.value; store.set('inst', st.instId); stopAll(true); const iv = INSTRUMENTS[st.instId]; if (st.view === 'highway' && !iv.strings) setView('fall'); else if (iv.strings && st.view === 'fall' && iv.view === 'frets') setView('highway'); else prepare(); });
  $('#part').addEventListener('change', e => {
    st.trk = +e.target.value; st.trkPart = null; st.partIdx = st.tracks[st.trk]?.partes[0] ?? 0; stopAll(true);
    st.tracks[st.trk]?.partes.forEach(i => st.mudas.delete(i));
    // partitura de concerto: a track escolhida já diz o instrumento; as duas pautas do piano → piano
    const tk = st.tracks[st.trk];
    const pi = st.score.parts[st.partIdx]?.instrument || (tk?.partes.length > 1 && /piano|teclado|[óo]rg[ãa]o|cravo/i.test(tk.nome) && INSTRUMENTS.piano ? 'piano' : null);
    if (INSTRUMENTS[pi] && pi !== st.instId) { st.instId = pi; $('#inst').value = pi; ajustarVista(); }
    renderPartSelect(); renderStudy(); prepare();
  });
  $('#speed').addEventListener('input', e => { st.speed = +e.target.value / 100; velTxt(e.target.value + '%'); });
  $('#speed').addEventListener('change', () => { const was = st.mode === 'practice'; stopAll(true); prepare(); if (was) startPractice(false); });
  $('#loop-a').addEventListener('change', e => { st.loopA = +e.target.value; if (st.loopB < st.loopA) { st.loopB = st.loopA; $('#loop-b').value = st.loopB; } stopAll(true); prepare(); });
  $('#loop-b').addEventListener('change', e => { st.loopB = +e.target.value; if (st.loopA > st.loopB) { st.loopA = st.loopB; $('#loop-a').value = st.loopA; } stopAll(true); prepare(); });
  $('#repeat').addEventListener('change', e => { st.repeat = e.target.checked; updateLoopBadge(); });
  ['#loop-a', '#loop-b'].forEach(s => $(s).addEventListener('change', updateLoopBadge));
  // celular: abas dos painéis da prática (palco, dedilhado 3D, professor, estudo); setas trocam de aba
  const abas = $$('.pr-tabs [role=tab]');
  const abrirAba = (b, foco) => {
    abas.forEach(x => { const on = x === b; x.setAttribute('aria-selected', String(on)); x.tabIndex = on ? 0 : -1; });
    $('#sec-praticar').dataset.pt = b.dataset.pt; b.classList.remove('novo');
    if (foco) b.focus();
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize'))); // o 3D e o palco medem de novo ao aparecer
  };
  abas.forEach((b, i) => {
    b.addEventListener('click', () => abrirAba(b));
    b.addEventListener('keydown', e => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { e.preventDefault(); abrirAba(abas[(i + d + abas.length) % abas.length], true); } });
  });
  // o professor falou algo enquanto outra aba está aberta: um ponto na aba dele
  new MutationObserver(() => { if ($('#sec-praticar').dataset.pt !== 'prof') $('#pt-prof')?.classList.add('novo'); }).observe($('#coach'), { childList: true, subtree: true, characterData: true });
  $('#trk-bar').addEventListener('click', e => {
    const sel = e.target.closest('[data-tk]'), mu = e.target.closest('[data-mute]');
    if (sel && +sel.dataset.tk !== st.trk) { const s = $('#part'); s.value = sel.dataset.tk; s.dispatchEvent(new Event('change')); return; }
    if (mu) {
      const k = +mu.dataset.mute, ps = st.tracks[k].partes, calar = !ps.every(i => st.mudas.has(i));
      ps.forEach(i => calar ? st.mudas.add(i) : st.mudas.delete(i));
      if (transport) transport.tracks.forEach(tr => { if (ps.includes(tr.parte)) tr.muted = !st.accomp || st.wait || st.mudas.has(tr.parte); });
      renderPartSelect();
      $(`#trk-bar [data-mute="${k}"]`)?.focus();
    }
  });
  $$('[name=mode]').forEach(r => r.addEventListener('change', e => { st.wait = e.target.value === 'wait'; stopAll(true); prepare(); }));
  $$('[name=view]').forEach(r => r.addEventListener('change', e => setView(e.target.value)));
  $('#guide').addEventListener('change', e => { st.guide = e.target.checked; if (transport?.tracks[0] && st.mode === 'practice') transport.tracks[0].muted = !st.guide || st.wait; });
  $('#accomp').addEventListener('change', e => { st.accomp = e.target.checked; if (transport && st.mode === 'practice') transport.tracks.slice(1).forEach(tr => { tr.muted = !st.accomp || st.wait || st.mudas.has(tr.parte); }); });
  $('#metro').addEventListener('change', e => { st.metronome = e.target.checked; if (transport) transport.metronome = st.metronome && !st.wait; });
  $('#level').addEventListener('change', e => { st.level = e.target.value; store.set('level', st.level); stopAll(true); prepare(); });
  $('#in-select').addEventListener('change', async e => {
    st.input = e.target.value; micStop();
    // o som continua: antes o "Ouvir a melodia" era desligado sem aviso ao escolher o microfone, e o play ficava mudo
    if (st.input === 'mic') { audio(); if (await micStart()) setCoach(t('micHeadphones'), 'warn'); }
    if (st.input === 'midi') midiStart();
    $('#keys-help').hidden = st.input !== 'keys';
    $('#lat-ctl').hidden = st.input !== 'mic';
  });
  $('#latency').addEventListener('input', e => { st.latency = +e.target.value; $('#latency-v').textContent = st.latency; store.set('latency', st.latency); });
  $('#a4').addEventListener('change', e => { st.a4 = Math.max(415, Math.min(466, +e.target.value || 440)); if (synth) synth.a4 = st.a4; });
  $('#names').addEventListener('change', e => { st.names = e.target.value; store.set('names', st.names); prepare(); });
  $('#staff-show').value = st.staffShow;
  $('#staff-show').addEventListener('change', e => { st.staffShow = e.target.value; store.set('staffShow', st.staffShow); prepare(); });
  $('#transpose').addEventListener('change', e => { st.transpose = Math.max(-24, Math.min(24, parseInt(e.target.value, 10) || 0)); stopAll(true); prepare(); });
  $('#flags').addEventListener('click', e => { const b = e.target.closest('[data-lang]'); if (b) relang(b.dataset.lang); });
  // seções
  $('#nav').addEventListener('click', e => { const b = e.target.closest('[data-sec]'); if (b) go(b.dataset.sec); });
  // faixas de estudo
  $('#playlist').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    const trk = playlistTracks()[+b.dataset.i];
    if (b.classList.contains('listen')) applyTrack(trk, true);
    else if (b.classList.contains('practice-trk')) applyTrack(trk, false);
    else if (b.classList.contains('wav')) exportTrack(trk);
  });
  // gravação
  $('#rec-file').addEventListener('change', e => analyseRecording(e.target.files[0]));
  $('#btn-review').addEventListener('click', startReview);
  // relatório: compasso → loop
  $('#report').addEventListener('click', e => { const c = e.target.closest('.cell'); if (!c) return; const m = +c.dataset.m; st.loopA = m; st.loopB = m; st.speed = 0.75; st.repeat = true; $('#repeat').checked = true; $('#speed').value = 75; velTxt('75%'); renderLoopSelects(); updateLoopBadge(); prepare(); go('praticar'); });
}
function setView(v) {
  st.view = v;
  $$('[name=view]').forEach(r => { r.checked = r.value === v; });
  stopAll(true); prepare();
}

// ---------- seções ----------
function go(name, { focus = true } = {}) {
  if (!document.getElementById('sec-' + name)) name = 'biblioteca';
  section = name; document.body.dataset.sec = name; // o celular esconde o player na prática (lá os controles são outros)
  $$('.sec').forEach(x => { x.hidden = x.id !== 'sec-' + name; });
  $$('#nav [data-sec]').forEach(b => b.setAttribute('aria-current', b.dataset.sec === name ? 'page' : 'false'));
  if (name === 'progresso') renderReport();
  if (name === 'praticar' && !st.score) loadDemo();
  window.scrollTo({ top: 0 });
  if (focus) $('#sec-' + name)?.focus({ preventScroll: true });
  hooks.section.forEach(fn => fn(name));
}
const hooks = { section: [] };
function loadDemo() { const d = DEMOS[0]; loadSong({ id: DEMO + d.id, title: d.title, composer: d.composer, kind: 'demo' }, d.text); }

// interface usada pela Biblioteca (player) e pelo modo servidor
const app = {
  store, t, go,
  on(ev, fn) { (hooks[ev] ||= []).push(fn); },
  hasScore: () => !!st.score,
  currentSongId: () => st.song?.id || null,
  instrument: () => st.instId,
  getState: () => st,
  loadSong,
  mode: () => st.mode,
  listen(from = 0) {
    if (!st.score) return;
    const full = st.loopA === 1 && st.loopB === st.score.measures && st.speed === 1;
    const resume = from === 'resume' && session?.pausedBeat != null && full ? session.pausedBeat : null;
    if (!full) { st.loopA = 1; st.loopB = st.score.measures; st.speed = 1; $('#speed').value = 100; velTxt('100%'); renderLoopSelects(); prepare(); }
    else if (!session) prepare();
    const f = typeof from === 'number' ? from : 0;
    startPractice(true, { from: resume ?? (session.sA + f * (session.sB - session.sA)), loop: false, player: true });
  },
  pause() { if (st.mode === 'listen') stopAll(true); },
  stop() { stopAll(true); if (session) session.pausedBeat = undefined; },
  progress() {
    if (!session || !st.score) return null;
    const total = (session.sB - session.sA) / session.bps;
    let beat = st.mode === 'idle' ? (session.pausedBeat ?? session.sA) : currentBeat();
    const cur = Math.max(0, Math.min(total, (beat - session.sA) / session.bps));
    return { frac: total ? cur / total : 0, cur, total };
  },
  seek(f) { if (st.mode === 'listen' && transport) transport.seek(session.sA + f * (session.sB - session.sA)); },
  seekIdle(f) { if (session) session.pausedBeat = session.sA + f * (session.sB - session.sA); },
  exportWav() { if (st.score) exportTrack(playlistTracks()[0]); },
  setCoach,
  refreshOMR: () => libUI?.refreshProvider(),
  // depois de importar ou praticar, o saldo de créditos e as notificações se atualizam
  avisos: () => srv?.atualizarAvisos?.(),
  // importação que terminou (ou pausou) em segundo plano: atualiza a lista
  recarregarBiblioteca: () => libUI?.recarregar?.()
};

function boot() {
  setLang(store.get('lang', 'pt'));
  stage = new Stage($('#stage'));
  fing3d = new Fingering3D($('#three'));
  renderFlags(); renderInstSelect(); applyI18n(); bind(); initDicas(t);
  $('#level').value = st.level; $('#names').value = st.names; $('#latency').value = st.latency; $('#latency-v').textContent = st.latency;
  if (INSTRUMENTS[st.instId].view === 'frets') st.view = 'highway';
  $$('[name=view]').forEach(r => { r.checked = r.value === st.view; });
  loadDemo();
  renderReport();
  requestAnimationFrame(frame);
  $('#keys-help').hidden = true; $('#lat-ctl').hidden = true;
  libUI = createLibraryUI(app);
  go('biblioteca', { focus: false });
  // a tela "Carregando…" só sai depois de o servidor dizer se há sessão: sem login, nada do app aparece
  initServer(app).then(s => {
    srv = s;
    document.body.classList.add('ready');
    if (!s) return libUI.start(new LocalLibrary());
    // com troca de senha pendente, a biblioteca só abre depois da troca (o servidor recusa o resto até lá)
    s.onLogin = () => { if (!s.started) { s.started = true; libUI.start(new ServerLibrary()); } };
    if (s.user && !s.user.trocar_senha) s.onLogin();
  });
}
boot();
