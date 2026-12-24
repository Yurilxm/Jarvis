/**
 * Interromper a fala falando por cima ("barge-in").
 *
 * O microfone também ouve a caixa de som. Por isso o detector aprende o volume
 * do eco enquanto o Jarvis fala, e só considera interrupção um som claramente
 * mais alto que ele. Com fone não há eco, e a voz normal já basta.
 */
const TRIGGER = 3; // 300 ms de voz nas últimas 5 janelas de 100 ms
const RECENT = 5;
const HISTORY = 150;
const CALIBRATION = 15; // 1,5 s: o som demora a sair, e a primeira medida seria só silêncio
const LOUD_CALIBRATION = 8;
const MAX_FACTOR = 4;

export class BargeInDetector {
  constructor() {
    this.echo = [];
    this.loud = 0;
    this.factor = 1.6;
    this.begin();
  }

  /** Nova fala. O eco aprendido continua valendo. */
  begin() {
    this.recent = [];
  }

  get calibrated() {
    return this.loud >= LOUD_CALIBRATION || this.echo.length >= CALIBRATION;
  }

  /** Volume a partir do qual é a pessoa, e não o eco. */
  threshold(noise) {
    const sorted = [...this.echo].sort((a, b) => a - b);
    const echo = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
    return Math.max(noise, echo * this.factor);
  }

  /**
   * @param {number} level - volume de uma janela de 100 ms
   * @param {{ noise: number, playing: boolean }} now - `playing`: já há som saindo
   * @returns {boolean} true quando a pessoa começou a falar
   */
  push(level, { noise, playing }) {
    if (playing && !this.calibrated) {
      this._learn(level, noise);
      return false;
    }
    const voice = level > (playing ? this.threshold(noise) : noise);
    this.recent = [...this.recent, voice].slice(-RECENT);
    if (playing && !voice) this._learn(level, noise);
    return this.recent.filter(Boolean).length >= TRIGGER;
  }

  _learn(level, noise) {
    this.echo = [...this.echo, level].slice(-HISTORY);
    if (level > noise) this.loud += 1;
  }

  /** O que interrompeu era o próprio eco: exige uma voz mais alta daqui em diante. */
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
