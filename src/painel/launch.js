import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { openUrl } from '../voice/open-url.js';
import { CLI_PATH } from '../voice/terminal-output.js';
import { readPanelLink } from './link.js';

const START_WAIT_MS = 20000;

/** O PID pode ter sido reaproveitado por outro programa: confere se o painel responde. */
export async function runningPanel() {
  const link = readPanelLink();
  if (!link) return null;
  try {
    const res = await fetch(link.url, { redirect: 'manual', signal: AbortSignal.timeout(2000) });
    return res.status === 302 ? link : null;
  } catch {
    return null;
  }
}

const BROWSERS = [
  ['ProgramFiles(x86)', 'Microsoft/Edge/Application/msedge.exe'], ['ProgramFiles', 'Microsoft/Edge/Application/msedge.exe'],
  ['ProgramFiles', 'Google/Chrome/Application/chrome.exe'], ['LOCALAPPDATA', 'Google/Chrome/Application/chrome.exe'],
];

/** Abre como aplicativo, sem abas nem barra de endereço; sem Edge ou Chrome, no navegador padrão. */
export function openAppWindow(url, { env = process.env, exists = fs.existsSync, run = spawn, fallback = openUrl } = {}) {
  const browser = BROWSERS.filter(([base]) => env[base]).map(([base, file]) => path.join(env[base], file)).find((f) => exists(f));
  if (!browser) return fallback(url);
  return new Promise((resolve) => {
    const child = run(browser, [`--app=${url}`, '--window-size=1440,900'], { detached: true, stdio: 'ignore' });
    child.once('error', () => resolve(fallback(url)));
    child.once('spawn', () => { child.unref(); resolve(true); });
  });
}

/**
 * Garante um painel no ar, sem prender o terminal, e abre a janela dele.
 * Usado pelo atalho do Windows e por "Jarvis, abre o painel".
 * @returns {Promise<{ link: object, started: boolean, opened: boolean }>}
 */
export async function openPanel({ flags = [], run = spawn, find = runningPanel, openWindow = openAppWindow, waitMs = START_WAIT_MS } = {}) {
  let link = await find();
  const started = !link;
  if (!link) {
    fs.mkdirSync(dataPath(), { recursive: true });
    const log = fs.openSync(dataPath('painel.log'), 'w');
    const { JARVIS_VOZ, NO_COLOR, FORCE_COLOR, ...env } = process.env; // marcas de comando por voz não valem para o painel
    const child = run(process.execPath, [CLI_PATH, 'painel', '--sem-navegador', ...flags], { detached: true, windowsHide: true, stdio: ['ignore', log, log], env });
    fs.closeSync(log);
    let ended = false;
    child.once('error', () => { ended = true; });
    child.once('exit', () => { ended = true; });
    const limit = Date.now() + waitMs;
    while (!link && !ended && Date.now() < limit) {
      await new Promise((r) => setTimeout(r, 250));
      link = await find();
    }
    child.unref();
    if (!link) throw new Error(`O painel não abriu. Veja o motivo em ${dataPath('painel.log')}`);
  }
  return { link, started, opened: await openWindow(link.url) };
}
