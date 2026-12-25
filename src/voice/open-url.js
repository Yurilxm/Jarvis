import { spawn } from 'node:child_process';
import { handsOff } from '../utils/hands-off.js';

/**
 * Abre um endereço no navegador padrão. Só https ou o painel local, e sem
 * passar por um shell.
 * @param {string} url
 * @returns {Promise<boolean>}
 */
export function openUrl(url) {
  const { protocol, hostname } = new URL(url);
  if (protocol !== 'https:' && !(protocol === 'http:' && hostname === '127.0.0.1')) return Promise.resolve(false);
  if (handsOff()) return Promise.resolve(false);
  const [cmd, args] = process.platform === 'win32'
    ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
    child.once('error', () => resolve(false));
    child.once('spawn', () => { child.unref(); resolve(true); });
  });
}
