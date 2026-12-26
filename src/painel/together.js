import { spawn } from 'node:child_process';
import { startFcc, usesFcc } from '../ai/fcc.js';
import { openThunderbird, thunderbirdRunning } from '../email/extension-status.js';
import { CLI_PATH } from '../voice/terminal-output.js';
import { openPanel, runningPanel } from './launch.js';
import { panelWindows } from './link.js';

/**
 * "Jarvis, abre tudo": painel, Thunderbird e servidor de IA. Só abre o que está
 * fechado, sem perguntar. Chamar "Jarvis" não abre janela nenhuma, para não
 * cobrir o que a pessoa faz; `"autoOpen": true` no voice.json volta a abrir. Fechar é por voz ("fecha o Thunderbird") ou pela própria janela.
 */
export async function openTogether({ mail = thunderbirdRunning, openMail = openThunderbird, useAI = usesFcc, startAI = startFcc, panel = runningPanel, windows = panelWindows, open = openPanel, front = false } = {}) {
  const opened = [];
  const attempt = async (name, fn) => { try { if (await fn()) opened.push(name); } catch { /* um que falha não impede os outros; o painel mostra o estado */ } };
  await attempt('thunderbird', () => !mail() && openMail());
  await Promise.all([
    attempt('ia', async () => useAI() && (await startAI()) === 'iniciado'),
    attempt('painel', async () => {
      if (await panel() && (await windows()) !== 0) { if (front) await open({ outdated: () => false, front }); return false; }
      // Nunca reabre um painel antigo aqui: isso derrubaria a escuta no meio da conversa
      return (await open({ outdated: () => false, front })).opened;
    }),
  ]);
  return opened;
}

const NAMES = { painel: 'o painel', thunderbird: 'o Thunderbird', ia: 'o servidor de IA' };
const both = (l) => l.map((k) => NAMES[k]).join(', ').replace(/, ([^,]+)$/, ' e $1');
/** Diz o que abriu e o que já estava: Thunderbird e IA ficam em segundo plano, sem janela à vista. */
export function togetherSaid(opened, { useAI = usesFcc } = {}) {
  const hidden = ['thunderbird', ...(useAI() ? ['ia'] : [])];
  const now = ['painel', ...hidden].filter((k) => opened.includes(k));
  const before = hidden.filter((k) => !opened.includes(k));
  const first = now.length ? `Abri ${both(now)}.` : 'O painel já estava aberto. Trouxe para a sua tela.';
  const text = both(before);
  return `${first}${before.length ? ` ${text[0].toUpperCase()}${text.slice(1)} já ${before.length > 1 ? 'estavam ligados' : 'estava ligado'}, em segundo plano.` : ''}`;
}

const PAUSE_MS = 20000; // a janela leva um tempo para se ligar ao painel
let last = 0;

/** Em outro processo, para o microfone não esperar. */
export function openTogetherInBackground({ cfg = {}, run = spawn, now = Date.now() } = {}) {
  if (cfg.autoOpen !== true || now - last < PAUSE_MS) return false;
  last = now;
  const { JARVIS_VOZ, JARVIS_PAINEL, ...env } = process.env;
  const child = run(process.execPath, [CLI_PATH, 'painel', '--junto'], { detached: true, windowsHide: true, stdio: 'ignore', env });
  child.once('error', () => {});
  child.unref();
  return true;
}
