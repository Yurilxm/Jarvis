import { decodeWords, parseHeaders } from './headers.js';

/**
 * Corpo de e-mail → texto puro, para leitura no painel. HTML nunca é exibido:
 * vira texto, sem imagens, scripts nem endereços de rastreamento.
 */
const MAX_DEPTH = 8;
const MAX_TEXT = 60000;

const latin1 = (s) => Buffer.from(s, 'latin1');

function decodeTransfer(body, encoding) {
  if (/base64/i.test(encoding)) return Buffer.from(body, 'base64');
  if (/quoted-printable/i.test(encoding)) {
    return latin1(body.replace(/[ \t]+(?=\r?\n)/g, '').replace(/=\r?\n/g, '').replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))));
  }
  return latin1(body);
}

function toText(bytes, charset) {
  try {
    return new TextDecoder(charset || 'utf-8', { fatal: !charset }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Parâmetro de um campo: boundary="abc", charset=utf-8. */
const param = (value, name) => {
  const m = value.match(new RegExp(`;\\s*${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i'));
  return m ? m[1] ?? m[2] : '';
};

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', bull: '•', middot: '·', laquo: '«', raquo: '»', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', euro: '€', ordm: 'º', ordf: 'ª', deg: '°', zwnj: '', zwj: '', shy: '' };
const ACCENTS = { acute: '\u0301', grave: '\u0300', circ: '\u0302', tilde: '\u0303', uml: '\u0308', cedil: '\u0327', ring: '\u030a' };

export function decodeEntities(s) {
  return s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+\d*));/gi, (all, dec, hex, name) => {
    if (name) {
      if (Object.hasOwn(ENTITIES, name)) return ENTITIES[name];
      const accent = name.match(/^([a-z])(acute|grave|circ|tilde|uml|cedil|ring)$/i);
      return accent ? (accent[1] + ACCENTS[accent[2].toLowerCase()]).normalize('NFC') : all;
    }
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
  });
}

const SKIPPED = new Set(['style', 'script', 'head', 'title', 'svg']);
const BREAKS = new Set(['br', 'hr', '/p', '/div', '/tr', '/h1', '/h2', '/h3', '/h4', '/h5', '/h6', '/table', '/ul', '/ol', '/blockquote']);

/** Site de destino de um <a href>, ou '' se não for http(s). */
function linkHost(tag) {
  const href = tag.match(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i);
  try {
    const url = new URL(decodeEntities(href?.[1] ?? href?.[2] ?? href?.[3] ?? '').trim());
    return /^https?:$/.test(url.protocol) ? url.host : '';
  } catch {
    return '';
  }
}

/**
 * Uma passada só, da esquerda para a direita: o HTML vem de estranhos, e
 * expressões regulares sobre ele inteiro travavam com tags sem fechamento.
 * @param {string} html
 * @returns {string}
 */
export function htmlToText(html) {
  const lower = html.toLowerCase();
  const out = [];
  let link = null; // { host, from }: posição em `out` onde o rótulo começou
  let pos = 0;
  const closeLink = () => {
    if (link && out.slice(link.from).join('').trim()) out.push(` [link: ${link.host}] `);
    link = null;
  };
  while (pos < html.length) {
    const open = html.indexOf('<', pos);
    if (open < 0) break;
    out.push(decodeEntities(html.slice(pos, open).replace(/\s+/g, ' ')));
    if (lower.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      pos = end < 0 ? html.length : end + 3;
      continue;
    }
    if (!/[a-z/!?]/.test(lower[open + 1] ?? '')) {
      out.push('<'); // "a < b" não é tag
      pos = open + 1;
      continue;
    }
    const close = html.indexOf('>', open);
    if (close < 0) return out.join(''); // tag cortada
    const name = lower.slice(open + 1, Math.min(close, open + 14)).match(/^\/?[a-z][a-z0-9]*/)?.[0] ?? '';
    pos = close + 1;
    if (SKIPPED.has(name)) {
      const end = lower.indexOf(`</${name}`, pos);
      const after = end < 0 ? -1 : html.indexOf('>', end);
      pos = after < 0 ? html.length : after + 1;
    } else if (name === 'a') {
      closeLink();
      const host = linkHost(html.slice(open, Math.min(close, open + 8192)));
      if (host) link = { host, from: out.length };
    } else if (name === '/a') closeLink();
    else if (name === 'li') out.push('\n• ');
    else if (BREAKS.has(name)) out.push('\n');
    else if (name === '/td' || name === '/th') out.push(' ');
  }
  if (pos < html.length) out.push(decodeEntities(html.slice(pos).replace(/\s+/g, ' ')));
  closeLink();
  return out.join('');
}

/** Endereço completo vira só o site: os longos são de rastreamento. */
const shortenLinks = (s) => s.replace(/https?:\/\/([^/\s?#<>")\]]+)[^\s<>")\]]*/gi, (_, host) => `[link: ${host.split('@').pop()}]`);

// Caracteres invisíveis, usados para encher a prévia, e os que invertem o texto
const tidy = (s) => s
  .replace(/\r\n?/g, '\n')
  // eslint-disable-next-line no-control-regex
  .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u00ad\u034f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
  .replace(/[ \t\u00a0\u2007]+/g, ' ')
  .replace(/ ?\n ?/g, '\n')
  .replace(/\n{3,}/g, '\n\n')
  .trim();

function splitParts(body, boundary) {
  const parts = [];
  let current = null;
  for (const line of body.split('\n')) {
    const mark = line.replace(/\s+$/, '');
    if (mark === `--${boundary}` || mark === `--${boundary}--`) {
      if (current) parts.push(current.join('\n'));
      if (mark.endsWith('--') && mark !== `--${boundary}`) return parts;
      current = [];
    } else current?.push(line);
  }
  if (current) parts.push(current.join('\n')); // mensagem cortada
  return parts;
}

function walk(raw, found, depth) {
  const end = raw.search(/\r?\n\r?\n/);
  const headless = /^\r?\n/.test(raw); // parte sem cabeçalho: é texto puro
  const fields = headless ? new Map() : parseHeaders(end < 0 ? raw : raw.slice(0, end));
  const body = headless ? raw.replace(/^\r?\n/, '') : end < 0 ? '' : raw.slice(end).replace(/^\r?\n\r?\n/, '');
  const type = fields.get('content-type') ?? 'text/plain';
  const kind = type.split(';')[0].trim().toLowerCase();
  const disposition = fields.get('content-disposition') ?? '';
  const name = param(disposition, 'filename') || param(type, 'name');

  if (kind.startsWith('multipart/')) {
    const boundary = param(type, 'boundary');
    if (boundary && depth < MAX_DEPTH) for (const part of splitParts(body, boundary)) walk(part, found, depth + 1);
    return;
  }
  if (/^attachment/i.test(disposition) || (kind !== 'text/plain' && kind !== 'text/html')) {
    if (name) found.attachments.push(tidy(decodeWords(name)).slice(0, 120));
    return;
  }
  found[kind === 'text/html' ? 'html' : 'plain'].push(toText(decodeTransfer(body, fields.get('content-transfer-encoding') ?? ''), param(type, 'charset')));
}

/** @param {string} raw @returns {{ plain: string[], html: string[], attachments: string[] }} */
export function mailParts(raw) {
  const found = { plain: [], html: [], attachments: [] };
  walk(raw, found, 0);
  return found;
}

/**
 * @param {string} raw - mensagem inteira, em latin1
 * @returns {{ text: string, attachments: string[], truncated: boolean }}
 */
export function extractBody(raw) {
  const found = mailParts(raw);
  const plain = tidy(shortenLinks(found.plain.join('\n\n')));
  // Alguns mandam a parte de texto vazia ou só com "veja no navegador"
  const useHtml = found.html.length > 0 && (plain.length < 80 || /<\w+[^>]*>/.test(plain));
  const text = useHtml ? tidy(shortenLinks(htmlToText(found.html.join('\n\n')))) || plain : plain;
  return { text: text.slice(0, MAX_TEXT), attachments: [...new Set(found.attachments)], truncated: text.length > MAX_TEXT };
}
