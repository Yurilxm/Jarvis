import { COMMAND_CATALOG } from './commands/menu.js';
import { editDistance } from './voice/intentMatcher.js';

/**
 * Aliases curtos da CLI e resolução de comando.
 */
export const ALIASES = {
  c: 'commit',
  s: 'status',
  m: 'merge',
  b: 'branch',
  p: 'pull',
  u: 'update',
  r: 'review',
  d: 'docs',
  h: 'history',
  i: 'init',
  j: 'jira',
  t: 'today',
  a: 'analyze',
  w: 'scan',
  tr: 'transcrever',
  ctx: 'contexto',
  projetos: 'workspace'
};

/** Quem errou uma letra: "stauts" → status. @returns {string|null} */
export function closestCommand(raw) {
  const names = [...new Set(COMMAND_CATALOG.map((c) => c.argv[0]))];
  const [best] = names.map((n) => ({ n, d: editDistance(String(raw).toLowerCase(), n) })).sort((a, b) => a.d - b.d);
  return best && best.d <= Math.max(1, Math.floor(best.n.length / 3)) ? best.n : null;
}

/**
 * Resolve alias curto para o comando canônico.
 * @param {string|undefined} raw
 * @returns {string|undefined}
 */
export function resolveCommand(raw) {
  if (!raw) return raw;
  return ALIASES[raw] || raw;
}
