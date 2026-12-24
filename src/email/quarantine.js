import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';

/**
 * Quarentena de e-mails em massa.
 *
 * LOCAL: escolher os candidatos, mostrar a simulação e gravar a ordem em
 * ~/.jarvis-dev/quarentena. Nada disso toca na caixa de e-mail.
 *
 * SINCRONIZADO: quem move é a extensão do Thunderbird, só com uma ordem
 * aprovada. Como a conta é IMAP, o Yahoo acompanha: o e-mail sai da entrada
 * também no site e no celular. Nada é apagado de vez: "excluir" manda para a
 * lixeira da conta, e toda ordem pode ser desfeita enquanto o e-mail estiver lá.
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const APPROVAL_TTL_MS = DAY_MS;
export const MAX_ORDER = 2000;
export const QUARANTINE_FOLDER = 'Jarvis Quarentena';

/** Estados: aprovada → concluida | falhou | cancelada. */
const ID = /^[0-9]{14}-[0-9a-f]{6}$/;
const dir = () => dataPath('quarentena');
const fileOf = (id) => {
  if (!ID.test(id)) throw new Error('Identificador de ordem inválido.');
  return path.join(dir(), `${id}.json`);
};
export const bareId = (id) => String(id ?? '').replace(/[<>\s]/g, '');

/**
 * E-mails que podem ir para a quarentena: só "lixo", sem estrela e com alguns
 * dias. Os recentes ficam, porque uma promoção de hoje ainda pode interessar.
 *
 * @param {object[]} items - saída de classifyAll
 * @param {{ days?: number, limit?: number, sender?: string, now?: number }} [opts]
 */
export function pickCandidates(items, { days = 7, limit = 100, sender, now = Date.now() } = {}) {
  const all = items.filter((m) =>
    m.category === 'lixo' && !m.starred && bareId(m.messageId) &&
    m.date && now - m.date.getTime() >= days * DAY_MS &&
    (!sender || m.from.includes(sender.toLowerCase())));
  // Os mais antigos primeiro: são os que menos fazem falta
  const selected = [...all].sort((a, b) => a.date - b.date).slice(0, Math.min(limit, MAX_ORDER));
  return { selected, total: all.length };
}

