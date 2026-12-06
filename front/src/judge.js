// Tocata — avaliação nota a nota, pontuação, combo, estrelas e dicas
export const LEVELS = {
  iniciante: { cents: 50, perfectMs: 100, goodMs: 180 },
  intermediario: { cents: 35, perfectMs: 80, goodMs: 150 },
  avancado: { cents: 20, perfectMs: 60, goodMs: 110 }
};

export class Judge {
  constructor(targets, opts = {}) {
    this.level = LEVELS[opts.level || 'intermediario'];
    this.wait = !!opts.wait;
    this.octaveOk = !!opts.octaveOk;
    this.bps = opts.bps || 1.6;
    this.targets = targets.map((n, i) => ({ ...n, idx: i, state: 'pending' }));
    this.score = 0; this.combo = 0; this.maxCombo = 0;
    this.listeners = [];
    this.lastIdx = 0;
  }
  on(fn) { this.listeners.push(fn); }
  emit(ev) { this.listeners.forEach(f => f(ev)); }
  msToBeats(ms) { return ms / 1000 * this.bps; }
  reset() {
    this.targets.forEach(t => { t.state = 'pending'; delete t.dt; delete t.cents; delete t.played; delete t.wrongPlayed; });
    this.score = 0; this.combo = 0; this.maxCombo = 0; this.lastIdx = 0;
  }
  pitchMatch(played, target) {
    const d = played - target;
    const tol = 0.5; // mesmo semitom; a afinação (cents) é avaliada à parte
    if (Math.abs(d) <= tol) return true;
    if (this.octaveOk) { const r = ((d % 12) + 12) % 12; return r <= tol || 12 - r <= tol; }
    return false;
  }
  // próxima nota pendente (modo espera)
  nextPending() { for (let i = this.lastIdx; i < this.targets.length; i++) if (this.targets[i].state === 'pending') { this.lastIdx = i; return this.targets[i]; } return null; }
  // evento de ataque: {midi (pode ser fracionário), beat, cents?}
  onset(ev) {
    let cand = null;
    if (this.wait) cand = this.nextPending();
    else {
      const win = this.msToBeats(this.level.goodMs);
      let bestD = Infinity;
      for (let i = Math.max(0, this.lastIdx - 2); i < this.targets.length; i++) {
        const t = this.targets[i];
        if (t.start > ev.beat + win) break;
        if (t.state !== 'pending') continue;
        const d = Math.abs(ev.beat - t.start);
        if (d <= win && d < bestD) {
          // prefere a nota cuja altura bate
          const bonus = this.pitchMatch(ev.midi, t.midi) ? 0 : win * 0.5;
          if (d + bonus < bestD) { bestD = d + bonus; cand = t; }
        }
      }
    }
    if (!cand) { this.emit({ kind: 'extra', played: ev.midi }); return null; }
    if (this.pitchMatch(ev.midi, cand.midi)) {
      const dtMs = this.wait ? 0 : (ev.beat - cand.start) / this.bps * 1000;
      const late = !!cand.wrongPlayed;
      const inTune = ev.cents == null || Math.abs(ev.cents) <= this.level.cents;
      const grade = this.wait ? (late || !inTune ? 'good' : 'perfect') : (Math.abs(dtMs) <= this.level.perfectMs && !late && inTune ? 'perfect' : 'good');
      cand.state = grade; cand.dt = Math.round(dtMs); cand.played = Math.round(ev.midi);
      if (ev.cents != null) cand.cents = ev.cents;
      this.combo++; this.maxCombo = Math.max(this.maxCombo, this.combo);
      const mult = Math.min(4, 1 + Math.floor(this.combo / 10));
      this.score += (grade === 'perfect' ? 100 : 60) * mult;
      const octave = Math.abs(Math.round(ev.midi) - cand.midi) >= 11;
      this.emit({ kind: grade, target: cand, dtMs: cand.dt, cents: ev.cents, octave, mult });
      if (!this.wait && Math.abs(dtMs) > this.level.perfectMs) this.emit({ kind: dtMs < 0 ? 'early' : 'late', target: cand, dtMs: Math.round(dtMs) });
      if (ev.cents != null && Math.abs(ev.cents) > this.level.cents * 0.6) this.emit({ kind: ev.cents > 0 ? 'sharp' : 'flat', target: cand, cents: ev.cents });
      return cand;
    }
    cand.wrongPlayed = Math.round(ev.midi);
    this.combo = 0;
    this.emit({ kind: 'wrong', target: cand, played: Math.round(ev.midi) });
    return cand;
  }
  // avança o relógio: fecha notas cuja janela passou
  update(beat) {
    if (this.wait) return;
    const win = this.msToBeats(this.level.goodMs);
    for (let i = this.lastIdx; i < this.targets.length; i++) {
      const t = this.targets[i];
      if (t.start + win > beat) break;
      if (t.state === 'pending') {
        t.state = t.wrongPlayed != null ? 'wrong' : 'miss';
        this.combo = 0;
        this.emit({ kind: t.state === 'wrong' ? 'wrong-final' : 'miss', target: t, played: t.wrongPlayed });
      }
      if (i === this.lastIdx) this.lastIdx++;
    }
  }
  done() { return this.targets.every(t => t.state !== 'pending'); }
  stats() {
    const n = this.targets.length || 1;
    const c = { perfect: 0, good: 0, wrong: 0, miss: 0, pending: 0 };
    this.targets.forEach(t => { c[t.state]++; });
    const judged = n - c.pending || 1;
    const acc = (c.perfect + 0.6 * c.good) / judged;
    const stars = acc >= 0.95 ? 3 : acc >= 0.8 ? 2 : acc >= 0.6 ? 1 : 0;
    const byMeasure = {};
    this.targets.forEach(t => {
      if (t.state === 'pending') return;
      const m = byMeasure[t.measure] || (byMeasure[t.measure] = { ok: 0, n: 0 });
      m.n++; if (t.state === 'perfect') m.ok += 1; else if (t.state === 'good') m.ok += 0.6;
    });
    const cents = this.targets.filter(t => t.cents != null).map(t => t.cents);
    const avgCents = cents.length ? Math.round(cents.reduce((s, v) => s + v, 0) / cents.length) : null;
    const dts = this.targets.filter(t => t.dt != null && !this.wait).map(t => t.dt);
    const avgDt = dts.length ? Math.round(dts.reduce((s, v) => s + v, 0) / dts.length) : null;
    return { ...c, total: n, accuracy: acc, stars, score: this.score, maxCombo: this.maxCombo, byMeasure, avgCents, avgDt, xp: Math.round(this.score / 10) };
  }
}

// Gera eventos de um "aluno simulado" para demonstração (erros e desvios realistas)
export function simulateStudent(targets, bps, skill = 0.8, seed = 7) {
  let s = seed;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const gauss = () => (rnd() + rnd() + rnd() - 1.5) / 1.5;
  const evs = [];
  const pSkip = (1 - skill) * 0.2, pWrong = (1 - skill) * 0.5;
  targets.forEach(t => {
    const r = rnd();
    if (r < pSkip) return; // esquece a nota
    let midi = t.midi;
    if (r < pSkip + pWrong) midi += rnd() < 0.5 ? -1 : (rnd() < 0.6 ? 1 : 2);
    const dtMs = gauss() * (320 - skill * 220);
    const cents = Math.round(gauss() * (100 - skill * 50));
    evs.push({ midi: midi + cents / 100, cents, beat: t.start + dtMs / 1000 * bps });
  });
  return evs.sort((a, b) => a.beat - b.beat);
}
