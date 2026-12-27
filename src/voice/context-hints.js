import { recall } from './context.js';
import { normalize } from './intentMatcher.js';
import { sanitizeText } from '../contexto/sanitize.js';

/**
 * O que a IA pode saber do último pedido, para entender "agora com React" e "não,
 * no celular" (decisão do usuário). Lista fechada: termo, site e navegador da
 * pesquisa, programa, aparelho e nome do projeto. Nunca pessoas, recados, e-mail,
 * agenda, tarefas, respostas nem caminhos.
 */
const RECENT_MS = 5 * 60 * 1000;
const SECRET = /\b(senhas?|passwords?|tokens?|chaves?|secret|segredo|credencia\w*|api ?key|pin|cvv|cpf|cartao)\b/;
/** Código comprido, com letras e números, ou muitos algarismos seguidos: pode ser chave, documento ou telefone. */
const CODE = /(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{16,}|(?:\d[ .-]?){8,}/;

/** O valor de um segredo está no texto, e não só o assunto: "a senha é…", "token: …", um número comprido. "Trocar a senha amanhã" pode ir. */
export function looksSecret(value) {
  const text = String(value ?? '');
  return CODE.test(text) || sanitizeText(text).removed > 0 || new RegExp(`${SECRET.source}[^.!?]{0,40}(?:\\d|[:=]|\\b(?:eh?|sao|sera)\\b)`).test(text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase());
}

/** @returns {string|undefined} o valor, ou nada se parecer segredo */
function safe(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!text || SECRET.test(normalize(text)) || CODE.test(text) || sanitizeText(text).removed) return undefined;
  return text;
}

/** @returns {object|null} null quando não há nada recente */
export function contextHints(now = Date.now()) {
  const of = (slot) => recall(slot, now, RECENT_MS) ?? {};
  const search = of('pesquisa');
  const termo = safe(search.termo);
  const { tipo, texto } = of('pedido');
  const hints = {
    ...(termo ? { pesquisa: { termo, site: safe(search.site), navegador: safe(search.navegador) } } : {}),
    programa: safe(of('programa').alvo),
    aparelho: tipo === 'celular' ? 'celular' : tipo === 'tv' ? 'TV' : texto ? 'computador' : undefined,
    projeto: safe(of('projeto').project?.name),
  };
  const kept = Object.fromEntries(Object.entries(hints).filter(([, v]) => v !== undefined));
  return Object.keys(kept).length ? JSON.parse(JSON.stringify(kept)) : null;
}
