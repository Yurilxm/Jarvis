import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { readClipboard } from '../transcribe/clipboard.js';

/**
 * Tarefas no Notion pela API oficial, com o token pessoal que a pessoa cria uma
 * vez. O token fica só em ~/.jarvis-dev/notion.json: nunca em log, argumento ou
 * IA. Apagar é mandar para a lixeira do Notion, de onde dá para recuperar.
 */
const API = 'https://api.notion.com/v1/';
const VERSION = '2026-03-11';
const TOKEN = /^(ntn_|secret_)[A-Za-z0-9_-]{20,200}$/;
const ID = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i;
export const TOKENS_URL = 'https://www.notion.so/developers/tokens';
const file = () => dataPath('notion.json');
const waitFile = () => dataPath('notion-esperando.json');
const WAIT_MS = 15 * 60 * 1000;
/** O token copiado, sozinho ou no meio de um texto ("NOTION_TOKEN=ntn_…"). */
const findToken = (text) => String(text).match(/(?<![A-Za-z0-9_-])(?:ntn_|secret_)[A-Za-z0-9_-]{20,200}(?![A-Za-z0-9_-])/)?.[0] ?? '';

const token = () => {
  try {
    const saved = JSON.parse(fs.readFileSync(file(), 'utf-8')).token;
    return TOKEN.test(saved) ? saved : null;
  } catch { return null; }
};
export const hasNotion = () => token() !== null;

const REASON = {
  401: 'O Notion não aceita mais o seu token. Crie outro e diga: liga o meu Notion.',
  403: 'O seu token do Notion não tem permissão para isso.',
  404: 'O Notion não achou esse item. Ele pode ter sido apagado.',
  429: 'O Notion pediu para esperar um pouco. Tente de novo em um minuto.',
};
const id = (value) => { if (!ID.test(value)) throw new Error('Item do Notion inválido.'); return value; };

