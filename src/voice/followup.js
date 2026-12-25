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

let last = { at: 0 };
export const forgetFollowup = () => { last = { at: 0 }; };

/** @param {{ texto: string, intent: string, tipo?: string, resposta?: string }} what */
export function noteRequest(what, now = Date.now()) { last = { ...what, at: now }; }
export const lastRequest = (now = Date.now()) => (last.texto && now - last.at < RECENT_MS ? last : null);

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
export const saidTurnOff = (text) => /^(?:(?:pode |jarvis )?(?:deixa|deixe|deixar|deixo|dez|desde)(?: de| eu| e)? ligar ?)+$/.test(normalize(text).replace(/[.,!?]+/g, '').replace(/\s+/g, ' ').trim());
