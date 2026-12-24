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
 * também no site e no celular. Nada é apagado, e a ordem pode ser desfeita.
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
const bareId = (id) => String(id ?? '').replace(/[<>\s]/g, '');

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
function create(acao, ids, extra = {}, now = Date.now()) {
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
    .filter(Boolean);
}

export const readOrder = (id) => listOrders().find((o) => o.id === id) ?? null;

/** Ordem esperando o Thunderbird. Aprovação velha não vale: a caixa já mudou. */
export function pendingOrder(now = Date.now()) {
  return listOrders().reverse().find((o) => o.estado === 'aprovada' && now - o.criadaEm < APPROVAL_TTL_MS) ?? null;
}

/** Chame só depois da confirmação da pessoa. */
export function approveMove(messages) {
  if (pendingOrder()) throw new Error('Já existe uma ordem esperando o Thunderbird. Veja: jarvis email quarentena --status');
  if (messages.length === 0) throw new Error('Nenhum e-mail para mover.');
  return create('mover', messages.map((m) => m.messageId));
}

/** Devolve à entrada o que uma ordem moveu. Chame só depois da confirmação. */
export function approveUndo(id) {
  const order = id ? readOrder(id) : listOrders().find((o) => o.acao === 'mover' && o.movidos?.length && !o.desfeitaPor);
  if (!order || order.acao !== 'mover' || !order.movidos?.length || order.desfeitaPor) throw new Error('Não há movimentação para desfazer.');
  if (pendingOrder()) throw new Error('Já existe uma ordem esperando o Thunderbird.');
  const undo = create('desfazer', order.movidos, { desfaz: order.id });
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

  if (message?.tipo === 'buscar') {
    const order = pendingOrder(now);
    return { ordem: order ? { id: order.id, acao: order.acao, ids: order.ids, criadaEm: order.criadaEm } : null };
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
