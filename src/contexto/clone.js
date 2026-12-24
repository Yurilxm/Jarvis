import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const CLONE_TIMEOUT_MS = 3 * 60 * 1000;

/** Opções que impedem o repositório clonado de executar ou apontar para fora. */
export const SAFE_GIT_CONFIG = [
  '-c', 'core.symlinks=false',
  '-c', 'core.hooksPath=',
  '-c', 'core.fsmonitor=false',
  '-c', 'credential.helper=',
  '-c', 'protocol.allow=never',
  '-c', 'protocol.https.allow=always',
];

/**
 * Ambiente do git. O token vai por GIT_CONFIG_*, equivalente a
 * `-c http.extraHeader=...`, mas fora da linha de comando, que qualquer
 * processo do usuário consegue listar. Restrito ao github.com e nunca gravado
 * em .git/config. O GitHub só aceita token pessoal no git via Basic.
 *
 * @param {string} [token]
 * @returns {NodeJS.ProcessEnv}
 */
export function buildGitEnv(token) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_LFS_SKIP_SMUDGE: '1' };
  if (token) {
    const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
    env.GIT_CONFIG_COUNT = '1';
    env.GIT_CONFIG_KEY_0 = 'http.https://github.com/.extraHeader';
    env.GIT_CONFIG_VALUE_0 = `Authorization: Basic ${basic}`;
  }
  return env;
}

/** @returns {string[]} argumentos do git clone */
export function buildCloneArgs(url, dest, depth) {
  return [
    ...SAFE_GIT_CONFIG,
    'clone', '--quiet', '--depth', String(depth), '--single-branch', '--no-tags', '--template=',
    '--', url, dest,
  ];
}

function runClone(args, env) {
  return new Promise((resolve, reject) => {
    execFile('git', args, { env, timeout: CLONE_TIMEOUT_MS, windowsHide: true }, (err, _out, stderr) => {
      if (!err) return resolve();
      const last = String(stderr || err.message).trim().split('\n').pop();
      reject(Object.assign(new Error(err.killed ? 'O clone demorou demais.' : last), { notFound: /not found|could not read Username|Authentication failed|403/i.test(stderr) }));
    });
  });
}

/**
 * Clona em uma pasta temporária, entrega a `fn` e sempre apaga a pasta.
 * Tenta sem credencial; só usa o token se o repositório não for público.
 *
 * @template T
 * @param {{ url: string }} repo
 * @param {{ depth: number, token?: string, clone?: Function }} opts
 * @param {(dir: string, info: { isPrivate: boolean }) => Promise<T>} fn
 * @returns {Promise<T>}
 */
export async function withClone(repo, { depth, token, clone = runClone }, fn) {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-contexto-'));
  try {
    let dir = path.join(base, 'repo');
    let isPrivate = false;
    try {
      await clone(buildCloneArgs(repo.url, dir, depth), buildGitEnv());
    } catch (err) {
      if (!err.notFound) throw new Error(`Não consegui clonar: ${err.message}`);
      if (!token) throw new Error('Repositório não encontrado ou privado. Para repositório privado, configure o GITHUB_TOKEN.');
      isPrivate = true;
      dir = path.join(base, 'repo-privado');
      try {
        await clone(buildCloneArgs(repo.url, dir, depth), buildGitEnv(token));
      } catch {
        throw new Error('Repositório não encontrado ou o GITHUB_TOKEN não tem acesso a ele.');
      }
    }
    return await fn(dir, { isPrivate });
  } finally {
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}
