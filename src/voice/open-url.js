import { spawn } from 'node:child_process';

/**
 * Abre um endereço no navegador padrão. Só https, e sem passar por um shell.
 * @param {string} url
 * @returns {Promise<boolean>}
 */
export function openUrl(url) {
  if (new URL(url).protocol !== 'https:') return Promise.resolve(false);
  const [cmd, args] = process.platform === 'win32'
    ? ['rundll32.exe', ['url.dll,FileProtocolHandler', url]]
    : [process.platform === 'darwin' ? 'open' : 'xdg-open', [url]];
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true, windowsHide: true });
    child.once('error', () => resolve(false));
    child.once('spawn', () => { child.unref(); resolve(true); });
  });
}
