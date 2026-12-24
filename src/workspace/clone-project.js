import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { GITHUB_TOKEN } from '../config/env.js';
import { buildGitEnv, SAFE_GIT_CONFIG } from '../contexto/clone.js';
import { parseGithubUrl } from '../contexto/url.js';
import { runGit } from './git-info.js';

const TIMEOUT_MS = 5 * 60 * 1000;

const runClone = (args, env) => new Promise((resolve, reject) => {
  execFile('git', args, { env, timeout: TIMEOUT_MS, windowsHide: true }, (err, _out, stderr) => {
    if (!err) return resolve();
    return reject(Object.assign(new Error(err.killed ? 'O download demorou demais.' : 'O GitHub recusou o download.'), { denied: /not found|could not read Username|Authentication failed|403/i.test(stderr) }));
  });
});

/**
 * Baixa o repositório inteiro, com histórico, para trabalhar nele. Nenhum
 * código dele é executado. O token só entra se o repositório não for público,
 * e nunca fica gravado na pasta.
 */
export async function cloneProject({ url }, dest, { token = GITHUB_TOKEN, run = runClone } = {}) {
  const args = [...SAFE_GIT_CONFIG, 'clone', '--quiet', '--template=', '--', url, dest];
  const attempt = async (env) => {
    try { await run(args, env); } catch (err) {
      fs.rmSync(dest, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); // a pasta era nossa: não existia antes
      throw err;
    }
  };
  try {
    await attempt(buildGitEnv());
  } catch (err) {
    if (!err.denied) throw err;
    if (!token) throw new Error('Não achei esse repositório. Se ele for privado, configure o GITHUB_TOKEN com: jarvis config');
    try { await attempt(buildGitEnv(token)); } catch { throw new Error('Não achei esse repositório, ou o seu GITHUB_TOKEN não tem acesso a ele.'); }
  }
}

/** A pasta já é esse repositório? */
export async function sameOrigin(dir, repo, { git = runGit } = {}) {
  if (!fs.existsSync(path.join(dir, '.git'))) return false;
  try {
    return parseGithubUrl((await git(dir, ['config', '--get', 'remote.origin.url'])).trim()).url.toLowerCase() === repo.url.toLowerCase();
  } catch {
    return false;
  }
}
