import { normalize } from '../voice/intentMatcher.js';
import { listTvs } from './store.js';
import { knownTitles } from './titles.js';

/**
 * "Entra na série Naruto, temporada 2, episódio 5, no minuto 10", "coloca o
 * filme tal no minuto 30". Sem o minuto, é do início.
 */
const UNIT = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, onze: 11, doze: 12, treze: 13, quatorze: 14, catorze: 14, quinze: 15, dezesseis: 16, dezessete: 17, dezoito: 18, dezenove: 19 };
const TEN = { vinte: 20, trinta: 30, quarenta: 40, cinquenta: 50, sessenta: 60, setenta: 70, oitenta: 80, noventa: 90, cem: 100 };
const ORDER = { primeir: 1, segund: 2, terceir: 3, quart: 4, quint: 5, sext: 6, setim: 7, oitav: 8, non: 9, decim: 10 };
const U = Object.keys(UNIT).sort((a, b) => b.length - a.length).join('|');
const N = `(?:\\d{1,4}|(?:${Object.keys(TEN).join('|')})(?: e (?:${U}))?|${U})`;
const O = `(?:\\d{1,2}[ao]?|(?:${Object.keys(ORDER).join('|')})[ao])`;
function number(s) {
  if (/^\d+/.test(s)) return parseInt(s, 10);
  if (/^\w+[ao]$/.test(s) && ORDER[s.slice(0, -1)]) return ORDER[s.slice(0, -1)];
  return s.split(' e ').reduce((sum, w) => sum + (UNIT[w] ?? TEN[w] ?? 0), 0);
}
const PLACE = /\b(?:(?:la|ai|aqui) )?(?:n[oa]|d[oa]|pel[oa]|pr[oa]) (?:minha |meu )?(?:aplicativo )?(?:brasil tv|tv brasil|tv ?box|tv|televisao|televisor)\b/g;
const VERB = /^(?:(?:entao|agora|ai|e|ah|ta|ok|certo|isso|sim|beleza|bom|eu quero que voce|quero que voce|voce pode|pode|da pra|consegue) )*(?:entr\w+|coloc\w+|bot(?:a|ar|e|o)|poe|por|abr\w+|solt\w+|toc(?:a|ar|que)|assist\w+|v(?:ai|a|er)|ir|pul(?:a|ar|e)|pass(?:a|ar|e)|volt(?:a|ar|e)|quero (?:ver|assistir|que (?:coloque|entre|abra)))\b/;

