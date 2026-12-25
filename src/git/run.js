import { execFileSync } from 'node:child_process';

/**
 * Executa o git sem passar por shell: os argumentos vão em array, então
 * nomes de branch com `;`, `&` ou `$(...)` nunca viram comando.
 *
 * @param {string[]} args
 * @param {import('node:child_process').ExecFileSyncOptions} [opts]
 * @returns {string}
 */
export function git(args, opts = {}) {
  const out = execFileSync('git', args, { windowsHide: true, encoding: 'utf-8', stdio: 'pipe', ...opts });
  return typeof out === 'string' ? out : '';
}

/**
 * Valida um nome de branch vindo de fora (usuário, PR, voz). Recusa o que o
 * git interpretaria como opção (`-x`) e caracteres inválidos em refs.
 *
 * @param {string} name
 * @returns {string} o próprio nome
 */
export function assertBranchName(name) {
  const value = String(name ?? '').trim();
  const invalid =
    !value ||
    value.startsWith('-') ||
    value.startsWith('/') ||
    value.endsWith('/') ||
    value.endsWith('.') ||
    value.includes('..') ||
    value.includes('@{') ||
    // eslint-disable-next-line no-control-regex
    /[\s~^:?*[\\\x00-\x1f\x7f]/.test(value);
  if (invalid) throw new Error(`Nome de branch inválido: '${value}'`);
  return value;
}
