import { drop, peek, put, recall } from './context.js';
import { normalize, stripWakeWord } from './intentMatcher.js';

/**
 * O fio da conversa: o que foi pedido por último e o que o Jarvis respondeu.
 * Serve para "pronto, permiti, vê agora" repetir o pedido que ficou parado e
 * "isso, no meu celular" refazê-lo no lugar certo. Só na memória.
 */
const RECENT_MS = 10 * 60 * 1000;
/** Repetir isto não manda, não apaga e não muda nada que a pessoa não tenha acabado de pedir. */
const SAFE = /^(celular|tv|sistema|janelas|disco|testes|contagem|favorito|pc|web|status|today|checkup|auditoria|check|workspace|painel|email-list|jira-|pr-list|extension-status|thunderbird-open|ai-start)/;
/** A resposta pediu que a pessoa fizesse algo antes. */
const BLOCKED = /permiss|permit|\bem ajustes\b|peca de novo|me peca|tente de novo|nao respondeu|falta (uma|ligar)/;
const DONE = /\b(permiti\w*|autorizei|liberei|habilitei|ativei|aceitei|dei (a )?permissao|(ja )?(liguei|deixei|fiz|abri|conectei)( (la|isso|ele|aqui|tudo))?)\b/;
const AGAIN = /^(?:(?:pronto|ta|ok|entao|e|agora|vai|ja|beleza|jarvis) )*(?:(?:tenta|tente|faz|faca|ve|veja|verifica|olha|confere|roda|testa|repete|repita|pode (?:tentar|fazer|ver|repetir|verificar))(?: (?:isso|ai|la|pra mim|para mim))?(?: (?:de novo|outra vez|novamente|agora|mais uma vez))+|de novo|outra vez|mais uma vez)(?: (?:por favor|ai|la|se (?:voce |ja )?(?:consegue|da|foi)(?: ver)?))*$/;

export const forgetFollowup = () => drop('pedido', 'conversa');

/** O assunto da última conversa com a IA, para "abre isso no Google". */
export function noteTalk({ pergunta, assunto, resposta = '' }, now = Date.now()) { put('conversa', { pergunta, assunto, oferta: /pesquis[^.?!]*\?\s*$/i.test(resposta) }, now); }
const ACCEPTS = /^(?:(?:sim|quero|pode|claro|isso|por favor|ok|pesquisa|pesquise|pesquisar|pode ser|faz isso|vai|pra mim|para mim|jarvis) ?)+$/;
const ASKED = /^(?:(?:jarvis|e|ent[ãa]o|mas|ah|oi|me (?:fala|diz|explica|conta)|(?:voc[êe] )?sabe(?: me dizer)?|(?:eu )?(?:queria|quero) saber|ser[áa] que|se)[\s,]+)+/iu;
const IT = '(?:isso|isto|ela|ele|ess[ae] (?:assunto|pergunta|resposta|coisa|pessoa|cara)|(?:sobre|a respeito) (?:isso|ele|ela|dele|dela|disso)|a resposta)';
const LOOK = '(?:abr|pesquis|procur|busc|mostr|coloc|bot|jog|confir|ve[rj]?)\\w*';
const WEB = '(?:google|internet|web|navegador|you ?tube|wikipedia|brave|chrome)';
const SEE_IT = new RegExp(`\\b${LOOK} (?:(?:la|ai|pra mim|para mim|mais) )*(?:${IT} )?(?:(?:la|ai|pra mim|para mim|tambem) )*(?:n[oa]|pel[oa]) (?:meu )?${WEB}\\b|^(?:(?:pode|voce|consegue|tem como|entao|e) )*(?:pesquis|procur|busc)\\w* (?:(?:la|ai|pra mim|para mim|mais) )*${IT}(?: (?:pra mim|para mim|ai|la|por favor))*$`);
const EXTRA = /^(?:(?:tem como|da para|consegue|pode|poderia|quero|queria|voce|que|jarvis|entao|e|ai|agora|por favor|pra mim|para mim|pra eu ver|para eu ver|pra ver|melhor|mais|tambem|ver|la|so|eu|sobre|a respeito|isso|isto|ele|ela|dele|dela|disso|ess[ae]|assunto|pergunta|resposta|coisa|pessoa|cara|a|o|no|na|pelo|pela|meu|google|internet|web|navegador|youtube|you|tube|wikipedia|brave|chrome|(?:abr|pesquis|procur|busc|mostr|coloc|bot|jog|confir)\w*|ve|veja) ?)+$/;