function save(order) {
  fs.mkdirSync(dir(), { recursive: true });
  const tmp = fileOf(order.id) + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(order, null, 2), { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(tmp, fileOf(order.id));
  return order;
}

/** Guarda só identificadores técnicos; assunto e remetente não vão para o disco. */
function create(acao, ids, extra = {}) {
  // Sempre depois da última: "desfazer" depende da ordem, e o nome do arquivo só tem segundos
  const now = Math.max(Date.now(), (listOrders()[0]?.criadaEm ?? 0) + 1);
  const id = new Date(now).toISOString().replace(/\D/g, '').slice(0, 14) + '-' + randomBytes(3).toString('hex');
  return save({ id, acao, estado: 'aprovada', criadaEm: now, ids: [...new Set(ids.map(bareId))].filter(Boolean), ...extra });
}

/** @returns {object[]} da mais nova à mais antiga */
export function listOrders() {
  let names;
  try {
    names = fs.readdirSync(dir());
  } catch {
    return [];
  }
  return names.filter((n) => ID.test(n.replace(/\.json$/, ''))).sort().reverse()
    .map((n) => { try { return JSON.parse(fs.readFileSync(path.join(dir(), n), 'utf-8')); } catch { return null; } })
    .filter(Boolean).sort((a, b) => b.criadaEm - a.criadaEm);
}

export const readOrder = (id) => listOrders().find((o) => o.id === id) ?? null;

/** Ordem esperando o Thunderbird. Aprovação velha não vale: a caixa já mudou. */
export function pendingOrder(now = Date.now()) {
  return listOrders().reverse().find((o) => o.estado === 'aprovada' && now - o.criadaEm < APPROVAL_TTL_MS) ?? null;
}

/** Ordens antigas não diziam de onde para onde. */
const routeOf = (o) => ({ de: o.de ?? (o.acao === 'desfazer' ? 'quarentena' : 'entrada'), para: o.para ?? (o.acao === 'desfazer' ? 'entrada' : 'quarentena') });
/** A extensão 1.0 só conhece entrada e quarentena, e não lê `de` e `para`. */
const isBasic = (o) => { const { de, para } = routeOf(o); return de !== 'lixeira' && para !== 'lixeira' && !o.escolhido; };

/** Onde cada e-mail movido pelo Jarvis está agora. @returns {Map<string, string>} */
function whereabouts() {
  const place = new Map();
  for (const o of listOrders().reverse()) for (const id of o.movidos ?? []) place.set(id, routeOf(o).para);
  return place;
}

const JUST_MS = 15 * 60 * 1000;
/**
 * Os que acabaram de sair da entrada. O Thunderbird demora a gravar a mudança;
 * passado esse tempo, vale o que ele diz (a pessoa pode ter trazido de volta).
 * @returns {Set<string>} identificadores, para conferir com `bareId`
 */
export function justMoved(now = Date.now()) {
  const gone = new Set();
  for (const o of listOrders().filter((x) => now - (x.concluidaEm ?? 0) < JUST_MS).reverse()) {
    for (const id of o.movidos ?? []) if (routeOf(o).para === 'entrada') gone.delete(id); else gone.add(id);
  }
  return gone;
}

/** Muda quando uma ordem é criada ou concluída. */
export const ordersStamp = () => { try { return fs.statSync(dir()).mtimeMs; } catch { return 0; } };

/** @returns {string[]} identificadores dos que estão na quarentena */
export const quarantined = () => [...whereabouts()].filter(([, where]) => where === 'quarentena').map(([id]) => id);

/** Chame só depois da confirmação da pessoa. @param {string[]} ids @param {{ de: 'entrada'|'quarentena', escolhido?: boolean }} opts */
export function approveTrash(ids, { de, escolhido }) {
  if (pendingOrder()) throw new Error('Já existe uma ordem esperando o Thunderbird. Veja: jarvis email quarentena --status');
  if (ids.length === 0) throw new Error('Nenhum e-mail para excluir.');
  return create('lixeira', ids.slice(0, MAX_ORDER), { de, para: 'lixeira', ...(escolhido ? { escolhido } : {}) });
}

/** Chame só depois da confirmação da pessoa. */
export function approveMove(messages, { escolhido } = {}) {
  if (pendingOrder()) throw new Error('Já existe uma ordem esperando o Thunderbird. Veja: jarvis email quarentena --status');
  if (messages.length === 0) throw new Error('Nenhum e-mail para mover.');
  return create('mover', messages.map((m) => m.messageId), escolhido ? { escolhido } : {});
}

/** A última ordem que ainda dá para desfazer, com os e-mails que continuam onde ela os deixou. */
export function lastUndoable(id) {
  const place = whereabouts();
  for (const order of listOrders()) {
    if ((id && order.id !== id) || order.acao === 'desfazer' || order.desfeitaPor) continue;
    const ids = (order.movidos ?? []).filter((m) => place.get(m) === routeOf(order).para);
    if (ids.length) return { order, ids, ...routeOf(order) };
  }
  return null;
}

/** Devolve o que uma ordem moveu ao lugar de antes. Chame só depois da confirmação. */
export function approveUndo(id) {
  const found = lastUndoable(id);
  if (!found) throw new Error('Não há movimentação para desfazer.');
  const { order, ids, de, para } = found;
  if (pendingOrder()) throw new Error('Já existe uma ordem esperando o Thunderbird.');
  const undo = create('desfazer', ids, { desfaz: order.id, de: para, para: de });
  save({ ...order, desfeitaPor: undo.id });
  return undo;
}

/** @returns {boolean} false se não havia ordem esperando */
export function cancelPending() {
  const order = pendingOrder();
  if (!order) return false;
  save({ ...order, estado: 'cancelada' });
  if (order.desfaz) {
    const original = readOrder(order.desfaz);
    if (original) save({ ...original, desfeitaPor: undefined });
  }
  return true;
}

/**
 * Atende a extensão. Ela só recebe ordens aprovadas e só pode relatar sobre
 * os e-mails que estavam na ordem.
 * @param {any} message
 */
export function handleExtensionMessage(message, now = Date.now()) {
  if (message?.tipo === 'testar') return { ok: true }; // diagnóstico: não conta como contato
  fs.mkdirSync(dir(), { recursive: true });
  fs.writeFileSync(path.join(dir(), 'visto.txt'), String(now), 'utf-8');

  if (message?.tipo === 'buscar' || message?.tipo === 'ligar') {
    const order = pendingOrder(now);
    if (!order || (message.tipo === 'buscar' && !isBasic(order))) return { ordem: null };
    return { ordem: { id: order.id, acao: order.acao, ids: order.ids, criadaEm: order.criadaEm, ...routeOf(order), ...(order.escolhido ? { escolhido: true } : {}) } };
  }
  if (message?.tipo === 'resultado' && typeof message.id === 'string' && ID.test(message.id)) {
    const order = readOrder(message.id);
    if (!order || order.estado !== 'aprovada') return { ok: false };
    const known = new Set(order.ids);
    const movidos = (Array.isArray(message.movidos) ? message.movidos : []).filter((id) => known.has(id));
    const ignorados = (Array.isArray(message.ignorados) ? message.ignorados : [])
      .filter((i) => known.has(i?.id)).map((i) => ({ id: i.id, motivo: String(i.motivo ?? '').slice(0, 80) }));
    const erro = message.erro ? String(message.erro).slice(0, 300) : undefined;
    save({ ...order, estado: erro ? 'falhou' : 'concluida', concluidaEm: now, movidos, ignorados, erro });
    return { ok: true };
  }
  return { ok: false };
}

/** Última vez que a extensão falou com o Jarvis, ou null. */
export function extensionSeenAt() {
  try {
    return Number(fs.readFileSync(path.join(dir(), 'visto.txt'), 'utf-8')) || null;
  } catch {
    return null;
  }
}
