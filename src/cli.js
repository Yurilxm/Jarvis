#!/usr/bin/env node

import { runCommitFlow } from './commit/flow.js';
import { runMergeFlow } from './commit/merge.js';
import { runInitFlow } from './commands/init.js';
import { runPull } from './commands/pull.js';
import { runUpdate } from './commands/update.js';
import { runUndo } from './commands/undo.js';
import { runRelease } from './commands/release.js';
import { runToday } from './commands/today.js';
import { showStatus } from './commands/status.js';
import { handleBranchCommand } from './commands/branch.js';
import { handleProfileCommand } from './commands/profile.js';
import { runConfig } from './commands/config.js';
import { handlePrCommand } from './pr/handler.js';
import { runIgnoreMenu } from './ignore/menu.js';
import { runHistoryView } from './history/view.js';
import { runProjectReview, runReviewFlow } from './review/flow.js';
import { runDocsFlow } from './docs/flow.js';
import { handleJiraCommand } from './jira/handler.js';
import { getProtectedBranch } from './config/branches.js';
import { showLoading, warn, error, printBanner, printBox, muted, chalk, dim, blank, spinner, info } from './ui.js';
import { runAnalyze } from './commands/analyze.js';
import { runUX } from './commands/ux.js';
import { runCheck } from './commands/check.js';
import { showProjects } from './commands/projects.js';
import { maybeSelectProjectOnLaunch, manageProjectsInteractive, selectProjectInteractive } from './commands/switch-project.js';
import { runAddProject } from './commands/add-project.js';
import { runShellSetup } from './commands/shell-setup.js';
import { runInteractiveMenu } from './commands/menu.js';
import { closestCommand, resolveCommand } from './cli-routing.js';
import { getLaunchMode } from './config/preferences.js';
import { runReport } from './report/flow.js';
import { runTranscribe } from './transcribe/flow.js';
import { runVoice } from './voice/flow.js';
import { syncHistoryFromGit } from './history/sync.js';
import { isVoiceRun } from './utils/run-mode.js';
import path from 'node:path';

let command = process.argv[2];
let subcommand = process.argv[3];
let arg = process.argv[4];

command = resolveCommand(command);

try {
  await bootstrap();
} catch (err) {
  // Ctrl+C em um prompt não é erro; o resto vira uma linha legível.
  if (err?.name === 'ExitPromptError') {
    dim('Cancelado.');
    process.exitCode = 130;
  } else {
    error(err?.message || String(err));
    if (process.env.JARVIS_DEBUG === '1') console.error(err);
    else dim('  Detalhes técnicos: defina JARVIS_DEBUG=1 e repita o comando.');
    process.exitCode = 1;
  }
}

async function bootstrap() {
  const wantsMenu = command === 'menu';
  // "jarvis commit --help" mostra a ajuda, nunca roda o comando
  const wantsHelp = command === 'help' || command === '-h' || process.argv.slice(2).includes('--help');
  const noArgs = !command;

  // Lista de comandos (modo CLI / help explícito)
  if (wantsHelp || (noArgs && getLaunchMode() === 'commands')) {
    showHelpText();
    dim('  Dica: jarvis menu  → abre o menu interativo');
    dim('  Dica: jarvis config → trocar o modo de abertura');
    blank();
    return;
  }

  // Menu interativo (padrão, ou jarvis menu forçado)
  if (wantsMenu || noArgs) {
    await showLoading('Inicializando Jarvis', {
      steps: ['Boot', 'Carregando comandos', 'Pronto'],
      durationMs: 600,
    });
    await maybeSelectProjectOnLaunch();
    const picked = await runInteractiveMenu();
    if (!picked) return;
    if (picked.argv[0] === 'help-text') {
      showHelpText();
      return;
    }
    command = picked.argv[0];
    subcommand = picked.argv[1];
    arg = picked.argv[2];
    command = resolveCommand(command);
  }

  // Sincroniza silenciosamente commits manuais (feitos fora do Jarvis).
  // Só pula quando o próprio comando é `jarvis history sync` (que faz o sync
  // explícito e mostra o resultado) ou quando `--no-sync` é passado.
  const isHistorySync = command === 'history' && subcommand === 'sync';
  // Analisar um projeto não pode escrever nele
  const onlyReads = /^(check|ux|analyze|review|auditoria|contexto|status|scan|workspace|projeto|pull)$/.test(command);
  if (!isHistorySync && !onlyReads && command !== 'voz' && !isVoiceRun() && !process.argv.includes('--no-sync')) {
    try {
      const result = syncHistoryFromGit({ limit: 50 });
      if (result.added > 0) {
        const repo = result.repo ? path.basename(result.repo) : '';
        info(`ℹ ${result.added} commit(s) manual(is) adicionado(s) ao histórico${repo ? ` [${repo}]` : ''}.`);
      }
    } catch {
      // silencioso — sync não deve quebrar nenhum comando
    }
  }

  await main();
}

