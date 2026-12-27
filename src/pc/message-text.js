import { normalize } from '../voice/intentMatcher.js';

/**
 * Do pedido falado ao recado escrito: "perguntando como ele tá e que horas que
 * ele vai voltar" vira "E aí, mano, tudo bem?" e "Que horas você vai voltar?".
 * Tudo por regra, neste computador: o recado não vai para a IA.
 */
const L = '(?<!\\p{L})';
const R = '(?!\\p{L})';
const re = (s, f = 'iu') => new RegExp(s, f);
const QUESTION = '(?:se|como|quando|onde|aonde|que horas?|que dia|qual|quais|quant[oa]s?|por ?qu[eê]|o qu[eê]|quem|cad[êe])';
const ASKING = re(`${L}pergunt\\p{L}*(?:\\s+(?!${QUESTION}${R})[\\p{L}'-]+){0,6}\\s*[,:]?\\s*$`);
const TELLING = re(`${L}(?:diz|dig|fal|avis|cont|escrev|respond)\\p{L}*(?:\\s+[\\p{L}'-]+){0,6}\\s+que\\s*$`);
/** Entre aspas ou "exatamente": vai como a pessoa disse. */
export const LITERAL = /["“”]|\b(exatamente (isso|assim|como|o que|desse jeito)|letra por letra|do jeito que eu)\b/i;

/**
 * O pedido ao Jarvis não faz parte do recado. "Manda mensagem pra Ana, por favor.
 * Fala. Oi, tudo bem?" já saiu inteiro para uma pessoa de verdade.
 */
const PLEASE = '(?:por favor|por gentileza|por obs[ée]quio|(?:faz|fazendo) (?:um |o )?favor|se (?:voc[êe] )?puder|jarvis)';
const SAY = '(?:fal[ae]|diz|diga|escrev[ae]|mand[ae]|envi[ae]|digit[ae]|coloc[ae]|coloque|bota)';
const SAY_FILL = '(?:\\s+(?:assim|s[óo]|l[áa]|a[íi]|isso|o seguinte|(?:pra|para) (?:ela|ele)))*';
const TOLD = re(`:|["“”]|${L}(?:dizendo|falando|escrevendo|perguntando|avisando|desejando|escrit[oa])${R}`);
/** Antes de procurar o recado: tira o "por favor" entre o pedido e o "fala", e junta o "Fala." solto ao que vem depois. */
export function joinOrder(said) {
  const s = String(said).replace(re(`[\\s,]+${PLEASE}\\s*,?(?=\\s+(?:para|pra|pro|ao)\\s+(?:[oa]\\s+)?(?:\\p{Lu}|minha|meu))`, 'gu'), '');
  const m = s.match(re(`[\\s,.!?…]+(?:${PLEASE}[\\s,.!?…]+)+(?=(?:e\\s+)?(?:quero que (?:voc[êe] )?)?${SAY}${R})`));
  return m?.index > 0 && !TOLD.test(s.slice(0, m.index)) ? `${s.slice(0, m.index)}. ${s.slice(m.index + m[0].length)}` : s;
}
/** Tira do começo do recado o que ainda é pedido. @param {boolean} sure a pessoa marcou onde o recado começa ("dizendo", dois-pontos) */
export function cutOrder(texto, sure = false) {
  let s = String(texto).trim();
  for (let before; before !== s;) {
    before = s;
    s = s.replace(re(`^${PLEASE}[\\s,.!?…]+(?=${SAY}${R})`), '')
      .replace(re(`^${SAY}${SAY_FILL}\\s*[.:…!?]+\\s*(?=\\S)`), '');
    if (!sure) s = s.replace(re(`^${PLEASE}\\s*[,.!?…]+\\s*(?=\\S)`), '').replace(re(`^${SAY}${SAY_FILL}\\s*,\\s*(?=\\S)(?!(?:mano|mana|cara|amig[oa]|irm[ãa]o?|m[ãa]e|pai)${R})`), '');
  }
  return s === String(texto).trim() ? String(texto) : upper(s);
}
/** O texto ainda tem jeito de pedido? Assim ele não pode ser enviado. Marcado pela pessoa, "manda o documento" é recado. */
export function looksLikeOrderText(texto, sure = false) {
  return String(texto).split(/(?<=[.!?…])\s+/u).some((part) => {
    const s = part.trim().replace(/[.!?…,:]+$/u, '');
    if (re(`^(?:${SAY}${SAY_FILL}|jarvis)$`).test(s) || re('^jarvis\\s*,|,\\s*jarvis$').test(s)) return true;
    if (re(`${L}(?:mand|envi)\\p{L}*\\s+(?:uma?\\s+|a\\s+|essa\\s+)?(?:mensagem|msg|recado)\\s+(?:l[áa]\\s+)?(?:para|pra|pro|ao)${R}`).test(s)) return true;
    return !sure && re(`^(?:e\\s+|ent[ãa]o\\s+)?(?:${PLEASE}$|${PLEASE},?\\s+${SAY}${R}|${SAY}${R}|(?:tem como|voc[êe] (?:consegue|pode|poderia)|(?:eu )?quero que voc[êe])\\s+(?:voc[êe]\\s+)?(?:mand|envi|escrev|fal|diz|avis)\\p{L}*)`).test(s);
  });
}

/** Como chamar quem é da família. */
const CALL_AS = { irmao: 'E aí, mano', irma: 'Oi, mana', mae: 'Oi, mãe', pai: 'Oi, pai', avo: 'Oi', vo: 'Oi' };
const HE = /^(irmao|pai|tio|primo|filho|marido|namorado|sogro|cunhado|sobrinho|padrasto|amigo)$/;
const SHE = /^(irma|mae|tia|prima|filha|esposa|mulher|namorada|sogra|cunhada|sobrinha|madrasta|amiga)$/;

const first = (nome) => normalize(nome ?? '').split(' ').filter((w) => !/^(o|a|meu|minha)$/.test(w))[0] ?? '';
/** "ele" ou "ela". O nome próprio só serve quando a terminação ajuda. */
function pronounOf(nome) {
  const who = first(nome);
  if (HE.test(who)) return 'ele';
  if (SHE.test(who)) return 'ela';
  return who.endsWith('a') ? 'ela' : who.endsWith('o') ? 'ele' : null;
}

/** Quem recebe lê "você", não "ele". */
function toYou(s, pronoun) {
  const p = pronoun ?? 'el[ea]';
  const his = pronoun === 'ele' ? 'dele' : pronoun === 'ela' ? 'dela' : 'del[ea]';
  const my = { o: 'seu', a: 'sua', os: 'seus', as: 'suas' };
  return s
    .replace(re(`${L}(o|a|os|as)\\s+(\\p{L}+)\\s+${his}${R}`, 'giu'), (_, art, thing) => `${art} ${my[art.toLowerCase()]} ${thing}`)
    .replace(re(`${L}${his}${R}`, 'giu'), 'de você')
    .replace(re(`${L}${p}${R}`, 'giu'), 'você');
}

const upper = (s) => s.replace(/^(\P{L}*)(\p{L})/u, (_, a, b) => a + b.toUpperCase());
const GREETING = `(?:oi+|ol[áa]|opa|e a[íi]|bom dia|boa tarde|boa noite)`;
const KIN = '(?:mano|mana|m[ãa]e|pai|amor|v[óô]|irm[ãa]o|filh[oa]|querid[oa])';
const BEFORE_KIN = '(?:meus?|minhas?|seus?|suas?|[oa]s?|d[eoa]s?|pr[oa]|para|com|ums?|uma|e|que|[ée]|n[oa]|ao|à|sem|por|muito|tanto|grande|como|ser|virou)';
const SURELY_ASKS = re(`^(?:${GREETING},\\s+)?(?:cad[êe]|que horas?|que dia|qual|quais|como (?:voc[êe]s?|vc) (?:t[áa]|est[áa]|vai|foi)|onde (?:voc[êe]s?|vc) (?:t[áa]|est[áa])|tudo (?:bem|bom|certo)(?:,? (?:com voc[êe]|${KIN}))?$)${R}`);

/** Maiúscula, vírgula do chamamento e ponto. Pontuação que já existe fica como está. */
export function punctuate(text, { asks = false } = {}) {
  const parts = String(text).trim().replace(/^[ií] a[íi](?!\p{L})/iu, 'E aí').split(/(?<=[.!?…])\s+/u).filter(Boolean);
  return parts.map((part, i) => {
    let s = part.replace(re(`^(${GREETING})\\s+(?=\\p{L})(?!(?:pra|para|a|de|do|da|e|pro)${R})`), '$1, ');
    s = s.replace(re(`(?<!${L}${BEFORE_KIN})(?<=\\p{L})\\s+(${KIN})(?=[?.!…]*$)`), ', $1').replace(/,\s*,/g, ',');
    s = upper(s);
    if (!/[\p{L}\p{N}]$/u.test(s) || /\S+\.\S+$|:\/\//.test(s)) return s;
    if ((asks && i === parts.length - 1) || SURELY_ASKS.test(s)) return `${s}?`;
    return s.split(/\s+/).length >= 4 || parts.length > 1 ? `${s}.` : s;
  }).join(' ');
}

/** A pergunta para uma IA: "se ele sabe o que é jazz" vira "Você sabe o que é jazz?". */
export function writeQuestion(texto) {
  if (LITERAL.test(texto)) return texto;
  const s = texto.replace(/^se\s+(?=\S)/iu, '');
  return punctuate(s === texto ? s : toYou(s, 'ele'), { asks: s !== texto || re(`^(?:(?:em|de|para|por|com)\\s+)?${QUESTION}${R}`).test(s) });
}

/** "E aí, mano" sozinho e o assunto embaixo, como em uma conversa. */
function apart(texto) {
  const m = texto.match(re(`^(${GREETING}(?:,\\s+${KIN})?)([.!]?)\\s+(?=\\p{Lu})(.+)$`, 'isu'));
  if (!m || !/[.!?]$/.test(m[1] + m[2])) return { texto };
  const partes = [m[2] === '!' ? `${m[1]}!` : m[1], m[3]];
  return { texto: partes.join(' '), partes };
}

/** @returns {{ texto: string, partes?: string[], duvida?: true }} `partes`: uma mensagem para cada */
export function writeMessage(texto, { dito = '', nome = '', apelido } = {}) {
  const at = dito.toLowerCase().indexOf(texto.toLowerCase().slice(0, 40));
  const before = at < 0 ? '' : dito.slice(0, at);
  if (LITERAL.test(dito)) return { texto };
  const asking = ASKING.test(before) && re(`^${QUESTION}${R}`).test(texto);
  const telling = !asking && TELLING.test(before);
  if (!asking && !telling) return apart(punctuate(texto));

  const pronoun = pronounOf(apelido ?? nome);
  const speaksOf = re(`${L}d?el[ea]${R}`).test(texto);
  if (telling) {
    const said = texto.replace(/\?+$/, '');
    const yours = re(`^${pronoun ?? 'el[ea]'}${R}`).test(said);
    // "Fala pro Carlos que ele chegou": pode ser outra pessoa, então confere
    return { texto: punctuate(yours ? toYou(said, pronoun) : said), ...(yours && !HE.test(first(apelido ?? nome)) && !SHE.test(first(apelido ?? nome)) ? { duvida: true } : {}) };
  }
  const kin = normalize(apelido ?? nome).split(' ').at(-1);
  const partes = texto.replace(/[?.!]+$/, '').split(re(`(?:\\s*,\\s*|\\s+)(?:e\\s+)(?:tamb[ée]m\\s+)?(?=${QUESTION}${R})|\\s*[,?]\\s*(?=${QUESTION}${R})`)).map((part) => {
    if (re(`^como\\s+(?:que\\s+)?${pronoun ?? 'el[ea]'}\\s+(?:t[áa]|est[áa]|anda|vai)$`).test(part.trim())) return `${CALL_AS[kin] ?? 'Oi'}, tudo bem?`;
    const s = toYou(part.trim(), pronoun)
      .replace(/^se\s+/iu, '')
      .replace(re('^(que horas?|que dia|quando|onde|aonde|como|quem|o qu[eê]|por ?qu[eê]|quant[oa]s?|qual)\\s+(?:[ée]\\s+)?que\\s+'), '$1 ');
    return punctuate(s, { asks: true });
  });
  return { texto: partes.join(' '), ...(partes.length > 1 ? { partes } : {}), ...(speaksOf && !pronoun ? { duvida: true } : {}) };
}