async function call(method, route, body, { get = fetch, key = token() } = {}) {
  let res;
  try {
    res = await get(API + route, { method, redirect: 'error', signal: AbortSignal.timeout(15000), headers: { Authorization: `Bearer ${key}`, 'Notion-Version': VERSION, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
  } catch { throw new Error('Não consegui falar com o Notion. Confira a internet.'); }
  if (!res.ok) throw new Error(REASON[res.status] ?? 'O Notion não respondeu direito agora. Tente de novo em instantes.');
  return res.json();
}

/** Lê o token copiado e só guarda se o Notion aceitar. @returns {Promise<boolean>} */
export async function connectNotion({ clipboard = readClipboard, get } = {}) {
  const key = findToken(await clipboard().catch(() => ''));
  if (!TOKEN.test(key)) return false;
  await call('GET', 'users/me', null, { get, key });
  fs.mkdirSync(path.dirname(file()), { recursive: true });
  fs.writeFileSync(file(), JSON.stringify({ token: key }), { encoding: 'utf-8', mode: 0o600 });
  fs.rmSync(waitFile(), { force: true });
  return true;
}
/** Abriu a página de tokens: por 15 minutos, o painel confere se um token foi copiado. */
export function waitForToken(now = Date.now()) {
  fs.mkdirSync(path.dirname(waitFile()), { recursive: true });
  fs.writeFileSync(waitFile(), JSON.stringify({ ate: now + WAIT_MS }), 'utf-8');
}
/** Só olha a área de transferência durante essa espera. @returns {Promise<string|null>} o que dizer */
export async function dueToken({ now = Date.now(), clipboard = readClipboard, connect = connectNotion } = {}) {
  let ate = 0;
  try { ({ ate } = JSON.parse(fs.readFileSync(waitFile(), 'utf-8'))); } catch { return null; }
  if (!(now < ate)) { fs.rmSync(waitFile(), { force: true }); return null; }
  const text = await clipboard().catch(() => '');
  if (!findToken(text)) return null;
  try { if (await connect({ clipboard: async () => text })) return 'Notion ligado. Pergunte: quais são minhas tarefas no Notion?'; } catch (err) {
    fs.rmSync(waitFile(), { force: true }); // token recusado: não repete o erro a cada volta
    return err.message;
  }
  return null;
}
export function disconnectNotion() {
  const had = hasNotion();
  fs.rmSync(file(), { force: true });
  return had;
}

const plain = (rich) => (rich ?? []).map((r) => r.plain_text ?? r.text?.content ?? '').join('').replace(/\s+/g, ' ').trim();
const TASKS = /\b(tarefas?|tasks?|to ?-?do|afazeres|pend[eê]ncias?|lista)\b/i;
const DONE = /^(conclu[ií]d[oa]s?|feit[oa]s?|done|complete[d]?|complet[oa]s?|finalizad[oa]s?|pronto|entregue)$/i;

/** O que marca uma linha como pronta: a coluna de status ou a caixinha. */
function doneRule(properties) {
  const all = Object.values(properties);
  const status = all.find((p) => p.type === 'status');
  if (status) {
    const { options = [], groups = [] } = status.status;
    const ids = groups.at(-1)?.option_ids ?? [];
    const done = options.filter((o) => ids.includes(o.id) || (!groups.length && DONE.test(o.name)));
    const open = options.find((o) => groups[0]?.option_ids?.includes(o.id)) ?? options[0];
    if (done.length) return { coluna: status.name, tipo: 'status', prontos: done.map((o) => o.name), feito: (done.find((o) => DONE.test(o.name)) ?? done[0]).name, aberto: open?.name };
  }
  const select = all.find((p) => p.type === 'select' && p.select?.options?.some((o) => DONE.test(o.name)));
  const box = all.find((p) => p.type === 'checkbox');
  if (box) return { coluna: box.name, tipo: 'checkbox' };
  if (!select) return null;
  const done = select.select.options.filter((o) => DONE.test(o.name)).map((o) => o.name);
  return { coluna: select.name, tipo: 'select', prontos: done, feito: done[0], aberto: select.select.options.find((o) => !DONE.test(o.name))?.name };
}

/** Colunas de prazo e prioridade, se a tabela tiver. */
const extras = (properties) => {
  const all = Object.values(properties);
  const dates = all.filter((p) => p.type === 'date');
  const prazo = dates.find((p) => /prazo|venc|entrega|data|due|date|quando|deadline/i.test(p.name)) ?? dates[0];
  const prioridade = all.find((p) => (p.type === 'select' || p.type === 'status') && /priorid|priority|urg[eê]ncia/i.test(p.name));
  return { ...(prazo ? { prazo: prazo.name } : {}), ...(prioridade ? { prioridade: { coluna: prioridade.name, tipo: prioridade.type, opcoes: (prioridade[prioridade.type]?.options ?? []).map((o) => o.name) } } : {}) };
};

async function sources(opts) {
  const { results } = await call('POST', 'search', { filter: { property: 'object', value: 'data_source' }, sort: { timestamp: 'last_edited_time', direction: 'descending' }, page_size: 20 }, opts);
  return results.filter((s) => !s.in_trash && s.properties).map((s) => ({ id: s.id, nome: plain(s.title) || 'Tabela sem nome', titulo: Object.values(s.properties).find((p) => p.type === 'title')?.name, regra: doneRule(s.properties), ...extras(s.properties) }))
    .filter((s) => s.titulo && s.regra).sort((a, b) => Number(TASKS.test(b.nome)) - Number(TASKS.test(a.nome))).slice(0, 4);
}
async function pages(opts) {
  const { results } = await call('POST', 'search', { filter: { property: 'object', value: 'page' }, sort: { timestamp: 'last_edited_time', direction: 'descending' }, page_size: 50 }, opts);
  return results.filter((p) => !p.in_trash && !/data_source|database/.test(p.parent?.type ?? '')).map((p) => ({ id: p.id, nome: plain(Object.values(p.properties ?? {}).find((x) => x.type === 'title')?.title) || 'Página sem nome' }))
    .sort((a, b) => Number(TASKS.test(b.nome)) - Number(TASKS.test(a.nome))).slice(0, 8);
}

/** @typedef {{ id: string, texto: string, feita: boolean, onde: string, tipo: 'linha'|'caixinha', regra?: object }} Tarefa */

/** Linhas de tabelas com status e caixinhas de páginas. @returns {Promise<Tarefa[]>} */
export async function listTasks(opts = {}) {
  const [tables, notes] = await Promise.all([sources(opts), pages(opts)]);
  const out = [];
  for (const s of tables) {
    const { results } = await call('POST', `data_sources/${id(s.id)}/query`, { page_size: 100, sorts: [{ timestamp: 'last_edited_time', direction: 'descending' }] }, opts);
    for (const p of results) {
      const texto = plain(p.properties?.[s.titulo]?.title);
      const value = p.properties?.[s.regra.coluna];
      const feita = s.regra.tipo === 'checkbox' ? value?.checkbox === true : s.regra.prontos.includes(value?.[s.regra.tipo]?.name);
      const prazo = s.prazo ? p.properties?.[s.prazo]?.date?.start : null;
      if (texto && !p.in_trash) out.push({ id: p.id, texto, feita, onde: s.nome, tipo: 'linha', regra: s.regra, ...(prazo ? { prazo } : {}) });
    }
  }
  for (const n of notes) {
    const { results } = await call('GET', `blocks/${id(n.id)}/children?page_size=100`, null, opts);
    for (const b of results) if (b.type === 'to_do' && plain(b.to_do.rich_text)) out.push({ id: b.id, texto: plain(b.to_do.rich_text), feita: b.to_do.checked, onde: n.nome, tipo: 'caixinha' });
  }
  return out;
}

/** Onde uma tarefa nova entra: a tabela de tarefas ou, sem ela, a página de tarefas. */
export async function taskHome(opts = {}) {
  const [table] = await sources(opts);
  if (table) return { id: table.id, nome: table.nome, tipo: 'linha', titulo: table.titulo, ...(table.prazo ? { prazo: table.prazo } : {}), ...(table.prioridade ? { prioridade: table.prioridade } : {}) };
  const list = await pages(opts);
  const page = list.find((p) => TASKS.test(p.nome)) ?? (list.length === 1 ? list[0] : null);
  return page ? { ...page, tipo: 'caixinha' } : null;
}

const rich = (text) => [{ type: 'text', text: { content: String(text).slice(0, 500) } }];
/** @param {{ prazo?: string, prioridade?: string }} [extra] - dia (2026-12-31) e opção que existe na coluna */
export const createTask = (home, texto, opts, extra = {}) => (home.tipo === 'linha'
  ? call('POST', 'pages', { parent: { type: 'data_source_id', data_source_id: id(home.id) }, properties: { [home.titulo]: { title: rich(texto) }, ...(extra.prazo && home.prazo ? { [home.prazo]: { date: { start: extra.prazo } } } : {}), ...(extra.prioridade && home.prioridade ? { [home.prioridade.coluna]: { [home.prioridade.tipo]: { name: extra.prioridade } } } : {}) } }, opts)
  : call('PATCH', `blocks/${id(home.id)}/children`, { children: [{ object: 'block', type: 'to_do', to_do: { rich_text: rich(texto), checked: false } }] }, opts));

export function setDone(t, feita, opts) {
  if (t.tipo === 'caixinha') return call('PATCH', `blocks/${id(t.id)}`, { to_do: { checked: feita } }, opts);
  const { coluna, tipo, feito, aberto } = t.regra;
  return call('PATCH', `pages/${id(t.id)}`, { properties: { [coluna]: tipo === 'checkbox' ? { checkbox: feita } : { [tipo]: { name: feita ? feito : aberto } } } }, opts);
}
export const trashTask = (t, opts) => (t.tipo === 'caixinha' ? call('DELETE', `blocks/${id(t.id)}`, null, opts) : call('PATCH', `pages/${id(t.id)}`, { in_trash: true }, opts));