async function main() {
  if (command === 'init') await runInitFlow();
  else if (command === 'ignore') await runIgnoreMenu();
  else if (command === 'history') {
    // jarvis history sync [--dry-run]
    if (subcommand === 'sync') {
      const dryRun = arg === '--dry-run' || process.argv.includes('--dry-run');
      const spin = spinner(dryRun ? 'Verificando commits manuais...' : 'Sincronizando histórico...');
      spin.start();
      const result = syncHistoryFromGit({ limit: 100, dryRun });
      if (result.scanned === 0) {
        spin.succeed('Sem commits para sincronizar.');
        return;
      }
      if (result.added === 0) {
        spin.succeed(`${result.scanned} commit(s) verificados — nada novo.`);
        return;
      }
      spin.succeed(`${result.added} commit(s) ${dryRun ? 'seriam adicionados' : 'adicionado(s)'}.`);
      blank();
      for (const e of result.entries) {
        const hash = e.hash ? e.hash.slice(0, 7) : '?';
        console.log(`  ${chalk.cyan(hash)}  ${e.title || '(sem título)'}`);
      }
      blank();
      if (dryRun) dim('  (dry-run: nada foi gravado no histórico)');
      return;
    }

    const pushedOnly = subcommand === '--pushed' || arg === '--pushed';
    const limitArg = [subcommand, arg].find((v) => v && /^\d+$/.test(v));
    await showLoading('Carregando histórico', { steps: ['Lendo .jarvis/history', 'Montando timeline'], durationMs: 450 });
    await runHistoryView({ limit: limitArg ? Number(limitArg) : 30, pushedOnly });
  }
  else if (command === 'commit') await runCommitFlow();
  else if (command === 'merge') {
    await showLoading('Iniciando merge', { steps: ['Verificando branches', 'Preparando merge', 'Pronto'], durationMs: 700 });
    await runMergeFlow(subcommand || null, arg || null);
  }
  else if (command === 'pull') await runPull(process.argv.slice(3));
  else if (command === 'update') await runUpdate();
  else if (command === 'status') {
    await showLoading('Lendo repositório', { steps: ['Checando git', 'Coletando status'], durationMs: 500 });
    showStatus();
  }
  else if (command === 'branch') {
    await showLoading('Carregando branches', { steps: ['Lendo refs', 'Montando lista'], durationMs: 450 });
    await handleBranchCommand(subcommand, arg);
  }
  else if (command === 'pr') await handlePrCommand(subcommand, arg);
  else if (command === 'profile') await handleProfileCommand(subcommand);
  else if (command === 'jira') {
    const jiraArgs = process.argv.slice(3);
    await handleJiraCommand(jiraArgs[0], jiraArgs[1], jiraArgs.slice(2));
  }
  else if (command === 'report') {
    const allArgs = process.argv.slice(3);
    const sinceIdx = allArgs.indexOf('--since');
    const since = sinceIdx !== -1 ? allArgs[sinceIdx + 1] : undefined;
    const issueKey = allArgs.find((a) => !a.startsWith('--') && a !== since);
    await runReport(issueKey, { since });
  }
  else if (command === 'transcrever') {
    const allArgs = process.argv.slice(3);
    const hasLocal = allArgs.includes('--local');
    const hasIA = allArgs.includes('--ia');
    const pathArg = allArgs.find((a) => !a.startsWith('--'));
    const mode = hasIA ? 'ia' : (hasLocal ? 'local' : 'auto');
    await runTranscribe(pathArg, { mode });
  }
  else if (command === 'email') {
    const { runEmail } = await import('./commands/email.js');
    await runEmail(process.argv[2] === 'email' ? process.argv.slice(3) : [subcommand].filter(Boolean));
  }
  else if (command === 'checkup') {
    const { runCheckup } = await import('./commands/checkup.js');
    await runCheckup(process.argv[2] === 'checkup' ? process.argv.slice(3) : []);
  }
  else if (command === 'auditoria') {
    const { runAuditoria } = await import('./commands/auditoria.js');
    await runAuditoria(process.argv[2] === 'auditoria' ? process.argv.slice(3) : []);
  }
  else if (command === 'projeto') {
    const { runProjeto } = await import('./commands/projeto.js');
    await runProjeto(process.argv[2] === 'projeto' ? process.argv.slice(3) : []);
  }
  else if (command === 'celular') {
    const { runCelular } = await import('./commands/celular.js');
    await runCelular(process.argv[2] === 'celular' ? process.argv.slice(3) : []);
  }
  else if (command === 'workspace') {
    const { runWorkspace } = await import('./commands/workspace.js');
    await runWorkspace(process.argv[2] === 'workspace' ? process.argv.slice(3) : []);
  }
  else if (command === 'agente') {
    const { runAgente } = await import('./commands/agente.js');
    await runAgente(process.argv[2] === 'agente' ? process.argv.slice(3) : []);
  }
  else if (command === 'base') {
    const { runBase } = await import('./commands/base.js');
    await runBase(process.argv[2] === 'base' ? process.argv.slice(3) : []);
  }
  else if (command === 'agenda') {
    const { runAgenda } = await import('./commands/agenda.js');
    await runAgenda(process.argv[2] === 'agenda' ? process.argv.slice(3) : []);
  }
  else if (command === 'tv') {
    const { runTvCommand } = await import('./commands/tv.js');
    await runTvCommand(process.argv[2] === 'tv' ? process.argv.slice(3) : []);
  }
  else if (command === 'rotina') {
    const { runRotina } = await import('./commands/rotina.js');
    await runRotina(process.argv[2] === 'rotina' ? process.argv.slice(3) : []);
  }
  else if (command === 'disco') {
    const { runDisco } = await import('./commands/disco.js');
    await runDisco();
  }
  else if (command === 'atalho') {
    const { runAtalho } = await import('./commands/atalho.js');
    runAtalho(process.argv[2] === 'atalho' ? process.argv.slice(3) : []);
  }
  else if (command === 'ia') {
    const { runIa } = await import('./commands/ia.js');
    await runIa(process.argv[2] === 'ia' ? process.argv.slice(3) : []);
  }
  else if (command === 'painel') {
    const { runPainel } = await import('./commands/painel.js');
    await runPainel(process.argv[2] === 'painel' ? process.argv.slice(3) : []);
  }
  else if (command === 'contexto') {
    const { runContexto } = await import('./commands/contexto.js');
    await runContexto(process.argv[2] === 'contexto' || process.argv[2] === 'ctx' ? process.argv.slice(3) : [arg || '.']);
  }
  else if (command === 'voz') {
    const allArgs = process.argv.slice(3);
    const hasRun = allArgs.includes('--run');
    const hasListen = allArgs.includes('--ouvir');
    const hasListMics = allArgs.includes('--listar-microfones');
    const hasConfig = allArgs.includes('--config');
    const hasSetup = allArgs.includes('--setup');
    const hasWake = allArgs.includes('--wake');
    const hasConfirm = allArgs.includes('--confirm');
    const hasInstallStartup = allArgs.includes('--instalar-startup');
    const hasRemoveStartup = allArgs.includes('--remover-startup');

    // --pausar [duracao] / --voltar / --status
    const pauseIdx = allArgs.indexOf('--pausar');
    let voicePause;
    if (pauseIdx !== -1) {
      const next = allArgs[pauseIdx + 1];
      voicePause = (next && !next.startsWith('--')) ? next : true;
    }
    const hasResume = allArgs.includes('--voltar');
    const hasVoiceStatus = allArgs.includes('--status');
    const voiceControl = allArgs.includes('--parar') ? 'stop' : allArgs.includes('--cancelar') ? 'cancel' : undefined;
    const hasDiagnostics = allArgs.includes('--diagnostico');

    const modelIdx = allArgs.indexOf('--model');
    const model = modelIdx !== -1 ? allArgs[modelIdx + 1] : undefined;

    const engineIdx = allArgs.indexOf('--engine');
    let engine = engineIdx !== -1 ? allArgs[engineIdx + 1] : undefined;

    const validEngines = ['whisper', 'vosk', 'piper'];
    if (engine && !validEngines.includes(engine)) {
      warn(`Engine desconhecida: ${engine}. Use: ${validEngines.join(' | ')}`);
      engine = undefined;
    }

    const voskModelIdx = allArgs.indexOf('--vosk-model');
    const voskModel = voskModelIdx !== -1 ? allArgs[voskModelIdx + 1] : undefined;

    // O valor de uma opção ("--pausar 30m") não é a frase a simular.
    const withValue = new Set(['--pausar', '--model', '--engine', '--vosk-model']);
    const textArg = allArgs.find((a, i) => !a.startsWith('--') && !withValue.has(allArgs[i - 1]));

    await runVoice(textArg, {
      run: hasRun,
      listen: hasListen,
      listMics: hasListMics,
      config: hasConfig,
      setup: hasSetup,
      gpu: allArgs.includes('--gpu'),
      naturalVoice: allArgs.includes('--voz-natural'),
      wake: hasWake,
      confirm: hasConfirm,
      model,
      engine,
      voskModel,
      installStartup: hasInstallStartup,
      removeStartup: hasRemoveStartup,
      voicePause,
      voiceResume: hasResume,
      voiceStatus: hasVoiceStatus,
      voiceControl,
      diagnostics: hasDiagnostics,
    });
  }
  else if (command === 'review') {
    if (subcommand === 'projeto') return void (await runProjectReview());
    const validScopes = ['staged'];
    if (subcommand && !subcommand.startsWith('--') && !validScopes.includes(subcommand)) warn(`Subcomando '${subcommand}' desconhecido. Usando padrão: todas as alterações.`);
    await runReviewFlow(subcommand === 'staged' ? 'staged' : 'all');
  }
  else if (command === 'docs') {
    const validTypes = ['changelog'];
    if (subcommand && !subcommand.startsWith('--') && !validTypes.includes(subcommand)) warn(`Subcomando '${subcommand}' desconhecido. Usando padrão: README.`);
    await runDocsFlow(subcommand === 'changelog' ? 'changelog' : 'readme');
  }
  else if (command === 'undo') await runUndo();
  else if (command === 'today') await runToday();
  else if (command === 'release') await runRelease();
  else if (command === 'config') await runConfig(subcommand === 'credentials' ? 'credentials' : undefined);
  else if (command === 'analyze') await runAnalyze();
  else if (command === 'ux') await runUX();
  else if (command === 'check') await runCheck({ noAi: process.argv.includes('--sem-ia'), onlySecrets: process.argv.includes('--so-segredos') });
  else if (command === 'scan' || command === 'projects' || command === 'workspace') {
    const depthArg = [subcommand, arg].find((v) => v && /^\d+$/.test(v));
    await showLoading('Varrendo subpastas', {
      steps: ['Lendo árvore', 'Detectando repositórios Git', 'Montando lista'],
      durationMs: 500,
    });
    showProjects({ maxDepth: depthArg ? Number(depthArg) : 4 });
  }
  else if (command === 'use' || command === 'switch-project') {
    await selectProjectInteractive({ force: true });
  }
  else if (command === 'add') {
    runAddProject(subcommand || undefined);
  }
  else if (command === 'shell-setup') {
    runShellSetup();
  }
  else if (command === 'setup') {
    // Atalho: setup Windows (policy + shim) via o mesmo script do postinstall
    const { spawnSync } = await import('node:child_process');
    const { fileURLToPath } = await import('node:url');
    const pathMod = await import('node:path');
    const setupJs = pathMod.join(pathMod.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'postinstall.js');
    spawnSync(process.execPath, [setupJs], { windowsHide: true, stdio: 'inherit' });
  }
  else if (command === 'projects-manage') {
    printBanner();
    await manageProjectsInteractive();
  }
  else {
    const near = closestCommand(command);
    error(`Comando desconhecido: ${command}`);
    dim(near ? `Você quis dizer: jarvis ${near}? A lista completa: jarvis --help` : 'A lista completa: jarvis --help');
    process.exitCode = 1;
  }
}

