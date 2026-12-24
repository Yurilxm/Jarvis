import { normalize } from '../voice/intentMatcher.js';

/** Datas e números falados: "dia 25", "amanhã", "sexta que vem", "vinte e cinco". */
const UNITS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19 };
const TENS = { vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90, cem: 100 };
const WORD = `(?:(?:${Object.keys(TENS).join('|')})(?: e (?:${Object.keys(UNITS).join('|')}))?|${Object.keys(UNITS).join('|')})`;

/** Troca os números por extenso por algarismos. O texto precisa estar normalizado. */
export const digits = (t) => t.replace(new RegExp(`\\b${WORD}\\b`, 'g'), (w) => (/^(um|uma)$/.test(w) ? w : String(w.split(' e ').reduce((s, x) => s + (TENS[x] ?? UNITS[x]), 0))));

const MONTHS = ['janeiro', 'fevereiro', 'marco', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const WEEK = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
const N = `(\\d{1,2}|primeiro|${WORD})`;
const DATE = new RegExp(`\\b(?:(?:n[oa]|para o|para a|para|em|ate) )?(?:` + [
  '(depois de amanha)', '(amanha)', '(hoje)', '(?:dia de |vespera de )?(natal|ano novo)(?= (?:as|a|de manha|cedo)\\b|$)',
  `(?:dia )?${N} (?:de |do mes de )(${MONTHS.join('|')})(?: de (20\\d\\d))?`, `dia ${N}(?!\\d| horas?| minutos?)`,
  `(?:(?:proxim[oa]|ess[ea]|nest[ea]) )?(${WEEK.join('|')})(?:[ -]feira)?(?: que vem)?(?! (?:vez|parte|fase|via|opcao|etapa))`,
].join('|') + ')\\b');

/**
 * @param {string} t - texto normalizado
 * @returns {{ data: Date, trecho: string }|null} meia-noite do dia; a data que já passou é a próxima
 */
export function dateOf(t, now = Date.now()) {
  const m = t.match(DATE);
  if (!m) return null;
  const [trecho, after, tomorrow, today, feast, day, month, year, onlyDay, week] = m;
  const base = new Date(now);
  base.setHours(0, 0, 0, 0);
  const plus = (n) => { const d = new Date(base); d.setDate(d.getDate() + n); return d; };
  const number = (s) => (s === 'primeiro' ? 1 : Number(digits(s)) || UNITS[s]);
  const fixed = (d, mo, y) => {
    let r = new Date(y ?? base.getFullYear(), mo, d);
    if (r.getDate() !== d) return null; // 31 de fevereiro
    if (!y && r < base) r = new Date(base.getFullYear() + 1, mo, d);
    return r;
  };
  let data = null;
  if (after) data = plus(2);
  else if (tomorrow) data = plus(1);
  else if (today) data = plus(0);
  else if (feast) data = feast === 'natal' ? fixed(25, 11) : fixed(1, 0);
  else if (day) data = fixed(number(day), MONTHS.indexOf(month), year ? Number(year) : undefined);
  else if (onlyDay) {
    const d = number(onlyDay);
    // Dia 31 num mês de 30: o próximo mês que tiver esse dia
    for (let i = 0; i < 4 && !data; i++) {
      const r = new Date(base.getFullYear(), base.getMonth() + i, d);
      if (r.getDate() === d && r >= base) data = r;
    }
  } else if (week) data = plus(((WEEK.indexOf(week) - base.getDay() + 7) % 7) || 7);
  return data && { data, trecho: trecho.trim() };
}

/** Tira do texto original um trecho achado no texto normalizado, palavra por palavra. */
export function without(said, trecho) {
  const words = String(said).split(/\s+/);
  const wanted = trecho.split(' ');
  const flat = words.map((w) => normalize(w));
  for (let i = 0; i + wanted.length <= words.length; i++) if (wanted.every((w, j) => flat[i + j] === w)) return [...words.slice(0, i), ...words.slice(i + wanted.length)].join(' ');
  return said;
}
