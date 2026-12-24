import path from 'node:path';
import { parseArgs } from 'node:util';
import { claimDailyCheckup, runChecks, summarizeCheckup } from '../checkup.js';
import { createMailWatcher, describeNew } from '../email/watch.js';
import { notify } from '../utils/notify.js';
import { listProviders } from '../voice/assistant-providers.js';
import { readVoiceConfig } from '../voice/config.js';
import { isAssistantEnabled } from '../voice/assistant.js';
import { cached, emailCard, jiraCard, projectsCard, systemsCard } from '../painel/cards.js';
import { PanelHub } from '../painel/hub.js';
import { openPanel, runningPanel } from '../painel/launch.js';
import { clearPanelLink, writePanelLink } from '../painel/link.js';
import { createPanelServer } from '../painel/server.js';
import { VoiceLink } from '../painel/voice.js';
import { openUrl } from '../voice/open-url.js';
import { getLastProjectPath } from '../config/preferences.js';
import { printBanner, info, success, warn, dim, blank } from '../ui.js';

const DEFAULT_PORT = 4747;
const ROUTINE_MS = 60 * 1000;

/** Os comandos rodam no último projeto usado, como na voz. */
function enterProject() {
  const project = getLastProjectPath();
  if (project) {
    try { process.chdir(project); } catch { /* pasta removida: fica onde está */ }
  }
  return process.cwd();
}

/**
 * Rotina do painel aberto: check-up uma vez por dia e aviso de e-mail
 * importante. Aparece na conversa; com --avisos, também no Windows.
 */
function startRoutine(hub, notifySystem) {
  const checkMail = createMailWatcher();
  const tell = async (title, text) => {
    hub.add('jarvis', `${title}: ${text}`);
    if (notifySystem) await notify(title, text);
  };
  const tick = async () => {
    try {
      const fresh = checkMail();
      if (fresh.length) {
        const { titulo, texto } = describeNew(fresh);
        await tell(titulo, texto);
      }
    } catch { /* o cartão de e-mail já mostra o motivo */ }
    if (claimDailyCheckup()) await tell('Check-up do dia', summarizeCheckup(await runChecks()));
  };
  let running = false;
  const run = () => {
    if (running) return;
    running = true;
    tick().catch(() => {}).finally(() => { running = false; });
  };
  run();
  return setInterval(run, ROUTINE_MS);
}

function panelInfo() {
  const cfg = readVoiceConfig();
  return { projeto: path.basename(process.cwd()), ia: isAssistantEnabled(cfg) ? listProviders(cfg)[0].label : 'desligada' };
}

async function show(url, open) {
  if (open && !(await openUrl(url))) warn('Não consegui abrir o navegador.');
  info(`Endereço: ${url}`);
  dim('  Funciona só neste computador. Não compartilhe este link.');
}

/**
 * jarvis painel [--porta N] [--sem-navegador] [--voz] [--avisos] [--abrir]
 * @param {string[]} args
 */
export async function runPainel(args) {
  printBanner();
  const { values } = parseArgs({
    args,
    options: { porta: { type: 'string' }, 'sem-navegador': { type: 'boolean' }, voz: { type: 'boolean' }, avisos: { type: 'boolean' }, abrir: { type: 'boolean' }, 'no-sync': { type: 'boolean' } },
  });
  const port = values.porta === undefined ? DEFAULT_PORT : Number(values.porta);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--porta precisa ser um número entre 0 e 65535.');
  const open = !values['sem-navegador'];

  if (values.abrir) {
    const flags = [...(values.voz ? ['--voz'] : []), ...(values.avisos ? ['--avisos'] : []), '--porta', String(port)];
    const { started, opened } = await openPanel({ flags });
    if (!opened) throw new Error('O painel está no ar, mas não consegui abrir a janela.');
    return success(started ? 'Painel aberto.' : 'O painel já estava no ar. Abri a janela.');
  }

  const running = await runningPanel();
  if (running) {
    info('O painel já está aberto.');
    return show(running.url, open);
  }

  process.env.JARVIS_PAINEL = '1'; // respostas aparecem aqui, sem abrir janelas
  enterProject();
  const hub = new PanelHub({ enterProject });
  const voice = new VoiceLink();
  let requestStop = () => {};
  const server = createPanelServer({
    onQuit: () => requestStop(),
    hub,
    voice,
    info: panelInfo,
    cards: { email: cached(emailCard, 60000), jira: cached(jiraCard, 60000), hoje: cached(runChecks, 5 * 60000), projetos: cached(projectsCard, 2 * 60000), sistemas: cached(systemsCard, 30000) },
  });
  let link;
  try {
    link = await server.listen(port);
  } catch (err) {
    await voice.close();
    if (err.code === 'EADDRINUSE') throw new Error(`A porta ${port} está em uso. Tente: jarvis painel --porta ${port + 1}`);
    throw err;
  }
  writePanelLink(link);
  const routine = startRoutine(hub, Boolean(values.avisos));
  if (values.voz) voice.command('ligar');

  success('Painel do Jarvis no ar.');
  await show(link.url, open);
  dim('  Ctrl+C encerra.');
  blank();

  await new Promise((resolve) => {
    let closing = false;
    const stop = () => {
      if (closing) process.exit(130);
      closing = true;
      resolve();
    };
    requestStop = stop;
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    process.on('SIGHUP', stop); // janela do terminal fechada
  });
  info('Encerrando o painel...');
  clearInterval(routine);
  clearPanelLink();
  await server.close();
  await voice.close();
  process.exit(0);
}
