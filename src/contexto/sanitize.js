import ignore from 'ignore';
import { sanitizeDiff } from '../commit/sanitize.js';
import { DEFAULT_IGNORE_PATTERNS, readJarvisIgnore } from '../config/ignore.js';

const ENV_EXAMPLE = /(^|\/)\.env\.(example|sample|template|exemplo)$|(^|\/)env\.example$/i;

/** Modelo de .env, o único arquivo de ambiente que pode ser lido. */
export function isEnvExample(rel) {
  return ENV_EXAMPLE.test(rel);
}

/**
 * Filtro de arquivos: padrões sensíveis do Jarvis, .jarvisignore do projeto e
 * o que o git local ignora. Os padrões sensíveis valem sempre: um repositório
 * de terceiros não pode desativá-los com "@disable".
 *
 * @param {string} root
 * @param {string[]} [gitIgnored]
 * @returns {(rel: string) => boolean}
 */
export function buildExclusion(root, gitIgnored = []) {
  const ig = ignore().add(DEFAULT_IGNORE_PATTERNS);
  try { ig.add(readJarvisIgnore(root).custom); } catch { /* arquivo ilegível */ }
  const fromGit = new Set(gitIgnored);
  return (rel) => {
    if (isEnvExample(rel)) return false;
    return ig.ignores(rel) || fromGit.has(rel);
  };
}

/** Remove segredos do texto final. @returns {{ text: string, removed: number }} */
export function sanitizeText(text) {
  const { sanitized, warnings } = sanitizeDiff(text);
  return { text: sanitized, removed: warnings.length };
}
