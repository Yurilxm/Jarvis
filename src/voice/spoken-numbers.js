/** Números, horas, datas e unidades por extenso: a voz natural tropeça em algarismos. */
const UNITS = ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze', 'treze', 'catorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const TENS = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const HUNDREDS = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos', 'setecentos', 'oitocentos', 'novecentos'];
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];

/** @param {number} n - inteiro de 0 a 999.999.999 */
export function inWords(n, feminine = false) {
  const gender = (w) => (feminine ? w.replace(/^um$/, 'uma').replace(/^dois$/, 'duas').replace(/entos$/, 'entas') : w);
  if (n < 20) return gender(UNITS[n]);
  if (n < 100) return TENS[Math.floor(n / 10)] + (n % 10 ? ` e ${gender(UNITS[n % 10])}` : '');
  if (n === 100) return 'cem';
  if (n < 1000) return gender(HUNDREDS[Math.floor(n / 100)]) + (n % 100 ? ` e ${inWords(n % 100, feminine)}` : '');
  const [size, one, many] = n < 1e6 ? [1000, 'mil', 'mil'] : [1e6, 'um milhão', 'milhões'];
  const head = Math.floor(n / size);
  const rest = n % size;
  const joined = rest && (rest < 100 || rest % 100 === 0) ? ' e ' : rest ? ' ' : '';
  return `${head === 1 ? one : `${inWords(head, feminine && size === 1000)} ${many}`}${joined}${rest ? inWords(rest, feminine) : ''}`;
}

const digits = (s) => [...s].map((d) => UNITS[Number(d)]).join(' ');
const whole = (s, f) => { const flat = s.replace(/\./g, ''); return flat.length > 9 || /^0\d/.test(flat) ? digits(flat) : inWords(Number(flat), f); };
const FEMININE = /^\s+(?:\p{L}+\s+)?(?:tarefas?|mensagens|mensagem|branches|branch|pastas?|horas?|notas?|pessoas?|vezes|vez|semanas?|músicas?|reuniões|reunião|janelas?|linhas?|fotos?|páginas?|falhas?|alterações|alteração|rotinas?|ações|ação|issues?|quarentenas?)(?!\p{L})/iu;
const NUMBER = '\\d{1,3}(?:\\.\\d{3})+|\\d+';
const UNIT_NAMES = { GB: 'giga', MB: 'mega', KB: 'quilobytes', TB: 'tera', km: 'quilômetros', kg: 'quilos', ms: 'milissegundos', min: 'minutos', '°C': 'graus' };

/** @param {string} text @returns {string} */
export function numbersToWords(text) {
  return String(text)
    .replace(/\b(\d{1,2})(?::|h)(\d{2})\b(?!:)/g, (all, h, m) => (Number(h) < 24 && Number(m) < 60 ? `${inWords(Number(h), true)}${Number(m) ? ` e ${inWords(Number(m))}` : Number(h) === 1 ? ' hora' : ' horas'}` : all))
    .replace(/\b(\d{1,2})h\b/g, (all, h) => (Number(h) < 24 ? `${inWords(Number(h), true)} hora${Number(h) === 1 ? '' : 's'}` : all))
    .replace(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?\b/g, (all, d, m, y) => (d >= 1 && d <= 31 && m >= 1 && m <= 12 ? `${Number(d) === 1 ? 'primeiro' : inWords(Number(d))} de ${MONTHS[m - 1]}${y ? ` de ${inWords(Number(y))}` : ''}` : all))
    .replace(new RegExp(`R\\$\\s*(${NUMBER})(?:,(\\d{2}))?`, 'g'), (_, a, c) => `${whole(a)} ${Number(a.replace(/\./g, '')) === 1 ? 'real' : 'reais'}${Number(c) ? ` e ${inWords(Number(c))} centavos` : ''}`)
    .replace(/#(?=\d)/g, 'número ')
    .replace(/\b\d+(?:\.\d+){2,}\b/g, (v) => /^\d{1,3}(?:\.\d{3})+$/.test(v) ? v : v.split('.').map((p) => whole(p)).join(' ponto ')) // versão ou IP
    .replace(new RegExp(`(?<![\\p{L}\\d])(${NUMBER})(?:,(\\d{1,3}))?(\\s*%|\\s*(?:GB|MB|KB|TB|km|kg|ms|min|°C)(?!\\p{L}))?`, 'gu'), (all, a, dec, unit, at, full) => {
      const kind = unit?.trim();
      const name = kind === '%' ? ' por cento' : kind ? ` ${UNIT_NAMES[kind]}` : '';
      return `${whole(a, !kind && FEMININE.test(full.slice(at + all.length)))}${dec ? ` vírgula ${whole(dec)}` : ''}${name}`;
    });
}
