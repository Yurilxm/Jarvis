import { parseArgs } from 'node:util';
import { cached, emailCard, jiraCard } from '../painel/cards.js';
import { PanelHub } from '../painel/hub.js';
import { clearPanelLink, readPanelLink, writePanelLink } from '../painel/link.js';
import { createPanelServer } from '../painel/server.js';
import { VoiceLink } from '../painel/voice.js';
import { openUrl } from '../voice/open-url.js';
import { getLastProjectPath } from '../config/preferences.js';
import { printBanner, info, success, warn, dim, blank } from '../ui.js';

const DEFAULT_PORT = 4747;

/** Os comandos rodam no último projeto usado, como na voz. */
function enterProject() {
  const project = getLastProjectPath();
  if (project) {
    try { process.chdir(project); } catch { /* pasta removida: fica onde está */ }
  }
  return process.cwd();
}

/** O PID pode ter sido reaproveitado por outro programa: confere se o painel responde. */
async function isAlive(link) {
  try {
    const res = await fetch(link.url, { redirect: 'manual', signal: AbortSignal.timeout(2000) });
    return res.status === 302;
  } catch {
    return false;
  }
}

async function show(url, open) {
  if (open && !(await openUrl(url))) warn('Não consegui abrir o navegador.');
  info(`Endereço: ${url}`);
  dim('  Funciona só neste computador. Não compartilhe este link.');
}

/**
 * jarvis painel [--porta N] [--sem-navegador] [--voz]
 * @param {string[]} args
 */
export async function runPainel(args) {
  printBanner();
  const { values } = parseArgs({
    args,
    options: { porta: { type: 'string' }, 'sem-navegador': { type: 'boolean' }, voz: { type: 'boolean' }, 'no-sync': { type: 'boolean' } },
  });
  const port = values.porta === undefined ? DEFAULT_PORT : Number(values.porta);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--porta precisa ser um número entre 0 e 65535.');
  const open = !values['sem-navegador'];

  const running = readPanelLink();
  if (running && await isAlive(running)) {
    info('O painel já está aberto.');
    return show(running.url, open);
  }

  process.env.JARVIS_PAINEL = '1'; // respostas aparecem aqui, sem abrir janelas
  enterProject();
  const hub = new PanelHub({ enterProject });
  const voice = new VoiceLink();
  const server = createPanelServer({ hub, voice, cards: { email: cached(emailCard, 60000), jira: cached(jiraCard, 60000) } });
  let link;
  try {
    link = await server.listen(port);
  } catch (err) {
    await voice.close();
    if (err.code === 'EADDRINUSE') throw new Error(`A porta ${port} está em uso. Tente: jarvis painel --porta ${port + 1}`);
    throw err;
  }
  writePanelLink(link);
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
    process.on('SIGINT', stop);
    process.on('SIGTERM', stop);
    process.on('SIGHUP', stop); // janela do terminal fechada
  });
  info('Encerrando o painel...');
  clearPanelLink();
  await server.close();
  await voice.close();
  process.exit(0);
}