const plainName = (s) => normalize(s).replace(/[^a-z0-9]+/g, ' ').trim();
/** @param {string} t - Frase normalizada, sem o chamado. @returns {object|null} */
export function titleRequest(t, { hasTv = listTvs().length > 0, near = false, known = knownTitles } = {}) {
  // "A Cabana pra mim no minuto 25": sem o verbo, só falando da TV há pouco ou de um título já visto
  const loose = t.replace(/ (?:pra|para) mim\b/g, '');
  if (hasTv && !VERB.test(t.trim()) && /\bminuto \w+|\b\w+ minutos?\b|\bepisodio \w+/.test(t) && !/^(?:me |lembr|avis|falt|quanto|que |qual|daqui|em |espera)/.test(t) && (near || known().some((k) => loose.startsWith(plainName(k))))) t = `coloca ${loose}`;
  let s = ` ${t.replace(/[,;:.!?]+/g, ' ')} `.replace(/(\d+)[ªº°]/g, '$1').replace(/\s+/g, ' ');
  if (s.split(' ').length > 40 || /\b(nao|computador|pc|navegador|you ?tube|netflix|lembr\w+|avis\w+|agenda|mensagem|whats ?app|projetos?|reuniao)\b/.test(s) || !VERB.test(s.trim())) return null;
  const onTv = near || /\b(tv|televisao|televisor)\b/.test(s);
  const take = (...res) => { for (const re of res) { const m = s.match(re); if (m) { s = `${s.slice(0, m.index)} | ${s.slice(m.index + m[0].length)}`; return m; } } return null; };
  s = s.replace(PLACE, ' ');
  const link = '(?:(?:e )?(?:n[oa]|d[oa]|pr[oa]|para [oa]|em|a partir d[oa]|ai(?: eu)?(?: \\w+)?|[oa]) )*';
  const season = take(new RegExp(`\\b${link}temporada (${N})\\b`), new RegExp(`\\b${link}(${O}) temporada\\b`));
  const episode = take(new RegExp(`\\b${link}(?:episodio|capitulo|ep) (?:numero )?(${N})\\b`), new RegExp(`\\b${link}(${O}) (?:episodio|capitulo)\\b`));
  const hour = take(new RegExp(`\\b(?:(?:em|com|a|as|aos|n[ao]|d[ao]|a partir d[aeo]s?) )*(${N}) horas?(?: e (${N}|meia)(?: minutos?)?)?\\b`));
  const minute = hour ? null : take(new RegExp(`\\b${link}minuto (${N})(?: e (${N})(?: segundos?)?)?\\b`), new RegExp(`\\b(?:(?:em|com|aos?|n?os|a partir d[eo]s?) )+(${N}) minutos?(?: e (${N}) segundos?)?\\b`));
  if (/\b(temporada|episodio|minutos?|horas?)\b/.test(s)) return null; // sobrou algo que não entendi: melhor não adivinhar
  const inicio = Boolean(take(/\b(?:d?esde|d[oe]|a partir do|no) (?:o )?(?:inicio|comeco|zero)\b/));
  const rest = s.trim().replace(VERB, '|').split('|').map((p) => p.trim().replace(/^(?:(?:n?[oa]s?|d[eoa]|pr[oa]|para [oa]|e|um|uma|assistir|ver) )+(?=.)|(?: (?:e|n[ao]|d[ao]|pra mim|por favor|ai|tambem))+$/g, '').trim()).filter((p) => p && !/^(?:[oa]s?|e|n[oa]|d[eoa]|ai|la|que|pra|por favor|em|tal|agora|ja|entao|de novo)$/.test(p));
  if (rest.length > 1) return null;
  const kind = rest[0]?.match(/^(filme|serie|anime|desenho|novela|dorama)\b ?(?:(?:chamad[oa]|d[eo]|da) )?/);
  const nome = (kind ? rest[0].slice(kind[0].length) : rest[0] ?? '').trim();
  const segundos = hour ? number(hour[1]) * 3600 + (hour[2] === 'meia' ? 1800 : hour[2] ? number(hour[2]) * 60 : 0) : minute ? number(minute[1]) * 60 + (minute[2] ? number(minute[2]) : 0) : null;
  if (inicio && near && !nome && !season && !episode && segundos === null) return { acao: 'titulo', segundos: 0 };
  if (!season && !episode && segundos === null && !(nome && (kind || (inicio && onTv)))) return null;
  // Sem falar da TV, só vale quando a frase não serve para outra coisa
  const clear = (season && (episode || nome)) || (episode && nome) || (kind && nome) || (segundos !== null && !nome && /\bminuto\b/.test(t));
  if (!onTv && !(hasTv && clear)) return null;
  if (!nome && kind) return null;
  if (nome.split(' ').length > 9 || /^(?:tal|qualquer|isso|video|som|volume)$/.test(nome)) return null;
  if (!nome && episode && !season && segundos === null) return null; // "coloca o episódio 5 na TV" já tem caminho próprio
  return { acao: 'titulo', ...(nome ? { nome } : {}), ...(kind?.[1] === 'filme' ? { filme: true } : {}), ...(season ? { temporada: number(season[1]) } : {}), ...(episode ? { episodio: number(episode[1]) } : {}), ...(segundos !== null ? { segundos } : inicio ? { segundos: 0 } : {}) };
}
