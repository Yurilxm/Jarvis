import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { powershell } from '../pc/apps.js';
import { PANEL_TITLE } from '../pc/window-list.js';
import { handsOff } from '../utils/hands-off.js';
import { isVoiceRun } from '../utils/run-mode.js';
import { dataPath } from '../config/paths.js';
import { openUrl } from '../voice/open-url.js';
import { CLI_PATH } from '../voice/terminal-output.js';
import { readVoiceActivity } from '../voice/state.js';
import { closePanelWindow, panelWindows, readPanelLink } from './link.js';
import { codeStamp } from './version.js';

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

/** Aberto antes de uma atualização do Jarvis: a tela é nova, mas as respostas são antigas. */
export const isOutdated = (link, stamp = codeStamp()) => link.versao !== stamp;

/** Pede algo ao painel como a janela dele pediria. */
async function callAsWindow(link, route, body) {
  const origin = new URL(link.url).origin;
  const cookie = (await fetch(link.url, { redirect: 'manual', signal: AbortSignal.timeout(2000) })).headers.get('set-cookie').split(';')[0];
  return fetch(`${origin}${route}`, { method: 'POST', body: JSON.stringify(body), headers: { cookie, origin, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(2000) });
}

/** Encerra o painel de vez, sem ficar em segundo plano. @returns {Promise<boolean>} */
export async function closePanel(link, { waitMs = 12000 } = {}) {
  try {
    await callAsWindow(link, '/api/encerrar', { tudo: true });
  } catch {
    return false;
  }
  const limit = Date.now() + waitMs;
  while (Date.now() < limit) {
    try { process.kill(link.pid, 0); } catch { return true; }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

const BROWSERS = [
  ['ProgramFiles(x86)', 'Microsoft/Edge/Application/msedge.exe'], ['ProgramFiles', 'Microsoft/Edge/Application/msedge.exe'],
  ['ProgramFiles', 'Google/Chrome/Application/chrome.exe'], ['LOCALAPPDATA', 'Google/Chrome/Application/chrome.exe'],
];

/**
 * O navegador já aberto ignora o pedido de abrir maximizado e repete o último tamanho: ajusta depois.
 * Também traz a janela para a frente; por cima de jogo em tela cheia, só se a pessoa pediu (`front`).
 */
export async function fillScreen({ front = false, tries = 40, run = powershell, windows = process.platform === 'win32' } = {}) {
  if (!windows) return false;
  return /ok/.test(await run(`Add-Type -Namespace Jarvis -Name Janela -MemberDefinition '[DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern System.IntPtr FindWindow(string c, string t); [DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int c); [DllImport("user32.dll")] public static extern bool SetForegroundWindow(System.IntPtr h); [DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern void keybd_event(byte b, byte s, uint f, System.UIntPtr e); [DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int s);';
$z=[UIntPtr]::Zero; $J=[Jarvis.Janela];
for ($i=0; $i -lt [int]$env:JARVIS_TENTATIVAS; $i++) { $h=$J::FindWindow([NullString]::Value,$env:JARVIS_TITULO); if ($h -ne [IntPtr]::Zero) {
  $s=0; $cheia=$J::SHQueryUserNotificationState([ref]$s) -eq 0 -and $s -ge 2 -and $s -le 4;
  if ($cheia -and $env:JARVIS_FRENTE -ne '1') { 'ok'; exit }
  [void]$J::ShowWindow($h,3);
  # O Windows só deixa trocar a janela da frente logo depois de uma tecla; a 0xE8 não faz nada
  for ($k=0; $k -lt 5 -and $J::GetForegroundWindow() -ne $h; $k++) { $J::keybd_event(0x12,0,0,$z); $J::keybd_event(0xE8,0,0,$z); $J::keybd_event(0xE8,0,2,$z); [void]$J::SetForegroundWindow($h); $J::keybd_event(0x12,0,2,$z); Start-Sleep -Milliseconds 200 }
  'ok'; exit }; Start-Sleep -Milliseconds 200 }`, { JARVIS_TITULO: PANEL_TITLE, JARVIS_FRENTE: front ? '1' : '0', JARVIS_TENTATIVAS: String(tries) }, 15000).catch(() => ''));
}

/** Abre como aplicativo, na tela inteira, sem abas nem barra de endereço; sem Edge ou Chrome, no navegador padrão. */
export function openAppWindow(url, { env = process.env, exists = fs.existsSync, run = spawn, fallback = openUrl, front = false, fill = fillScreen } = {}) {
  const browser = BROWSERS.filter(([base]) => env[base]).map(([base, file]) => path.join(env[base], file)).find((f) => exists(f));
  if (!browser) return fallback(url);
  if (run === spawn && handsOff()) return Promise.resolve(false);
  return new Promise((resolve) => {
    const child = run(browser, [`--app=${url}`, '--start-maximized'], { detached: true, stdio: 'ignore' });
    child.once('error', () => resolve(fallback(url)));
    child.once('spawn', () => { child.unref(); fill({ front }).catch(() => {}).then(() => resolve(true)); });
  });
}

/**
 * Troca o painel aberto pelo código atual. As janelas do computador que estavam
 * abertas voltam; o celular se liga de novo sozinho.
 */
export async function updatePanel({ find = runningPanel, outdated = isOutdated, count = panelWindows, closeWindows = closePanelWindow, open = openPanel, openWindow = openAppWindow } = {}) {
  const link = await find();
  if (!link || !outdated(link)) return false;
  const had = await count();
  if (had) await closeWindows();
  await open({ keepOld: false, flags: ['--porta', String(link.port), ...(link.avisos ? ['--avisos'] : [])], openWindow: had ? openWindow : async () => true });
  return true;
}

/**
 * Garante um painel no ar, sem prender o terminal, e abre a janela dele.
 * Usado pelo atalho do Windows e por "Jarvis, abre o painel".
 * `keepOld`: pedido feito pela voz ou pelo próprio painel. Trocar de versão ali fecharia
 * quem está atendendo, e o resto da rotina se perdia: a troca fica para o botão Atualizar.
 * @returns {Promise<{ link: object, started: boolean, updated: boolean, opened: boolean }>}
 */
export async function openPanel({ flags = [], keepOld = isVoiceRun(), run = spawn, find = runningPanel, openWindow = openAppWindow, front = false, count = panelWindows, raise = fillScreen, outdated = isOutdated, close = closePanel, listening: isListening = () => Boolean(readVoiceActivity()), listen = (l) => callAsWindow(l, '/api/voz', { acao: 'ligar' }), waitMs = START_WAIT_MS } = {}) {
  let link = await find();
  let updated = false;
  if (link && !keepOld && outdated(link)) {
    const listening = Boolean(readVoiceActivity());
    if (!(await close(link))) throw new Error('O painel aberto é de uma versão antiga e não fechou. Clique em Encerrar nele e tente de novo.');
    // A escuta ligada por ele fechou junto: religa no novo
    if (listening && !readVoiceActivity() && !flags.includes('--voz')) flags = [...flags, '--voz'];
    updated = true;
    link = null;
  }
  const started = !link;
  // Estava em segundo plano, com a escuta desligada
  if (link && flags.includes('--voz') && !isListening()) await Promise.resolve(listen(link)).catch(() => {});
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
  // Já há uma janela: traz essa para a frente, sem abrir outra igual
  if (!started && (await count()) > 0 && await raise({ front, tries: 5 })) return { link, started, updated, opened: true, raised: true };
  return { link, started, updated, opened: await openWindow(link.url, { front }) };
}
