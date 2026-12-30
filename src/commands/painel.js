import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { createDpiWatch, createMouseWatcher, lowLimit } from '../pc/mouse-battery.js';
import { claimDailyCheckup, runChecks, summarizeCheckup } from '../checkup.js';
import { refreshExtension } from '../email/extension-setup.js';
import { createMailWatcher, describeNew } from '../email/watch.js';
import { notify } from '../utils/notify.js';
import { listProviders } from '../voice/assistant-providers.js';
import { readVoiceConfig, updateVoiceConfig } from '../voice/config.js';
import { neuralInstalled, neuralVoice, stopNeural, voiceOf, VOICES } from '../voice/neural.js';
import { prepareForSpeech } from '../voice/sound.js';
import { isAssistantEnabled } from '../voice/assistant.js';
import { startFcc, usesFcc } from '../ai/fcc.js';
import { isPhoneboxEnabled, pushMailAlert, pushSummary } from '../phonebox.js';
import { PROJECT_ACTIONS, resolveAction } from '../workspace/actions.js';
import { fullReadme, projectDetails } from '../workspace/details.js';
import { listCommands, resolveCommand } from '../painel/commands.js';
import { codeStamp } from '../painel/version.js';
import { addText } from '../workspace/personal-context.js';
import { listWorkspace } from '../workspace/projects.js';
import { createMessagesCard } from '../painel/messages.js';
import { cached, createMailPulse, emailCard, jiraCard, openEmail, projectsCard, systemsCard, todayCard } from '../painel/cards.js';
import { PanelHub } from '../painel/hub.js';
import { openTogether, togetherSaid } from '../painel/together.js';
import { createMailKeeper } from '../email/keep-open.js';
import { ensureContact } from '../email/extension-status.js';
import { closePanel, isOutdated, openPanel, runningPanel, updatePanel } from '../painel/launch.js';
import { clearPanelLink, writePanelLink } from '../painel/link.js';
import { createPanelServer } from '../painel/server.js';
import { hear, stopHearing } from '../painel/hear.js';
import { createScreenFeed } from '../pc/screen-feed.js';
import { createTvScreen } from '../tv/screen.js';
import { createPointer } from '../pc/pointer.js';
import { createKeepAwake } from '../pc/awake.js';
import { createMonitorWake } from '../pc/monitor.js';
import { runSystem } from '../pc/system.js';
import { wakeInfo } from '../pc/network.js';
import { APK, apkVersion } from './celular.js';
import { spawn } from 'node:child_process';
import { CLI_PATH } from '../voice/terminal-output.js';
import { dueEvents } from '../pc/calendar-watch.js';
import { dueToken } from '../notion/client.js';
import { sendDue } from '../pc/scheduled-messages.js';
import { dueReminders } from '../pc/reminders.js';
import { speakTextControllable } from '../voice/sound.js';
import { dropIdleTv, lendTv, linkCable, returnTv } from '../phone/adb.js';
import { routineCards } from '../voice/routines.js';
import { VoiceLink } from '../painel/voice.js';
import { openUrl } from '../voice/open-url.js';
import { getLastProjectPath } from '../config/preferences.js';
import { printBanner, info, success, warn, dim, blank } from '../ui.js';

