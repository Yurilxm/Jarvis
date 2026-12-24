import { execFile } from 'node:child_process';

/**
 * Consulta o git em outro projeto sem travar o painel. Não grava nem o índice,
 * e ignora o fsmonitor do repositório, que poderia executar um programa dele.
 * @returns {Promise<string>}
 */
export function runGit(cwd, args) {
  return new Promise((resolve, reject) => {
    execFile('git', ['--no-optional-locks', '-c', 'core.fsmonitor=false', ...args], { cwd, windowsHide: true, timeout: 8000, maxBuffer: 8 * 1024 * 1024, encoding: 'utf-8' },
      (err, stdout) => (err ? reject(err) : resolve(stdout)));
  });
}
