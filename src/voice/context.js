/**
 * O contexto recente da conversa, em um lugar só: do que se falou, onde e quando.
 * A escuta, o painel e o celular usam o mesmo (context-sync.js troca entre os
 * processos). Só na memória, nunca em disco nem em log.
 *
 * Pergunta em aberto, ditado e recado pela metade não entram aqui: um "sim" dito
 * em um lugar não pode responder a uma pergunta feita em outro.
 */
const MIN = 60 * 1000;

/** Assunto → validade e campos. O que não está aqui não é guardado nem aceito de outro processo. */
const SLOTS = {
  pedido: [10 * MIN, 'texto intent tipo resposta'], // o último pedido, para "tenta de novo"
  conversa: [10 * MIN, 'pergunta assunto oferta'], // a última resposta da IA
  turnos: [5 * MIN, 'lista'], // memória curta da IA
  projeto: [5 * MIN, 'project readme'],
  painel: [10 * MIN, ''],
  programa: [60 * MIN, 'alvo'],
  pesquisa: [10 * MIN, 'url site termo navegador'],
  pagina: [10 * MIN, 'navegador'], // onde a última página foi aberta
  abas: [10 * MIN, 'navegador'],
  janela: [3 * MIN, 'alvo'],
  favorito: [2 * MIN, 'pasta alvo'],
  volume: [3 * MIN, 'sentido'],
  assunto: [10 * MIN, 'nome dados'], // agenda, notion ou email
  email: [10 * MIN, 'uid falha quarentena'],
  tarefa: [10 * MIN, 'texto'],
  pessoa: [10 * MIN, 'app nome'],
  envio: [10 * MIN, 'em pedido enviado'], // o último recado, para "você não enviou"
  enviada: [30 * MIN, 'em app nome texto partes visto'], // o último recado que saiu mesmo: "essa mesma mensagem", recibo e repetição
  reacao: [5 * MIN, 'nome'],
  celular: [3 * MIN, 'acao alvo resposta'],
  tv: [5 * MIN, ''],
};
const FIELDS = Object.fromEntries(Object.entries(SLOTS).map(([k, [, f]]) => [k, f.split(' ').filter(Boolean)]));
const MAX_SLOT = 16 * 1024;
const CLOCK_SLACK = 5000;
const NOTHING = Object.freeze({ at: 0 });

/** assunto → { at, valor }. `valor` null é "esquecido": precisa valer mais que o antigo do outro processo. */
const memory = new Map();

const only = (slot, value) => Object.fromEntries(FIELDS[slot].filter((f) => value?.[f] !== undefined).map((f) => [f, value[f]]));

/** Guarda do que se falou agora. */
export function put(slot, value = {}, now = Date.now()) {
  if (!Object.hasOwn(SLOTS, slot)) throw new Error(`Assunto desconhecido no contexto: ${slot}`);
  memory.set(slot, { at: now, valor: only(slot, value) });
}

/** O que está guardado, com a hora em `at`, mesmo vencido: quem usa uma janela própria compara. @returns {{ at: number, [campo: string]: any }} */
export function peek(slot) {
  const kept = memory.get(slot);
  return kept?.valor ? { ...kept.valor, at: kept.at } : NOTHING;
}

/** Só enquanto vale. @returns {object|null} */
export function recall(slot, now = Date.now(), within = SLOTS[slot][0]) {
  const kept = peek(slot);
  return kept.at && now - kept.at < within ? kept : null;
}

export const drop = (...slots) => { for (const s of slots) memory.set(s, { at: Date.now(), valor: null }); };
/** "Limpa a conversa": esquece tudo, e o esquecimento vale para os outros também. */
export const dropAll = () => drop(...Object.keys(SLOTS));

/** O que ainda vale, para o outro processo. */
export function snapshot(now = Date.now()) {
  return Object.fromEntries([...memory].filter(([slot, { at }]) => now - at < SLOTS[slot][0]));
}

/** Roda sem deixar marca: serve para perguntar às regras o que elas entenderiam. */
export function untouched(run) {
  const before = new Map(memory);
  try { return run(); } finally { memory.clear(); for (const [k, v] of before) memory.set(k, v); }
}

const plain = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** Junta o contexto do outro processo: em cada assunto vale o mais recente. @returns {number} quantos mudaram */
export function adopt(theirs, now = Date.now()) {
  let changed = 0;
  if (!plain(theirs)) return changed;
  for (const slot of Object.keys(SLOTS)) {
    const { at, valor } = (Object.hasOwn(theirs, slot) && theirs[slot]) || {};
    if (!Number.isFinite(at) || at > now + CLOCK_SLACK || now - at >= SLOTS[slot][0]) continue;
    if (at <= (memory.get(slot)?.at ?? 0) || !(valor === null || plain(valor))) continue;
    if (valor && JSON.stringify(valor).length > MAX_SLOT) continue;
    memory.set(slot, { at, valor: valor && only(slot, valor) });
    changed++;
  }
  return changed;
}
