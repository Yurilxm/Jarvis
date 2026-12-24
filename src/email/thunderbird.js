import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { decodeWords, parseAddress, parseHeaders } from './headers.js';
import { parseMork } from './mork.js';

/**
 * Lê a caixa de entrada da cópia local do Thunderbird, sem credencial.
 *
 * SOMENTE LEITURA: aqui os arquivos só são abertos com 'r'. Nada é gravado,
 * movido, travado ou apagado na pasta do Thunderbird, que pode estar aberto.
 */

const READ = 0x1;
const STARRED = 0x4;
const MESSAGE_MAX = 40 * 1024 * 1024;
const EXPUNGED = 0x8;
const IMAP_DELETED = 0x200000;
const HEADER_CHUNK = 16 * 1024;
const HEADER_MAX = 512 * 1024;
const SCAN_CHUNK = 4 * 1024 * 1024;
const MESSAGE_ROWS = 'ns:msg:db:row:scope:msgs:all/';
const MESSAGE_TABLE = 'ns:msg:db:table:kind:msgs';

/** Pasta de dados do Thunderbird em cada sistema. */
export function thunderbirdRoot(env = process.env, platform = process.platform) {
  if (platform === 'win32') return path.join(env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Thunderbird');
  if (platform === 'darwin') return path.join(os.homedir(), 'Library', 'Thunderbird');
  return path.join(os.homedir(), '.thunderbird');
}

function readIni(file) {
  let text;
  try {
    text = fs.readFileSync(file, 'utf-8');
  } catch {
    return [];
  }
  const sections = [];
  for (const line of text.split(/\r?\n/)) {
    const head = line.match(/^\[(.+)\]$/);
    if (head) sections.push({ section: head[1] });
    const pair = line.match(/^([^=]+)=(.*)$/);
    if (pair && sections.length) sections.at(-1)[pair[1]] = pair[2];
  }
  return sections;
}

/**
 * Perfis, do mais provável ao menos. O que o Thunderbird abre está em
 * [Install...]; o "Default=1" do profiles.ini costuma ser um perfil vazio.
 * @returns {string[]}
 */
export function listProfiles(root) {
  const ini = readIni(path.join(root, 'profiles.ini'));
  const absolute = (p) => (path.isAbsolute(p) ? p : path.join(root, p));
  const installs = [...ini.filter((s) => /^Install/.test(s.section)), ...readIni(path.join(root, 'installs.ini'))];
  const profiles = ini.filter((s) => /^Profile/.test(s.section) && s.Path);
  const ordered = [
    ...installs.map((s) => s.Default).filter(Boolean),
    ...profiles.filter((s) => s.Default === '1').map((s) => s.Path),
    ...profiles.map((s) => s.Path),
  ].map(absolute);
  return [...new Set(ordered)].filter((p) => fs.existsSync(p));
}

/** Caixas de entrada de um perfil: uma por conta. */
export function listInboxes(profile) {
  const found = [];
  for (const kind of ['ImapMail', 'Mail']) {
    const base = path.join(profile, kind);
    if (!fs.existsSync(base)) continue;
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const dir = path.join(base, entry.name);
      const inbox = fs.readdirSync(dir).find((n) => /^inbox$/i.test(n) && fs.statSync(path.join(dir, n)).isFile());
      if (inbox) found.push({ account: entry.name, mbox: path.join(dir, inbox), index: path.join(dir, inbox + '.msf') });
    }
  }
  return found;
}

/**
 * @param {{ root?: string, account?: string }} [opts] - `account`: parte do nome da pasta da conta
 * @returns {{ account: string, mbox: string, index: string }}
 */
export function findInbox({ root = thunderbirdRoot(), account } = {}) {
  const profiles = listProfiles(root);
  if (profiles.length === 0) throw new Error('Não encontrei o Thunderbird neste computador. Instale, adicione a conta e tente de novo.');
  const inboxes = profiles.map(listInboxes).find((list) => list.length) ?? [];
  if (inboxes.length === 0) throw new Error('O Thunderbird está instalado, mas sem caixa de entrada baixada. Abra-o e espere os e-mails chegarem.');

  const wanted = inboxes.filter((i) => i.account.toLowerCase().includes((account ?? 'yahoo').toLowerCase()));
  const chosen = account || wanted.length ? wanted : inboxes;
  if (chosen.length === 1) return chosen[0];
  const names = inboxes.map((i) => i.account).join(', ');
  throw new Error(`${chosen.length ? 'Há mais de uma conta' : `Não há conta "${account}"`} no Thunderbird. Escolha com --conta: ${names}`);
}

const number = (value, radix) => {
  const n = parseInt(value ?? '', radix);
  return Number.isNaN(n) ? null : n;
};

