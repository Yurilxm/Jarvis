import { spawn, spawnSync } from 'node:child_process';
import { startFcc, stopFcc, fccStatus } from '../ai/fcc.js';
import { buildExtension, registerHost } from '../email/extension-setup.js';
import { noteClosed } from '../email/keep-open.js';
import { diagnose, openThunderbird, thunderbirdRunning } from '../email/extension-status.js';
import { connectPhone } from '../phone/connect.js';
import { handsOff } from '../utils/hands-off.js';
import { closePanelWindow } from '../painel/link.js';

const CLOSE_WAIT_MS = 8000;

/** Pede para fechar, como clicar no X. Sem /F: forçar poderia perder um rascunho. */
export async function closeThunderbird({ running = thunderbirdRunning, waitMs = CLOSE_WAIT_MS } = {}) {
  if (handsOff()) return false;
  if (process.platform === 'win32') spawnSync('taskkill', ['/IM', 'thunderbird.exe'], { windowsHide: true, stdio: 'ignore' });
  else spawnSync('pkill', ['-TERM', '-x', 'thunderbird'], { windowsHide: true, stdio: 'ignore' });
  const limit = Date.now() + waitMs;
  while (Date.now() < limit) {
    if (!running()) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

/** Tudo o que dá para fazer sem a pessoa. O clique em "Adicionar" o Thunderbird só aceita dela. */
function prepareExtension() {
  if (handsOff()) return;
  const { xpi, manifest } = buildExtension();
  registerHost(manifest);
  if (process.platform === 'win32') spawn('explorer.exe', [`/select,"${xpi}"`], { detached: true, stdio: 'ignore', windowsVerbatimArguments: true }).unref();
}

const DEFAULTS = { connect: () => connectPhone(), diagnose, prepareExtension, mailRunning: thunderbirdRunning, openMail: openThunderbird, closeMail: closeThunderbird, startAI: startFcc, stopAI: stopFcc, aiStatus: fccStatus, closePanel: closePanelWindow };

const ACTIONS = {
  'thunderbird-open': async (d) => {
    if (!d.openMail({ visible: true })) throw new Error('Não achei o Thunderbird neste computador.');
    return 'Abri o Thunderbird.';
  },
  'extension-install': async (d) => {
    d.prepareExtension();
    d.openMail({ visible: true });
    return 'Preparei tudo e abri o Thunderbird e a pasta com o arquivo. Agora arraste o único arquivo dessa pasta que se chama jarvis-quarentena para dentro da janela de Extensões e temas do Thunderbird e clique em Adicionar.';
  },
  'celular-parear': async (d) => {
    const { estado, codigo } = await d.connect();
    if (estado === 'conectado') return 'Pronto, o celular está conectado.';
    if (estado === 'permitir') return 'O celular está esperando você tocar em Permitir na tela dele. Depois me peça de novo.';
    if (estado === 'painel') return 'O painel precisa estar aberto. Diga: abre o painel, e depois: conecta meu celular.';
    return `O código é ${codigo.split('').join(' ')}. Digite no aplicativo do celular. Vale por dois minutos.`;
  },
  'extension-status': async (d) => {
    const steps = d.diagnose();
    const missing = steps.filter((s) => !s.ok).map((s) => s.nome);
    if (!missing.length) return 'Está tudo certo: a extensão está instalada, ativa e respondendo. Já posso guardar, excluir e devolver e-mails.';
    if (missing.includes('Extensão no Thunderbird')) return `Ainda não: a extensão aparece como ${steps.find((s) => s.nome === 'Extensão no Thunderbird').detalhe}. Diga: instala a extensão.`;
    if (missing.includes('Ponte com o Jarvis')) return 'A extensão está instalada, mas a ligação com o Jarvis não respondeu. Diga: instala a extensão, e eu refaço essa parte.';
    return 'A extensão está instalada e ativa. O Thunderbird está fechado ou ainda não respondeu, mas eu o abro sozinho quando precisar.';
  },
  'extension-files': async () => 'O arquivo certo é o jarvis-quarentena que termina em x p i. O outro, de nome parecido, é a ligação entre mim e o Thunderbird: se for apagado, eu paro de mover e-mails. Já o deixei em uma pasta separada, para não confundir. Não apaguei nada.',
  'thunderbird-close': async (d) => {
    if (!d.mailRunning()) return 'O Thunderbird já estava fechado.';
    if (!(await d.closeMail())) throw new Error('O Thunderbird não fechou. Veja se ele está perguntando algo.');
    noteClosed(); // senão o painel o abriria de novo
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
