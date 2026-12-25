/**
 * Interromper a fala falando por cima ("barge-in").
 *
 * O microfone também ouve a caixa de som. Quando se sabe o que está tocando
 * (voz natural e Piper), o detector compara cada instante com o som original:
 * o que passa do eco esperado é a pessoa, mesmo falando no mesmo volume. Sem
 * isso, aprende o volume do eco e só aceita um som claramente mais alto.
 */
const TRIGGER = 3; // 300 ms de voz nas últimas 5 janelas de 100 ms
const RECENT = 5;
const HISTORY = 150;
const CALIBRATION = 15; // 1,5 s: o som demora a sair, e a primeira medida seria só silêncio
const LOUD_CALIBRATION = 8;
const BASE_FACTOR = 1.6;
const MAX_FACTOR = 2.8;
const MAX_LAG = 12; // o programa de som leva até 1,2 s para começar
const LAG_SAMPLES = 12;
const AUDIBLE = 0.01;
const MIN_GAINS = 8;
// Medidos com fala sintetizada (voz da pessoa de -6 a +6 dB do eco): cortam quase sempre a partir do mesmo volume
const GAIN_AT = 0.6;
const KNOWN_SOUND = 0.45; // sabendo o que toca, basta 15% acima do esperado

const quantile = (list, q) => { const s = [...list].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(s.length * q))] ?? 0; };

/** Semelhança entre duas curvas de volume, de -1 a 1. */
function likeness(a, b) {
  const mean = (l) => l.reduce((x, y) => x + y, 0) / l.length;
  const ma = mean(a); const mb = mean(b);
  let ab = 0; let aa = 0; let bb = 0;
  for (let i = 0; i < a.length; i++) { const x = a[i] - ma; const y = b[i] - mb; ab += x * y; aa += x * x; bb += y * y; }
  return aa && bb ? ab / Math.sqrt(aa * bb) : 0;
}

export class BargeInDetector {
  constructor() {
    this.echo = [];
    this.loud = 0;
    this.factor = BASE_FACTOR;
    this.gains = [];
    this.lag = null;
    this.begin();
  }

  /** Nova fala. O eco aprendido continua valendo, mas a desconfiança de um alarme falso vai passando. */
  begin() {
    this.recent = [];
    this.heard = [];
    this.clip = null;
    this.factor = Math.max(BASE_FACTOR, this.factor - 0.2);
  }

  get calibrated() {
    return this.loud >= LOUD_CALIBRATION || this.echo.length >= CALIBRATION;
  }

  /** Volume a partir do qual é a pessoa, e não o eco. */
  threshold(noise) {
    return Math.max(noise, quantile(this.echo, 0.95) * this.factor);
  }

  /** Quanto de eco se espera agora, pelo som original. @returns {number|null} null enquanto não dá para saber */
  _expected(level, { levels, at }) {
    if (this.clip !== levels) { this.clip = levels; this.heard = []; }
    const now = Math.floor(at / 100);
    this.heard.push([now, level]);
    if (this.heard.length > 40) this.heard.shift();
    if (this.heard.length >= LAG_SAMPLES && (this.lag === null || this.heard.length % 5 === 0)) {
      const mic = this.heard.map(([, l]) => l);
      let best = [0.6, this.lag];
      for (let lag = 0; lag <= MAX_LAG; lag++) {
        const r = likeness(mic, this.heard.map(([t]) => levels[t - lag] ?? 0));
        if (r > best[0]) best = [r, lag];
      }
      if (best[1] !== null && this.lag === null) {
        for (const [t, l] of this.heard) this._gain(l, levels[t - best[1]] ?? 0);
      }
      this.lag = best[1];
    }
    if (this.lag === null) return null;
    const i = now - this.lag;
    if (this.gains.length < MIN_GAINS) { this._gain(level, levels[i] ?? 0); return null; }
    // Uma janela para cada lado: o relógio não é exato, e a sala segura o som por um instante
    const source = Math.max(levels[i - 1] ?? 0, levels[i] ?? 0, levels[i + 1] ?? 0, (levels[i - 2] ?? 0) * 0.5);
    return { eco: source * quantile(this.gains, GAIN_AT), agora: levels[i] ?? 0 };
  }

  _gain(level, source) {
    if (source < AUDIBLE) return;
    this.gains = [...this.gains, level / source].slice(-HISTORY);
  }

  /**
   * @param {number} level - volume de uma janela de 100 ms
   * @param {{ noise: number, playing: boolean, reference?: { levels: number[], at: number }|null }} now - `playing`: já há
   *   som saindo; `reference`: volume do som original a cada 100 ms, e há quantos ms ele começou
   * @returns {boolean} true quando a pessoa começou a falar
   */
  push(level, { noise, playing, reference = null }) {
    const expected = playing && reference ? this._expected(level, reference) : null;
    if (playing && !expected && !this.calibrated) {
      this._learn(level, noise);
      return false;
    }
    const limit = !playing ? noise : expected ? Math.max(noise, expected.eco * (this.factor - KNOWN_SOUND)) : this.threshold(noise);
    const voice = level > limit;
    this.recent = [...this.recent, voice].slice(-RECENT);
    // Perto do limite pode ser a pessoa falando baixo: aprender com isso deixaria o detector surdo
    if (playing && level < limit * 0.8) {
      this._learn(level, noise);
      if (expected) this._gain(level, expected.agora);
    }
    return this.recent.filter(Boolean).length >= TRIGGER;
  }

  _learn(level, noise) {
    this.echo = [...this.echo, level].slice(-HISTORY);
    if (level > noise) this.loud += 1;
  }

  /** O que interrompeu era o próprio eco: exige uma voz mais alta por algumas falas. */
  wasEcho() {
    this.factor = Math.min(MAX_FACTOR, this.factor + 0.6);
  }
}

const words = (s) => String(s).toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').match(/[a-z0-9]+/g) ?? [];

/** O texto ouvido é só um pedaço do que o Jarvis estava dizendo? */
export function soundsLikeEcho(heard, spoken) {
  const list = words(heard);
  if (list.length === 0) return true;
  const said = ` ${words(spoken).join(' ')} `;
  if (said.includes(` ${list.join(' ')} `)) return true;
  const known = new Set(words(spoken));
  return list.length >= 3 && list.filter((w) => known.has(w)).length / list.length >= 0.8;
}
