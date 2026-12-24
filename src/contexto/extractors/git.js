import { execFileSync } from 'node:child_process';
import { SAFE_GIT_CONFIG } from '../clone.js';

/** Git somente leitura, com as mesmas travas do clone. null se falhar. */
export function safeGit(root, args) {
  try {
    return execFileSync('git', [...SAFE_GIT_CONFIG, ...args], {
      cwd: root, encoding: 'utf-8', stdio: 'pipe', timeout: 20000, windowsHide: true, maxBuffer: 32 * 1024 * 1024,
      env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
    }).trim();
  } catch {
    return null;
  }
}

/** Branch e commits recentes. Sem autores nem e-mails: são dados pessoais. */
export function extractGit({ root, isGit, maxCommits }) {
  if (!isGit) return { title: 'Git', lines: ['A pasta não é um repositório Git.'] };
  const branch = safeGit(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  const log = safeGit(root, ['log', `--max-count=${maxCommits}`, '--no-show-signature', '--date=short', '--pretty=format:- %ad %h %s', '--', '.']);
  const commits = log ? log.split('\n').map((l) => l.slice(0, 160)) : [];
  return {
    title: 'Git',
    lines: [
      ...(branch ? [`Branch: ${branch}`] : []),
      commits.length ? `Últimos ${commits.length} commit(s):` : 'Sem commits.',
      ...commits,
    ],
    shrinkable: true,
  };
}