/** "Tem como você abrir isso no Google?", depois de uma resposta: pesquisa o assunto, não a frase. @returns {{ termo: string, site: string, navegador?: string }|null} */
export function searchTalk(text, now = Date.now()) {
  const talk = peek('conversa');
  const about = talk.assunto ?? talk.pergunta?.replace(ASKED, '').replace(/[\s.?!]+$/, '');
  if (!about || now - talk.at > RECENT_MS || talk.at < peek('pedido').at) return null;
  const t = normalize(stripWakeWord(text)).replace(/[.,!?;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!(talk.oferta && ACCEPTS.test(t)) && (!SEE_IT.test(t) || !EXTRA.test(t))) return null;
  const navegador = t.match(/\b(brave|chrome)\b/)?.[1];
  return { termo: about.slice(0, 200), site: /you ?tube/.test(t) ? 'youtube' : /wikipedia/.test(t) ? 'wikipedia' : 'google', ...(navegador ? { navegador } : {}) };
}

/** @param {{ texto: string, intent: string, tipo?: string, resposta?: string }} what */
export function noteRequest(what, now = Date.now()) { put('pedido', what, now); }
export const lastRequest = (now = Date.now()) => { const last = recall('pedido', now); return last?.texto ? last : null; };

/** @returns {string|null} o pedido anterior, se a frase é para tentá-lo de novo */
export function retryOf(text, now = Date.now()) {
  const before = lastRequest(now);
  if (!before || !SAFE.test(before.tipo ?? before.intent)) return null;
  const t = normalize(stripWakeWord(text)).replace(/[.,!?;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.split(' ').length > 14 || /\b(nao|cancela|deixa pra la)\b/.test(t)) return null;
  if (AGAIN.test(t)) return before.texto;
  return BLOCKED.test(normalize(before.resposta ?? '')) && DONE.test(t) ? before.texto : null;
}

/** Continua o que veio antes: sozinha, a frase não é um pedido que faltou entender. */
export function continuesTalk(text) {
  const t = normalize(stripWakeWord(text)).replace(/[.,!?;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  return AGAIN.test(t) || MOVED.test(t) || saidTurnOff(text) || (DONE.test(t) && /^(pronto|ja|ok|ta)\b/.test(t) && t.split(' ').length <= 14);
}

/** "Isso no meu celular", "não, é no celular": o mesmo pedido, em outro aparelho. */
const MOVED = /^(?:(?:isso|nao|e|eh|era|quis dizer|quero|falei|mas|so que|faz isso|la|ai) )*(?:n?o|pelo) (?:meu )?(celular|telefone)$/;
export function movedToPhone(text, pending, now = Date.now()) {
  if (!MOVED.test(normalize(stripWakeWord(text)).replace(/[.,!?;:]+/g, ' ').replace(/\s+/g, ' ').trim())) return null;
  const asked = pending?.local?.tipo === 'tela' && pending.local.pedido.alvo ? `clica em ${pending.local.pedido.alvo}` : pending ? null : lastRequest(now)?.texto;
  return asked ? `${asked.replace(/[\s.!?]+$/, '').replace(/\s+n[oa] (meu )?(computador|pc|celular|telefone)$/i, '')} no meu celular` : null;
}

/** "Tchau" com uma pergunta aberta: o Whisper troca "isso" e "sim" por despedida. */
export const soundsLikeBye = (text) => /^(tchau|ate (mais|logo|amanha)|falou|valeu)( (tchau|jarvis))*$/.test(normalize(text).replace(/[.,!?]+/g, '').trim());
/** "Desligar" chega como "deixe ligar", "deixa de ligar". */
export const saidTurnOff = (text) => endsTalk(text) || /^(?:(?:pode |jarvis )?(?:deixa|deixe|deixar|deixo|dez|desde)(?: de| eu| e)? ligar ?)+$/.test(normalize(text).replace(/[.,!?]+/g, '').replace(/\s+/g, ' ').trim());

/** Palavras soltas em volta de "desligar": nome mal ouvido, "mas ok", "só quero que". */
const AROUND = /^(mas|ok|ta|bom|entao|so|pode|agora|fala|ja|beleza|certo|valeu|e|ai|por favor|isso|quero|que|eu|j[aeo]r?[vbdj]\w{1,4}|j[aeo]r\w{1,4})$/;
/** "Nossa, pesquisou tudo errado. Mas ok, desligar": encerra a conversa. Computador, TV e luz são pedidos com o nome. */
export function endsTalk(text) {
  const parts = String(text).split(/[.?!…]+/).map((p) => normalize(p).replace(/[,;:]+/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
  const words = (parts.at(-1) ?? '').split(' ');
  if (!/^deslig(ar?|ue)$/.test(words.at(-1)) || !words.slice(0, -1).every((w) => AROUND.test(w))) return false;
  const rest = parts.slice(0, -1).join('. ');
  if (/\b(mand|envi|escrev|respond|diz|dig)\w*|\b(mensagem|recado)\b/.test(rest)) return false; // pode ser o recado
  return !/\b(computador|pc|maquina|windows|monitor|luz|som|celular|telefone|tv|televisao)\b/.test(rest.replace(/\b(?:a |o )?(?:tv|televisao|computador|pc)\b\W+nao\b/g, ' '));
}