const DEFAULT_PORT = 4747;
const ROUTINE_MS = 60 * 1000;
const CABLE_MS = 15 * 1000;
const NOTION_MS = 2000;
const REMINDER_MS = 3 * 1000;
const AGENDA_MS = 60 * 1000;
const KEEP_MAIL_MS = 5 * 60 * 1000;
const MAIL_MS = 2 * 1000;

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
function startRoutine(hub, notifySystem, cards) {
  const checkMail = createMailWatcher();
  const checkMouse = createMouseWatcher({ limit: () => lowLimit(readVoiceConfig()) });
  const tell = async (title, text, toPhone = false) => {
    hub.add('jarvis', `${title}: ${text}`);
    if (toPhone) hub.notice(title, text);
    if (notifySystem) await notify(title, text);
  };
  const tick = async () => {
    try {
      const fresh = checkMail();
      if (fresh.length) {
        const { titulo, texto } = describeNew(fresh);
        await tell(titulo, texto, true);
        if (isPhoneboxEnabled()) await pushMailAlert(fresh.length).catch(() => {});
      }
    } catch { /* o cartão de e-mail já mostra o motivo */ }
    const mouse = await checkMouse().catch(() => null); // sem leitura, o cartão "Hoje" diz o motivo
    if (mouse) await tell('Bateria do mouse', mouse, true);
    if (isPhoneboxEnabled()) {
      const [email, jira, hoje] = await Promise.all([cards.email, cards.jira, cards.hoje].map((c) => c(false).catch(() => null)));
      await pushSummary({ email, jira, hoje }).catch(() => {}); // celular fora do ar não atrapalha o painel
    }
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
  return { computador: wakeInfo(), comandos: listCommands(), projeto: path.basename(process.cwd()), acoes: Object.entries(PROJECT_ACTIONS).map(([id, a]) => ({ id, titulo: a.titulo, detalhe: a.detalhe })) };
}

function voiceProviders() {
  const cfg = readVoiceConfig();
  return isAssistantEnabled(cfg) ? listProviders(cfg) : null;
}

async function show(url, open) {
  if (open && !(await openUrl(url))) warn('Não consegui abrir o navegador.');
  // Sem terminal, a saída vira arquivo de log: a chave do endereço não pode ficar lá
  if (!process.stdout.isTTY) return info('Para abrir a janela: jarvis painel --abrir');
  info(`Endereço: ${url}`);
  dim('  Funciona só neste computador. Não compartilhe este link.');
  return undefined;
}

/**
 * jarvis painel [--porta N] [--sem-navegador] [--voz | --sem-voz] [--avisos] [--abrir [--frente]] [--junto] [--atualizar] [--encerrar]
 * @param {string[]} args
 */
export async function runPainel(args) {
  printBanner();
  const { values } = parseArgs({
    args,
    options: { porta: { type: 'string' }, 'sem-navegador': { type: 'boolean' }, voz: { type: 'boolean' }, 'sem-voz': { type: 'boolean' }, avisos: { type: 'boolean' }, abrir: { type: 'boolean' }, frente: { type: 'boolean' }, junto: { type: 'boolean' }, encerrar: { type: 'boolean' }, atualizar: { type: 'boolean' }, 'no-sync': { type: 'boolean' } },
  });
  const port = values.porta === undefined ? DEFAULT_PORT : Number(values.porta);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('--porta precisa ser um número entre 0 e 65535.');
  const open = !values['sem-navegador'];

  if (values.encerrar) {
    const link = await runningPanel();
    if (!link) return info('O painel já estava fechado.');
    if (!(await closePanel(link))) throw new Error('O painel não fechou.');
    return success('Painel encerrado de vez. O celular só volta a funcionar com: jarvis painel --abrir');
  }

  if (values.atualizar) return (await updatePanel()) ? success('Painel atualizado.') : info('O painel já é o atual, ou está fechado.');

  if (values.junto) {
    return info(`Resumo: ${togetherSaid(await openTogether({ front: Boolean(values.frente) }))}`);
  }

  if (values.abrir) {
    const flags = [...(values.voz ? ['--voz'] : []), ...(values['sem-voz'] ? ['--sem-voz'] : []), ...(values.avisos ? ['--avisos'] : []), '--porta', String(port)];
    const { started, updated, opened, raised } = await openPanel({ flags, front: Boolean(values.frente) });
    if (!opened) throw new Error('O painel está no ar, mas não consegui abrir a janela.');
    return success(updated ? 'O painel era de uma versão antiga. Reabri com a atual.' : started ? 'Painel aberto.' : raised ? 'O painel já estava aberto. Trouxe para a frente.' : 'O painel já estava no ar. Abri a janela.');
  }

  const running = await runningPanel();
  if (running && isOutdated(running)) {
    info('O painel aberto é de uma versão antiga. Reabrindo...');
    if (!(await closePanel(running))) throw new Error('Ele não fechou. Clique em Encerrar nele e tente de novo.');
  } else if (running) {
    info('O painel já está aberto.');
    return show(running.url, open);
  }

  process.env.JARVIS_PAINEL = '1'; // respostas aparecem aqui, sem abrir janelas
  enterProject();
  // Aviso falado para na hora quando a pessoa começa a falar ou a escrever
  let notice = null;
  const hush = () => { notice?.cancel(); notice = null; };
  const hub = new PanelHub({ enterProject, show: async (what) => server.show(what), focus: async () => server.focus(), toPhone: (order) => server.toPhone(order), aloud: (t) => { hush(); notice = speakTextControllable(t); } });
  const awake = createKeepAwake();
  let monitor = null; // só depois de o painel estar no ar
  const stamp = codeStamp();
  const pointer = process.platform === 'win32' ? createPointer() : null;
  // Desligou o microfone no botão: continua desligado até ligar de novo ou entrar no Windows
  const voice = new VoiceLink({ remember: (on) => updateVoiceConfig({ escuta: on }) });
  const inbox = createMessagesCard({ toPhone: (order) => server.toPhone(order) });
  let todaySeen = 0; // o painel à mostra pede este cartão a cada 2 minutos
  const cards = { conjuntos: cached(async () => ({ conjuntos: routineCards() }), 1000), mensagens: inbox, email: cached(emailCard, 60000), jira: cached(jiraCard, 60000), hoje: todayCard(cached(runChecks, 5 * 60000), { looked: () => { todaySeen = Date.now(); } }), projetos: cached(projectsCard, 2 * 60000), sistemas: cached(() => systemsCard({ providers: voiceProviders }), 5000) };
  let requestStop = () => {};
  const server = createPanelServer({
    onQuit: () => requestStop(),
    readEmail: (uid) => openEmail(uid),
    projectAction: (nome, acao) => resolveAction(nome, acao, listWorkspace()),
    startAI: () => startFcc(),
    hub,
    voice,
    routines: () => routineCards().map((c) => c.frase),
    info: () => ({ ...panelInfo(), versao: stamp, aplicativo: apkVersion() }),
    update: () => {
      if (codeStamp() === stamp) return false;
      const { JARVIS_VOZ, JARVIS_PAINEL, ...env } = process.env;
      const child = spawn(process.execPath, [CLI_PATH, 'painel', '--atualizar'], { detached: true, windowsHide: true, stdio: 'ignore', env });
      child.once('error', () => {});
      child.unref();
      return true;
    },
    remoteHost: () => readVoiceConfig().celularHost ?? null,
    hear,
    onPhones: (count) => { awake.phones(count); monitor?.phones(count); },
    saveText: addText,
    voices: {
      list: () => ({ instalada: neuralInstalled(), atual: voiceOf(readVoiceConfig()), emUso: readVoiceConfig().ttsEngine === 'natural', vozes: Object.entries(VOICES).map(([id, nome]) => ({ id, nome })) }),
      choose: (id) => updateVoiceConfig({ ttsEngine: 'natural', vozNatural: id }),
      sound: async (text, voice) => (neuralInstalled() ? neuralVoice({ idleMs: 10 * 60000 }).sound(prepareForSpeech(text, 1200), voice ?? voiceOf(readVoiceConfig())) : null),
    },
    screen: process.platform === 'win32' ? createScreenFeed() : null,
    appFile: () => { try { return fs.readFileSync(APK); } catch { return null; } },
    tap: pointer,
    tv: createTvScreen(),
    tvTurn: { lend: () => lendTv(), back: returnTv },
    cards: { ...cards, sistemas: async (force) => ({ ...(await cards.sistemas(force)), desatualizado: codeStamp() !== stamp }) },
    projectDetails: async (nome) => {
      const project = listWorkspace().find((p) => p.name === nome);
      return project ? projectDetails(project) : null;
    },
    readme: (nome) => {
      const project = listWorkspace().find((p) => p.name === nome);
      return project ? fullReadme(project.path) : null;
    },
    command: resolveCommand,
  });
  let link;
  try {
    link = await server.listen(port);
  } catch (err) {
    await voice.close();
    if (err.code === 'EADDRINUSE') throw new Error(`A porta ${port} está em uso. Tente: jarvis painel --porta ${port + 1}`);
    throw err;
  }
  monitor = createMonitorWake({ light: () => runSystem({ acao: 'acender-tela' }) });
  writePanelLink({ ...link, avisos: Boolean(values.avisos) });
  try { refreshExtension(); } catch { /* o --status mostra o que falta */ }
  if (readVoiceConfig().fccAutoStart && usesFcc()) {
    startFcc().then((r) => r === 'iniciado' && success('fcc-server iniciado.'), (err) => warn(err.message));
  }
  const pulse = createMailPulse();
  const mailTimer = setInterval(() => { if (pulse()) hub.emit('emails', {}); }, MAIL_MS);
  // O Thunderbird abre junto e em segundo plano: sem ele, os e-mails param no tempo
  const keepMail = createMailKeeper();
  const mail = () => {
    try {
      if (keepMail()) ensureContact().then(() => cards.hoje(true)).then(() => hub.emit('emails', { hoje: true }), () => {});
    } catch { /* o cartão de e-mail já mostra o motivo */ }
  };
  mail();
  const keepTimer = setInterval(mail, KEEP_MAIL_MS);
  const dpi = createDpiWatch({ watched: () => Date.now() - todaySeen < 150000, changed: () => hub.emit('cartao', { dados: 'hoje' }) });
  const routine = startRoutine(hub, Boolean(values.avisos), cards);
  // Tirou e pôs o cabo: a ligação volta sozinha
  const cable = () => { if (readVoiceConfig().celularCabo) linkCable(link.port).catch(() => {}); };
  cable();
  const cableTimer = setInterval(cable, CABLE_MS);
  // Ninguém mexe na TV há um minuto: solta, para o celular entrar direto
  const tvTimer = setInterval(() => dropIdleTv().catch(() => {}), 30 * 1000);
  voice.on('status', ({ voz }) => { if (voz === 'escutando' || voz === 'transcrevendo') hush(); });
  hub.on('cartao', ({ dados }) => { if (dados === 'mensagens') inbox.soon(); });
  hub.on('mensagem', (m) => { if (m.de === 'voce') hush(); });
  const tellNow = (titulo, texto, inteiro = texto) => {
    hub.add('jarvis', inteiro, { aviso: true });
    hub.notice(titulo, texto);
    notify('Jarvis', inteiro).catch(() => {});
    notice = speakTextControllable(inteiro);
  };
  const reminders = setInterval(() => {
    for (const text of dueReminders()) tellNow(text.startsWith('Lembrete: ') ? 'Lembrete' : 'Jarvis', text.replace(/^Lembrete: /, ''), text);
  }, REMINDER_MS);
  // Compromissos da agenda. Sem internet, tenta de novo no próximo minuto
  const agenda = setInterval(() => dueEvents().then((list) => list.forEach((e) => tellNow(e.titulo, e.texto, `${e.titulo}: ${e.texto}`)), () => {}), AGENDA_MS);
  let checking = false;
  const notion = setInterval(() => {
    if (checking) return;
    checking = true;
    dueToken().then((text) => { if (text) tellNow('Notion', text); }, () => {}).finally(() => { checking = false; });
  }, NOTION_MS);
  let sending = false; // uma por vez: as duas mexeriam na mesma janela
  const messages = setInterval(() => {
    if (sending) return;
    sending = true;
    sendDue().then((list) => list.forEach((t) => tellNow('Mensagem agendada', t, t)), () => {}).finally(() => { sending = false; });
  }, 5 * REMINDER_MS);
  if (values.voz || (!values['sem-voz'] && readVoiceConfig().escuta !== false)) voice.command('ligar');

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
  clearInterval(keepTimer);
  clearInterval(cableTimer);
  clearInterval(tvTimer);
  clearInterval(reminders);
  clearInterval(agenda);
  clearInterval(messages);
  clearInterval(notion);
  clearInterval(mailTimer);
  awake.stop();
  monitor?.stop();
  pointer?.stop();
  dpi.stop();
  inbox.stop();
  stopHearing();
  stopNeural();
  clearPanelLink();
  await server.close();
  await voice.close();
  process.exit(0);
}