/** Mensagens do índice .msf, com o estado de lido que o Thunderbird mostra. */
export function readIndex(file) {
  const { rows, tables } = parseMork(fs.readFileSync(file));
  const table = [...tables].find(([key, t]) => key.startsWith(MESSAGE_ROWS) && t.kind === MESSAGE_TABLE);
  if (!table) throw new Error('O índice do Thunderbird não tem a lista de mensagens.');
  return [...table[1].rows].map((key) => {
    const cells = rows.get(key) ?? new Map();
    const seconds = number(cells.get('date'), 16);
    return {
      uid: number(key.slice(MESSAGE_ROWS.length), 16),
      flags: number(cells.get('flags'), 16) ?? 0,
      offset: number(cells.get('storeToken') || undefined, 10),
      size: number(cells.get('offlineMsgSize') || undefined, 16),
      messageId: cells.get('message-id') || null,
      sender: cells.get('sender') ?? '',
      subject: cells.get('subject') ?? '',
      date: seconds ? new Date(seconds * 1000) : null,
    };
  });
}

/** Cabeçalhos da mensagem que começa em `offset`, ou null se não houver uma ali. */
function readHeadersAt(fd, offset) {
  let block = '';
  while (block.length < HEADER_MAX) {
    const buf = Buffer.alloc(HEADER_CHUNK);
    const n = fs.readSync(fd, buf, 0, buf.length, offset + block.length);
    block += buf.toString('latin1', 0, n);
    if (!block.startsWith('From ')) return null;
    const end = block.search(/\r?\n\r?\n/);
    if (end >= 0) return parseHeaders(block.slice(block.indexOf('\n') + 1, end));
    if (n < buf.length) return null;
  }
  return null;
}

function toMessage(uid, fields, base = {}) {
  const from = parseAddress(fields.get('from') ?? '');
  const parsed = new Date(fields.get('date') ?? NaN);
  return {
    uid,
    messageId: fields.get('message-id') ?? base.messageId ?? null,
    from: from.address,
    fromName: from.name,
    subject: decodeWords(fields.get('subject') ?? ''),
    date: base.date ?? (Number.isNaN(parsed.getTime()) ? null : parsed),
    listUnsubscribe: fields.has('list-unsubscribe'),
    bulk: /^(bulk|list|junk)/i.test(fields.get('precedence') ?? ''),
    // Vale o primeiro campo, que é o do Yahoo; os de baixo o remetente pode forjar
    authFailed: /\bdmarc=fail\b/i.test(fields.get('authentication-results') ?? ''),
  };
}

/** Só com o índice: e-mail ainda não baixado, ou mbox em reorganização. */
function fromIndexOnly(entry) {
  const latin1 = (s) => Buffer.from(s, 'utf-8').toString('latin1');
  const fields = new Map([['from', latin1(entry.sender)], ['subject', latin1(entry.subject)]]);
  return toMessage(entry.uid, fields, entry);
}

const bareId = (id) => (id ?? '').replace(/[<>\s]/g, '');
const newestFirst = (a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0) || b.uid - a.uid;

/** Posições onde começa uma mensagem: "From " no início do arquivo ou após linha em branco. */
function scanOffsets(fd) {
  const offsets = [];
  const overlap = 8;
  const buf = Buffer.alloc(SCAN_CHUNK);
  for (let pos = 0; ;) {
    const n = fs.readSync(fd, buf, 0, buf.length, pos);
    const text = buf.toString('latin1', 0, n);
    if (pos === 0 && text.startsWith('From ')) offsets.push(0);
    for (const m of text.matchAll(/\n\r?\n(?=From )/g)) {
      const at = pos + m.index + m[0].length;
      if (at > (offsets.at(-1) ?? -1)) offsets.push(at);
    }
    if (n < buf.length) return offsets;
    pos += n - overlap;
  }
}

/** Sem índice: estado de lido do X-Mozilla-Status gravado no mbox. */
function readFromMbox(fd) {
  const entries = [];
  for (const offset of scanOffsets(fd)) {
    const fields = readHeadersAt(fd, offset);
    // O Thunderbird sempre grava este campo; sem ele, é o corpo de outro e-mail
    if (!fields?.has('x-mozilla-status')) continue;
    const status = number(fields.get('x-mozilla-status'), 16) ?? 0;
    const status2 = number(fields.get('x-mozilla-status2'), 16) ?? 0;
    if (status & (READ | EXPUNGED) || status2 & IMAP_DELETED) continue;
    entries.push(toMessage(offset, fields));
  }
  return entries.sort(newestFirst);
}

const FIND_CHUNK = 8 * 1024 * 1024;
const FIND_OVERLAP = 64 * 1024; // cabeçalho de uma mensagem partido entre dois blocos

