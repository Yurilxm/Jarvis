import { spawnSync } from 'node:child_process';
import { startFcc, stopFcc, fccStatus } from '../ai/fcc.js';
import { openThunderbird, thunderbirdRunning } from '../email/extension-status.js';
import { closePanelWindow } from '../painel/link.js';

const CLOSE_WAIT_MS = 8000;

/** Pede para fechar, como clicar no X. Sem /F: forçar poderia perder um rascunho. */
export async function closeThunderbird({ running = thunderbirdRunning, waitMs = CLOSE_WAIT_MS } = {}) {
  if (process.platform === 'win32') spawnSync('taskkill', ['/IM', 'thunderbird.exe'], { windowsHide: true, stdio: 'ignore' });
  else spawnSync('pkill', ['-TERM', '-x', 'thunderbird'], { stdio: 'ignore' });
  const limit = Date.now() + waitMs;
  while (Date.now() < limit) {
    if (!running()) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

const DEFAULTS = { mailRunning: thunderbirdRunning, openMail: openThunderbird, closeMail: closeThunderbird, startAI: startFcc, stopAI: stopFcc, aiStatus: fccStatus, closePanel: closePanelWindow };

const ACTIONS = {
  'thunderbird-open': async (d) => {
    if (d.mailRunning()) return 'O Thunderbird já está aberto.';
    if (!d.openMail()) throw new Error('Não achei o Thunderbird neste computador.');
    return 'Abri o Thunderbird.';
  },
  'thunderbird-close': async (d) => {
    if (!d.mailRunning()) return 'O Thunderbird já estava fechado.';
    if (!(await d.closeMail())) throw new Error('O Thunderbird não fechou. Veja se ele está perguntando algo.');
    return 'Fechei o Thunderbird.';
  },
  'ai-start': async (d) => ((await d.startAI()) === 'iniciado' ? 'Liguei o servidor de IA.' : 'O servidor de IA já está ligado.'),
  'ai-stop': async (d) => {
    if (!(await d.aiStatus()).online) return 'O servidor de IA já estava desligado.';
    if (!(await d.stopAI())) throw new Error('Esse servidor de IA não foi iniciado por mim. Feche na janela em que ele foi aberto.');
    return 'Desliguei o servidor de IA.';
  },
  'painel-close': async (d) => {
    if (!(await d.closePanel())) throw new Error('Não consegui fechar a janela. Feche no X; eu continuo ouvindo.');
    return 'Fechei a janela. Continuo ouvindo.';
  },
};

/** Abre ou fecha um programa que o Jarvis usa. @returns {Promise<{ ok: boolean, speech: string }>} */
export async function systemAction(id, deps = {}) {
  try {
    return { ok: true, speech: await ACTIONS[id]({ ...DEFAULTS, ...deps }) };
  } catch (err) {
    return { ok: false, speech: err.message };
  }
}
