import { normalize } from './intentMatcher.js';

/**
 * A pessoa se corrige no meio da fala: "pesquisa blues, é dark blues" é só "dark
 * blues". Roda uma vez, antes de tudo, para valer igual em mensagem, pesquisa,
 * IA e programa. Na dúvida, não mexe.
 */
const MARK = /[,.…]+\s*(?:n[ãa]o,\s*)?(?:quer dizer|ou melhor|digo|minto|n[ãa]o,? pera[íi]?|errei)\s*[,.:…]*\s+(?!que(?!\p{L}))/iu;
const IS = /[,…]\s*(?:n[ãa]o,\s*)?(?:[ée]|era)\s+/iu;
const VERB = /^(abr|fech|lig|deslig|aument|abaix|diminu|mand|envi|pesquis|procur|busc|coloc|bot[ae]|toc|paus|pergunt|escrev|mostr|agend|lembr|entr|cancel|clic)/;
const PREP = /^(?:para|pra|pro|ao|à|às|as|no|na|do|da|de|em|com|por|o|a|os)$/;
const plain = (w) => normalize(w).replace(/[^a-z0-9]/g, '');

/** Troca o fim de `before` pelo começo de `after`. @returns {string|null} */
function join(before, after, strict) {
  const old = before.split(/\s+/).filter(Boolean);
  const now = after.split(/\s+/).filter(Boolean);
  if (!old.length || !now.length) return null;
  const last = plain(old.at(-1));
  const head = now.slice(0, 5).map(plain);
  // "blues, é dark blues": a palavra repetida mostra o que foi trocado
  const again = last.length > 2 ? head.indexOf(last) : -1;
  if (strict) return again > 0 && !PREP.test(head.slice(0, again).join(' ')) ? [...old.slice(0, -1), ...now].join(' ') : null;
  if (VERB.test(head[0])) return after;
  if (again > 0) return [...old.slice(0, -1), ...now].join(' ');
  // "pro Bruno, quer dizer, pro Carlos": recomeça na mesma palavrinha
  if (PREP.test(head[0])) { const at = old.map(plain).lastIndexOf(head[0]); return at > 0 ? [...old.slice(0, at), ...now].join(' ') : null; }
  return [...old.slice(0, -1), ...now].join(' ');
}

/** "Nessa aba. É... teste": o "é..." de quem está pensando não faz parte do texto. */
const THINKING = /(^|[.!?,;:]\s+|\s)(?:[ée]+h?|a+h+|ã+h*|h[ãa]+n?|h?u+[hm]+|tipo)\s*(?:\.{2,}|…)[\s,.]*/giu;
/**
 * "Desligar o monitor", falado rápido, chega como "Deixe ligar o monitor": o contrário do
 * pedido. Só no começo da frase e com um aparelho, para não pegar "deixa ligar para a Ana".
 * "Deixa eu ligar a TV" pode ser verdade, então com "eu" só vale para a tela, que volta fácil.
 */
const THING = '(?:monitor|tela|tv|televis[ãa]o|computador|pc|luz|lanterna|som|bluetooth|wi-?fi|microfone|escuta)';
const OF = '(?:(?:o|a|meu|minha|esse|essa)\\s+)*';
const TURN_OFF = new RegExp(`^(\\s*(?:(?:jarvis|por favor|pode|agora|ent[ãa]o|e)[\\s,.]+)*)(?:(?:deixa|deixe|deixar|deixo|dez|des|desde|diz|de)(?:\\s+(?:de|e))?\\s+ligar(?=\\s+${OF}${THING}(?![\\p{L}\\d]))|deix[ae]\\s+eu\\s+ligar(?=\\s+${OF}(?:monitor|tela)(?!\\p{L})))`, 'iu');

/** @param {string} text @returns {string} */
export function settle(text) {
  let said = String(text ?? '').replace(THINKING, '$1');
  if (/["“”]/.test(said)) return said;
  said = said.replace(TURN_OFF, '$1desligar');
  for (let i = 0; i < 3; i++) {
    const strong = said.match(MARK);
    const m = strong ?? said.match(IS);
    if (!m) break;
    // Só mexe na frase da correção: o que veio antes do último ponto fica
    const start = Math.max(...['. ', '! ', '? '].map((p) => said.lastIndexOf(p, m.index - 1) + (said.lastIndexOf(p, m.index - 1) < 0 ? 1 : 2)));
    const fixed = join(said.slice(start, m.index).trim(), said.slice(m.index + m[0].length).trim(), !strong);
    if (!fixed) break;
    said = said.slice(0, start) + fixed;
  }
  return said;
}
