import fs from 'node:fs';
import path from 'node:path';

const SKIP_DIRS = new Set([
  '.git', 'node_modules', 'vendor', 'venv', '.venv', 'env', '__pycache__', 'dist', 'build', 'out',
  'target', 'coverage', '.next', '.nuxt', '.cache', '.idea', '.vscode', '.jarvis', 'staticfiles',
  '.pytest_cache', '.mypy_cache', '.tox', '.gradle',
]);
const MAX_FILES = 20000;
const MAX_DEPTH = 15;

/**
 * Lista os arquivos do projeto. Usa lstat e nunca segue links simbólicos: um
 * link no repositório poderia apontar para ~/.ssh.
 *
 * @param {string} root
 * @param {{ isExcluded?: (rel: string) => boolean, maxFiles?: number }} [opts]
 * @returns {{ files: { path: string, size: number }[], skipped: { dirs: string[], symlinks: number, ignored: number, truncated: boolean } }}
 *   caminhos sempre com "/"
 */
export function walk(root, { isExcluded = () => false, maxFiles = MAX_FILES } = {}) {
  const files = [];
  const skipped = { dirs: [], symlinks: 0, ignored: 0, truncated: false };

  const visit = (rel, depth) => {
    let names;
    try {
      names = fs.readdirSync(path.join(root, rel)).sort();
    } catch {
      return; // sem permissão
    }
    for (const name of names) {
      if (files.length >= maxFiles) { skipped.truncated = true; return; }
      const child = rel ? `${rel}/${name}` : name;
      let stat;
      try { stat = fs.lstatSync(path.join(root, child)); } catch { continue; }

      if (stat.isSymbolicLink()) {
        skipped.symlinks += 1;
      } else if (stat.isDirectory()) {
        if (SKIP_DIRS.has(name)) { if (name !== '.git') skipped.dirs.push(child); }
        else if (isExcluded(child + '/')) skipped.ignored += 1;
        else if (depth >= MAX_DEPTH) skipped.truncated = true;
        else visit(child, depth + 1);
      } else if (stat.isFile()) {
        if (isExcluded(child)) skipped.ignored += 1;
        else files.push({ path: child, size: stat.size });
      }
    }
  };
  visit('', 0);
  return { files, skipped };
}
