import { parseArgs } from 'node:util';
import { input, search, select } from '@inquirer/prompts';
import { describeStop, fccStatus, startFcc } from '../ai/fcc.js';
import { takeRequest } from '../workspace/agent-request.js';
import { listContext } from '../workspace/personal-context.js';
import { MODES, prepareTask, runAgent } from '../workspace/agent.js';
import { findProject, listWorkspace, projectState } from '../workspace/projects.js';
import { printBanner, printBox, info, warn, dim, blank, chalk } from '../ui.js';

async function chooseProject(text, projects) {
  if (text) {
    const found = findProject(text, projects);
    if (found.length === 1) return found[0];
    if (found.length === 0) throw new Error(`Não encontrei o projeto "${text}". Veja a lista: jarvis workspace`);
    projects = found;
  }
  return search({
    message: 'Projeto:',
    source: (term) => (term ? findProject(term, projects) : projects).map((p) => ({ name: p.name, value: p, description: p.path })),
  });
}

/**
 * jarvis agente ["objetivo"] [--projeto nome] [--escopo "..."] [--editar] [--simular]
 * @param {string[]} args
 */
export async function runAgente(args) {
  printBanner();
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: { projeto: { type: 'string' }, escopo: { type: 'string' }, editar: { type: 'boolean' }, simular: { type: 'boolean' }, pedido: { type: 'string' }, 'no-sync': { type: 'boolean' } },
  });
  if (!process.stdin.isTTY && !values.simular) throw new Error('O agente precisa de um terminal, porque pergunta antes de alterar algo.');
  // Pedido já aceito por voz ou no painel: abre direto, só no modo que planeja
  if (values.pedido) {
    const { projeto, pasta, objetivo, dados } = takeRequest(values.pedido);
    const project = listWorkspace().find((p) => (pasta ? p.path === pasta : p.name === projeto)) ?? (pasta === process.cwd() ? { name: projeto, path: pasta } : null);
    if (!project) throw new Error('Não encontrei o projeto desse pedido.');
    printBox(`${chalk.bold('Projeto')}   ${project.name}\n${chalk.bold('Objetivo')}  ${objetivo}\n${chalk.bold('Modo')}      planejar: nada muda sem você aprovar o plano`, { title: 'tarefa para o agente' });
    return launch({ project, goal: objetivo, mode: 'planejar', data: dados });
  }
  if (values.simular && (!values.projeto || !positionals.length)) throw new Error('--simular precisa do objetivo e de --projeto.');

  const project = await chooseProject(values.projeto, listWorkspace());
  const goal = positionals.join(' ').trim() || (await input({ message: 'O que o agente deve fazer?', validate: (v) => v.trim().length > 4 || 'Descreva a tarefa.' })).trim();
  const scope = values.escopo ?? (positionals.length ? '' : (await input({ message: 'Escopo, como pastas ou limites (Enter para o padrão):' })).trim());
  const mode = values.editar ? 'editar' : positionals.length ? 'planejar' : await select({
    message: 'Modo:',
    choices: [
      { name: 'Planejar: só lê e propõe', value: 'planejar' },
      { name: 'Editar: pergunta a cada alteração', value: 'editar' },
    ],
  });

  const state = await projectState(project.path);
  printBox([
    `${chalk.bold('Projeto')}   ${project.name}  (${project.path})`,
    `${chalk.bold('Branch')}    ${state?.branch ?? 'desconhecida'}${state?.changes ? `, ${state.changes} arquivos sem commit` : ''}`,
    `${chalk.bold('Objetivo')}  ${goal}`,
    `${chalk.bold('Escopo')}    ${scope || 'o necessário para o objetivo'}`,
    `${chalk.bold('Modo')}      ${mode === 'planejar' ? 'planejar, sem alterar nada' : 'editar, com pergunta a cada alteração'}`,
    `${chalk.bold('Bloqueado')} push, merge, reset, apagar pastas e ler credenciais`,
  ].join('\n'), { title: 'tarefa para o agente' });
  dim('  O código que o agente ler será enviado ao provedor de IA configurado no seu proxy.');
  if (values.simular) return info('Simulação: o agente não foi aberto.');

  if (mode === 'editar') {
    if (state?.changes) warn('Há alterações sem commit. Se algo der errado, será mais difícil separar o que era seu.');
    const typed = await input({ message: `Para permitir edições, digite o nome do projeto (${project.name}):` });
    if (typed.trim() !== project.name) return info('Agente não aberto.');
  } else if (!(await select({ message: 'Abrir o agente?', choices: [{ name: 'Sim', value: true }, { name: 'Não', value: false }] }))) {
    return info('Agente não aberto.');
  }
  return launch({ project, goal, scope, mode });
}

async function launch(request) {
  if (!(await fccStatus()).online) {
    dim(`  O fcc-server está parado. ${describeStop()}`);
    info('Iniciando o fcc-server...');
    await startFcc();
  }

  const task = prepareTask(request);
  const base = listContext();
  if (base.length) info(`Base de contexto lida: ${base.map((f) => f.nome).join(', ')}`);
  else warn('A sua base de contexto está vazia. Guarde nela os seus textos: jarvis base colar');
  info(`Permissões: modo ${MODES[request.mode]}. Tarefa registrada em ${task.brief}`);
  blank();
  process.exitCode = await runAgent(task);
  return undefined;
}