/** Procura o começo de uma mensagem no mbox pelo Message-ID. */
function findByMessageId(fd, messageId) {
  const id = bareId(messageId);
  if (!id) return null;
  const buf = Buffer.alloc(FIND_CHUNK + FIND_OVERLAP);
  for (let pos = 0; ; pos += FIND_CHUNK) {
    const n = fs.readSync(fd, buf, 0, buf.length, pos);
    if (n === 0) return null;
    const text = buf.toString('latin1', 0, n);
    for (let at = text.indexOf(id); at >= 0; at = text.indexOf(id, at + 1)) {
      const start = text.startsWith('From ') && text.lastIndexOf('\nFrom ', at) < 0 ? 0 : text.lastIndexOf('\nFrom ', at) + 1;
      // Só vale no cabeçalho; o mesmo id aparece em respostas, no References
      if (/(?:^|\n)message-id:\s*<?$/i.test(text.slice(start, at)) && !/\r?\n\r?\n/.test(text.slice(start, at))) return pos + start;
    }
    if (n < buf.length) return null;
  }
}

/**
 * Uma mensagem inteira da cópia local. Só leitura: continua não lida.
 * @returns {{ message: object, raw: string }|null} null se não existe mais ou o corpo não foi baixado
 */
export function readMessage(inbox, uid) {
  const entry = readIndex(inbox.index).find((e) => e.uid === uid && !(e.flags & (EXPUNGED | IMAP_DELETED)));
  if (!entry || entry.offset === null || !entry.size) return null;
  const fd = fs.openSync(inbox.mbox, 'r');
  try {
    const matches = (f) => f && (!entry.messageId || bareId(f.get('message-id')) === bareId(entry.messageId));
    let { offset } = entry;
    let fields = readHeadersAt(fd, offset);
    if (!matches(fields)) {
      // O Thunderbird compactou a pasta e o índice ainda não acompanhou
      offset = findByMessageId(fd, entry.messageId);
      fields = offset === null ? null : readHeadersAt(fd, offset);
      if (!matches(fields)) return null;
    }
    const size = Math.min(entry.size, MESSAGE_MAX);
    const buf = Buffer.alloc(size + 200); // o tamanho não conta a linha "From " do mbox
    const n = fs.readSync(fd, buf, 0, buf.length, offset);
    const text = buf.toString('latin1', 0, n);
    const raw = text.startsWith('From ') ? text.slice(text.indexOf('\n') + 1) : text;
    return { message: { ...toMessage(uid, fields, entry), starred: Boolean(entry.flags & STARRED) }, raw: raw.slice(0, size) };
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Não lidos da caixa local, do mais novo ao mais antigo.
 *
 * Em conta IMAP o Thunderbird baixa tudo com X-Mozilla-Status "lido" e guarda
 * o estado real só no .msf. Por isso o índice manda e o mbox fornece os
 * cabeçalhos; o X-Mozilla-Status só é usado se não der para ler o índice.
 *
 * @param {{ mbox: string, index: string }} inbox - ver findInbox
 * @param {{ limit?: number, onProgress?: (done: number, total: number) => void }} [opts]
 * @returns {{ messages: object[], totalUnread: number, updatedAt: Date, indexError: string|null }}
 */
export function readUnread(inbox, { limit = Infinity, onProgress } = {}) {
  const fd = fs.openSync(inbox.mbox, 'r');
  try {
    let entries;
    try {
      entries = readIndex(inbox.index);
    } catch (err) {
      const all = readFromMbox(fd);
      const messages = all.slice(0, limit);
      onProgress?.(messages.length, messages.length);
      return { messages, totalUnread: all.length, updatedAt: fs.fstatSync(fd).mtime, indexError: err.code ?? err.message };
    }

    const unread = entries.filter((e) => !(e.flags & (READ | EXPUNGED | IMAP_DELETED))).sort(newestFirst);
    const selected = unread.slice(0, limit);
    const messages = selected.map((entry, i) => {
      const fields = entry.offset === null ? null : readHeadersAt(fd, entry.offset);
      // Confere o Message-ID: a compactação do Thunderbird muda as posições
      const same = fields && (!entry.messageId || !fields.has('message-id') || bareId(fields.get('message-id')) === bareId(entry.messageId));
      if ((i + 1) % 100 === 0 || i + 1 === selected.length) onProgress?.(i + 1, selected.length);
      return { ...(same ? toMessage(entry.uid, fields, entry) : fromIndexOnly(entry)), starred: Boolean(entry.flags & STARRED) };
    });
    return { messages, totalUnread: unread.length, updatedAt: fs.statSync(inbox.index).mtime, indexError: null };
  } finally {
    fs.closeSync(fd);
  }
}
