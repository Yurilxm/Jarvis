/** Leitura de cabeçalhos de e-mail (RFC 5322) e de textos codificados (RFC 2047). */

function decodeBytes(bytes, charset) {
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Texto cru: UTF-8 quando for válido, senão o conjunto antigo do Windows. */
function decodeRaw(latin1) {
  const bytes = Buffer.from(latin1, 'latin1');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/**
 * Decodifica "=?UTF-8?B?...?=". Palavras vizinhas do mesmo charset são unidas
 * antes, porque um caractere pode vir partido entre elas.
 * @param {string} value - em latin1, como está no arquivo
 */
export function decodeWords(value) {
  const word = /=\?([^?*\s]+)(?:\*[^?]*)?\?([bq])\?([^?]*)\?=/gi;
  let out = '';
  let last = 0;
  let pending = null;
  const flush = () => {
    if (pending) out += decodeBytes(Buffer.concat(pending.parts), pending.charset);
    pending = null;
  };
  for (const m of value.matchAll(word)) {
    const between = value.slice(last, m.index);
    const charset = m[1].toLowerCase();
    if (pending && (between.trim() || pending.charset !== charset)) flush();
    // Espaço entre duas palavras codificadas não faz parte do texto
    if (between.trim() || last === 0) out += decodeRaw(between);
    const bytes = m[2].toLowerCase() === 'b'
      ? Buffer.from(m[3], 'base64')
      : Buffer.from(m[3].replace(/_/g, ' ').replace(/=([0-9a-f]{2})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1');
    pending ??= { charset, parts: [] };
    pending.parts.push(bytes);
    last = m.index + m[0].length;
  }
  flush();
  return out + decodeRaw(value.slice(last));
}

/**
 * @param {string} value - primeiro remetente de um campo From
 * @returns {{ address: string, name: string }}
 */
export function parseAddress(value) {
  const m = value.match(/^\s*("(?:[^"\\]|\\.)*"|[^<]*)<([^>]*)>/);
  if (!m) return { address: (value.match(/[^\s,;<>()"]+@[^\s,;<>()"]+/)?.[0] ?? '').toLowerCase(), name: '' };
  const name = m[1].trim().replace(/^"([\s\S]*)"$/, '$1').replace(/\\(.)/g, '$1');
  return { address: m[2].trim().toLowerCase(), name: decodeWords(name).trim() };
}

/**
 * Bloco de cabeçalhos → campos em minúsculas. Vale a primeira ocorrência.
 * @param {string} block - em latin1
 * @returns {Map<string, string>}
 */
export function parseHeaders(block) {
  const fields = new Map();
  for (const line of block.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const m = line.match(/^([!-9;-~]+):[ \t]*(.*)$/);
    if (m && !fields.has(m[1].toLowerCase())) fields.set(m[1].toLowerCase(), m[2].trim());
  }
  return fields;
}
