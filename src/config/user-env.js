/**
 * Atualiza chaves em um texto .env sem tocar no resto. Antes o arquivo era
 * recriado só com as chaves conhecidas, e qualquer outra variável sumia.
 *
 * @param {string} content
 * @param {Record<string, string>} values
 * @returns {string}
 */
export function mergeEnvContent(content, values) {
  const pending = new Map(Object.entries(values));
  const lines = content.replace(/\s+$/, '').split(/\r?\n/).map((line) => {
    const key = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=/)?.[1];
    if (!key || !(key in values)) return line;
    pending.delete(key);
    return `${key}=${values[key]}`;
  });
  for (const [key, value] of pending) lines.push(`${key}=${value}`);
  return lines.join('\n').replace(/^\n+/, '') + '\n';
}