function showHelpText() {
  printBanner();
  const sections = [
    { title: 'projeto', commands: [
      ['jarvis init', 'Inicializa um repositório Git'],
      ['jarvis status', 'Mostra status do repositório'],
      ['jarvis pull', 'Atualiza a branch atual (git pull)'],
      ['jarvis pull --todos', 'Atualiza todos os projetos; pula o que tiver alteração sua'],
      ['jarvis update', 'Atualiza o Jarvis (pull + npm install)'],
      ['jarvis config', 'Configura o .jarvis-dev.json do projeto'],
      ['jarvis today', 'Resumo do dia (issues, PRs, status)'],
      ['jarvis scan [n]', 'Varre subpastas e lista repos Git (até n níveis)'],
      ['jarvis use', 'Seleciona um projeto gerenciado e entra na pasta'],
      ['jarvis add [path]', 'Valida a pasta e adiciona à lista gerenciada'],
      ['jarvis shell-setup', 'Instala wrapper PowerShell (cd real no terminal)'],
      ['jarvis setup', 'Setup Windows: libera comando jarvis (sem .cmd)'],
    ]},
    { title: 'commit', commands: [
      ['jarvis commit', 'Gera mensagem de commit com IA'],
      ['jarvis merge [origem] [destino]', 'Merge entre branches (dev → main)'],
      ['jarvis undo', 'Desfaz o último commit (soft reset)'],
      ['jarvis release', 'Cria nova versão (tag + push)'],
    ]},
    { title: 'branches', commands: [
      ['jarvis branch list', 'Lista branches locais'],
      ['jarvis branch create <nome>', 'Cria uma nova branch'],
      ['jarvis branch switch <nome>', 'Troca para uma branch'],
    ]},
    { title: 'review & docs', commands: [
      ['jarvis review', 'Revisa alterações com IA (somente leitura)'],
      ['jarvis review staged', 'Revisa apenas o que está staged'],
      ['jarvis review projeto', 'Avalia o projeto inteiro com IA (somente leitura)'],
      ['jarvis docs', 'Gera/atualiza README.md com IA'],
      ['jarvis docs changelog', 'Gera/atualiza CHANGELOG.md com IA'],
      ['jarvis ux', 'Analisa usabilidade do frontend (somente leitura)'],
      ['jarvis analyze', 'Analisa arquitetura do projeto (somente leitura)'],
      ['jarvis check', 'Verifica vulnerabilidades e segredos no código'],
    ]},
    { title: 'pull requests', commands: [
      ['jarvis pr list', 'Lista PRs abertas'],
      ['jarvis pr view <n>', 'Detalhes de uma PR'],
      ['jarvis pr diff <n>', 'Diff de uma PR'],
      ['jarvis pr review <n>', 'Revisão com IA'],
      ['jarvis pr checkout <n>', 'Checkout da branch da PR'],
      ['jarvis pr approve <n>', 'Aprovar PR'],
      ['jarvis pr merge <n>', 'Fazer merge da PR'],
      ['jarvis pr close <n>', 'Fechar PR sem merge'],
    ]},
    { title: 'jira', commands: [
      ['jarvis jira list [active|all|done]', 'Lista issues (ativas/todas/concluídas)'],
      ['jarvis jira view <issue>', 'Detalhes de uma issue'],
      ['jarvis jira move <issue>', 'Move issue para outro status'],
      ['jarvis jira create', 'Cria nova task (com IA opcional)'],
      ['jarvis jira edit <issue>', 'Edita título, descrição ou responsável'],
      ['jarvis jira delete <issue>', 'Exclui uma issue permanentemente'],

      ['jarvis jira list mine [done|all]', 'Minhas issues atribuidas a mim'],

      ['jarvis jira list of <nome>', 'Issues de outra pessoa'],

      ['jarvis jira resumo [mine|of <nome>]', 'Resumo por status das tasks'],

      ['jarvis jira export [mine|of <nome>] [--out <path>]', 'Exporta em Markdown pra colar em IA'],
      ['jarvis report <issue>', 'Relatório de uma issue (Jira + commits)'],
      ['jarvis report --since 7d', 'Relatório de commits dos últimos 7 dias'],
    ]},
    { title: 'perfil', commands: [
      ['jarvis profile setup', 'Configura perfil do desenvolvedor'],
      ['jarvis profile show', 'Mostra perfil atual'],
      ['jarvis profile edit', 'Edita perfil manualmente'],
    ]},
    { title: 'outros', commands: [
      ['jarvis ignore', 'Gerencia lista de ignore (IA + manual)'],
      ['jarvis history', 'Histórico de commits/pushes do Jarvis'],
      ['jarvis history sync', 'Sincroniza commits manuais para o histórico'],
      ['jarvis email clean [--limit N]', 'Classifica os não lidos do Thunderbird, sem alterar nada'],
      ['jarvis email regras', 'Cria e confere suas regras de classificação'],
      ['jarvis email quarentena', 'Simula tirar o lixo antigo da entrada (--confirmar move, --desfazer devolve)'],
      ['jarvis email watch', 'Avisa quando chega e-mail importante'],
      ['jarvis auditoria --todos', 'Confere todos os projetos, sem rodar os testes'],
      ['jarvis auditoria [projeto] [--corrigir]', 'Testa tudo: saúde do Jarvis, frases que falharam, testes e segurança'],
      ['jarvis checkup [--notificar]', 'O que merece atenção hoje: agenda, e-mail, Jira, Git, GitHub e mouse'],
      ['jarvis ia', 'Testa as IAs da voz, na ordem de uso'],
      ['jarvis ia servidor [iniciar|parar|abrir|automatico]', 'Estado e controle do fcc-server'],
      ['jarvis workspace', 'Projetos da sua pasta, com branch e alterações'],
      ['jarvis projeto <nome> <ação>', 'detalhes, situacao, contexto, checagem, auditoria ou agente'],
      ['jarvis celular [instalar|enviar|parear]', 'Usa o Jarvis pelo celular (enviar: atualiza sem cabo)'],
      ['jarvis agenda [amanha|semana|conectar]', 'Lê o seu Google Agenda (conectar uma vez só)'],
      ['jarvis tv [procurar|usar|ligar|desligar]', 'Controla a TV ou a TV Box da rede de casa'],
      ['jarvis rotina [listar|<nome>|criar|apagar]', 'Vários pedidos com um nome: "modo trabalho"'],
      ['jarvis disco', 'Mostra o que mais ocupa o disco, sem apagar nada'],
      ['jarvis agente ["tarefa"]', 'Abre o fcc-claude em um projeto: planeja por padrão, --editar pergunta antes'],
      ['jarvis agente "tarefa" --projeto x --simular', 'Mostra o contexto que iria (--roteiro criar, feature ou auditoria)'],
      ['jarvis atalho', 'Cria o ícone do Jarvis na área de trabalho e no menu Iniciar'],
      ['jarvis painel --encerrar', 'Encerra de vez, sem ficar em segundo plano para o celular'],
      ['jarvis painel --abrir', 'Abre o painel como aplicativo, sem prender o terminal'],
      ['jarvis ia configurar', 'Define um servidor de IA local, usado antes do Gemini'],
      ['jarvis painel', 'Abre o painel local no navegador (só neste computador)'],
      ['jarvis base [adicionar <arquivo>|colar [nome]|anotar "texto"|abrir]', 'Seus textos sobre você, que vão junto para o agente'],
      ['jarvis contexto [url|pasta]', 'Gera CONTEXT.md para colar em uma IA (alias: ctx)'],
      ['jarvis contexto --objetivo "..."', 'Gera também PROMPT.md (--com-regras, --copiar, --sem-ia)'],
      ['jarvis contexto <projeto> --pacote feature', 'Pacote para qualquer IA: criar, feature ou auditoria (--objetivo, --copiar)'],
      ['jarvis transcrever <img>', 'OCR híbrido (RapidOCR local + Gemini Vision)'],
      ['jarvis transcrever <img> --local', 'Força OCR local (sem IA)'],
      ['jarvis transcrever <img> --ia', 'Força transcrição via Gemini Vision'],
      ['jarvis voz "frase"', 'Simula reconhecimento de voz'],
      ['jarvis voz --setup', 'Baixa e configura whisper.cpp + modelo'],
      ['jarvis voz --setup --gpu', 'Whisper na placa de vídeo, com modelo mais preciso'],
      ['jarvis voz --setup --engine vosk', 'Configura wake word (Vosk, offline)'],
      ['jarvis voz --voz-natural', 'Instala a voz mais humana (offline, cerca de 400 MB)'],
      ['jarvis voz --setup --engine piper', 'Configura TTS neural (Piper, offline)'],
      ['jarvis voz --ouvir', 'Grava do microfone e transcreve (local)'],
      ['jarvis voz --config', 'Configura caminhos e microfone'],
      ['jarvis voz --listar-microfones', 'Lista microfones disponíveis (Windows)'],
      ['jarvis voz --wake', 'Escuta contínua da wake word (Jarvis)'],
      ['jarvis voz --instalar-startup', 'Instala wake word no startup do Windows'],
      ['jarvis voz --remover-startup', 'Remove wake word do startup'],

      ['jarvis voz --pausar [30m|2h|...]', 'Pausa o listener (duracao opcional)'],

      ['jarvis voz --voltar', 'Retoma o listener'],

      ['jarvis voz --status', 'O que o listener está fazendo agora'],
      ['jarvis voz --cancelar', 'Interrompe a fala ou o comando atual'],
      ['jarvis voz --parar', 'Encerra o listener'],
      ['jarvis voz --diagnostico', 'Confere cada peça da voz e diz o que corrigir'],
    ]},
  ];
  for (const section of sections) {
    const body = section.commands.map(([cmd, desc]) => `${chalk.green(cmd.padEnd(36))} ${muted(desc)}`).join('\n');
    printBox(body, { title: section.title });
  }
  dim(`  Branch protegida: ${chalk.yellow(getProtectedBranch())}`);
  dim('  Dica: rode jarvis sem argumentos para o menu com busca.');
  blank();
}