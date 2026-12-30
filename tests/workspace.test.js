import { describe, test, expect, jest, beforeAll, afterAll } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let home;
let agent;
let projects;
let fcc;
let launch;
let shortcut;
const old = process.env.JARVIS_DEV_DIR;
beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-workspace-'));
  process.env.JARVIS_DEV_DIR = home;
  agent = await import('../src/workspace/agent.js');
  projects = await import('../src/workspace/projects.js');
  fcc = await import('../src/ai/fcc.js');
  launch = await import('../src/painel/launch.js');
  shortcut = await import('../src/painel/shortcut.js');
});
afterAll(() => {
  if (old === undefined) delete process.env.JARVIS_DEV_DIR; else process.env.JARVIS_DEV_DIR = old;
  fs.rmSync(home, { recursive: true, force: true });
});
const project = { name: 'loja', path: '' };
beforeAll(() => { project.path = path.join(home, 'loja'); fs.mkdirSync(project.path); fs.writeFileSync(path.join(project.path, 'manage.py'), ''); });

describe('agente', () => {
  test('planejar é somente leitura e o objetivo não passa pela linha de comando', async () => {
    const goal = 'corrigir "x" & del /q * | calc %PATH%';
    const { args, brief, cwd } = await agent.prepareTask({ project, goal, mode: 'planejar' }, { model: 'a/b:free' });
    expect(args.join(' ')).not.toMatch(/calc|PATH|corrigir/);
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('plan');
    expect(args.slice(-2)).toEqual(['--model', 'a/b:free']);
    expect(fs.readFileSync(brief, 'utf-8')).toContain(goal);
    expect(cwd).toBe(project.path);
  });

  test('editar continua perguntando; não existe modo sem perguntas', async () => {
    const { args } = await agent.prepareTask({ project, goal: 'x', mode: 'editar' });
    expect(args[args.indexOf('--permission-mode') + 1]).toBe('default');
    expect(args.join(' ')).not.toMatch(/bypass|dangerously|acceptEdits/);
    const { permissions } = JSON.parse(fs.readFileSync(args[args.indexOf('--settings') + 1], 'utf-8'));
    expect(permissions.disableBypassPermissionsMode).toBe('disable');
    expect(permissions.deny).toEqual(expect.arrayContaining(['Bash(git push:*)', 'Bash(git merge:*)', 'Bash(rm -rf:*)', 'Read(**/.env)', 'Read(~/.jarvis-dev/**)']));
    await expect(agent.prepareTask({ project, goal: 'x', mode: 'livre' })).rejects.toThrow('Modo');
    await expect(agent.prepareTask({ project, goal: 'x', mode: 'planejar' }, { model: 'a & calc' })).rejects.toThrow('caracteres');
  });
});

describe('projetos', () => {
  test('encontra pelo nome falado; ambíguo devolve todos', () => {
    const list = ['Nick_site', 'Chess-coach', 'bot-a', 'bot-b'].map((name) => ({ name }));
    const names = (t) => projects.findProject(t, list).map((p) => p.name);
    expect(names('nick site')).toEqual(['Nick_site']);
    expect(names('bot')).toEqual(['bot-a', 'bot-b']);
    expect(names('')).toEqual([]);
  });

  test('estado de um repositório, inclusive sem commits', async () => {
    const dir = path.join(home, 'raiz', 'novo');
    fs.mkdirSync(dir, { recursive: true });
    execFileSync('git', ['init', '-q', '-b', 'minha-branch'], { cwd: dir });
    fs.writeFileSync(path.join(dir, 'a.txt'), 'x');
    expect(await projects.projectState(dir)).toEqual({ branch: 'minha-branch', changes: 1, lastCommit: null });
    expect(await projects.projectState(path.join(home, 'nao-existe'))).toBeNull();
    expect(projects.listWorkspace({ root: path.join(home, 'raiz'), managed: [] }).map((p) => p.name)).toEqual(['novo']);
  });
});

test('detalhes do projeto: README resumido, branches e commits; sem README não falha', async () => {
  const { projectDetails, summarizeReadme } = await import('../src/workspace/details.js');
  const { execFileSync } = await import('node:child_process');
  const dir = fs.mkdtempSync(path.join(home, 'proj-'));
  const git = (...a) => execFileSync('git', ['-c', 'user.name=Ana', '-c', 'user.email=a@x.example', '-c', 'commit.gpgsign=false', ...a], { cwd: dir, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  expect(await projectDetails({ name: 'p', path: dir })).toMatchObject({ readme: null, commits: [], branches: [] });
  fs.writeFileSync(path.join(dir, 'README.md'), '# Loja\n\n[![ci](a.png)](b)\n\nVende *canecas*.\n\n- um\n- dois\n');
  git('add', '.');
  git('commit', '-q', '-m', 'Primeiro\tcommit');
  git('branch', 'outra');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('update-ref', 'refs/remotes/origin/so-remota', 'HEAD');
  fs.writeFileSync(path.join(dir, 'novo.txt'), 'x');
  const d = await projectDetails({ name: 'p', path: dir });
  expect(d).toMatchObject({ branch: 'main', alteracoes: 1, readme: { title: 'Loja', summary: 'Vende canecas.\n\n• um\n• dois' }, commits: [{ autor: 'Ana', titulo: 'Primeiro commit' }] });
  expect(d.branches.map((b) => b.nome).sort()).toEqual(['main', 'origin/so-remota', 'outra']);
  expect(summarizeReadme('x '.repeat(5000)).summary.length).toBeLessThan(910);
}, 20000);

test('ação de projeto: só nome exato e ação da lista; nada vai à IA nem grava no projeto', async () => {
  const { PROJECT_ACTIONS, resolveAction } = await import('../src/workspace/actions.js');
  const list = [{ name: 'loja', path: '/p/loja' }];
  expect(resolveAction('loja', 'checagem', list).project.path).toBe('/p/loja');
  for (const [n, a] of [['../loja', 'checagem'], ['loj', 'checagem'], ['loja', 'commit'], ['loja', '__proto__'], ['loja', 'constructor']]) expect(resolveAction(n, a, list)).toBeNull();
  for (const a of Object.values(PROJECT_ACTIONS)) expect(a.argv(list[0])).toContain('--no-sync');
  for (const id of ['contexto', 'checagem']) expect(PROJECT_ACTIONS[id].argv(list[0])).toContain('--sem-ia');
  // o agente nunca abre em modo de edição por um clique
  for (const a of Object.values(PROJECT_ACTIONS)) expect(a.argv(list[0])).not.toContain('--editar');
});

describe('fcc-server', () => {
  test('diz o que sabe da parada pelos próprios registros', () => {
    const file = path.join(home, 'fcc-server.json');
    expect(fcc.describeStop()).toMatch(/não foi iniciado pelo Jarvis/);
    fs.writeFileSync(file, JSON.stringify({ pid: 1, em: Date.now() }));
    expect(fcc.describeStop()).toMatch(/O Jarvis o iniciou em .*fcc-server\.log/);
    fs.rmSync(file);
  });

  test('só espera os provedores carregarem', async () => {
    const run = () => Object.assign(new EventEmitter(), { pid: 1, unref() {}, kill() {} });
    const status = jest.fn().mockResolvedValueOnce({ online: false }).mockResolvedValueOnce({ online: true, providers: { a: 'starting' } }).mockResolvedValue({ online: true, providers: { a: 'ready' } });
    expect(await fcc.startFcc({ run, status })).toBe('iniciado');
    expect(status).toHaveBeenCalledTimes(3);
    fs.rmSync(path.join(home, 'fcc-server.json'));
  });

  test('já no ar: não inicia outro; e não encerra o que não iniciou', async () => {
    const run = jest.fn();
    expect(await fcc.startFcc({ run, status: async () => ({ online: true }) })).toBe('ja-estava');
    expect(run).not.toHaveBeenCalled();
    expect(await fcc.stopFcc({ status: async () => ({ online: true, isFcc: true }) })).toBe(false);
  });

  test('não instalado: explica', async () => {
    const run = () => { const p = Object.assign(new EventEmitter(), { unref() {}, kill() {} }); setImmediate(() => p.emit('error', Object.assign(new Error('x'), { code: 'ENOENT' }))); return p; };
    await expect(fcc.startFcc({ run, status: async () => ({ online: false }) })).rejects.toThrow('não está instalado');
  });
});

describe('abrir o painel', () => {
  test('no ar: só abre a janela; parado: inicia e espera', async () => {
    const link = { url: 'http://127.0.0.1:1/?chave=x' };
    const openWindow = jest.fn(async () => true);
    const run = jest.fn(() => Object.assign(new EventEmitter(), { unref() {} }));
    expect(await launch.openPanel({ find: async () => link, run, openWindow, outdated: () => false })).toMatchObject({ started: false, opened: true });
    expect(run).not.toHaveBeenCalled();
    const find = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(null).mockResolvedValue(link);
    expect(await launch.openPanel({ find, run, openWindow, flags: ['--voz'] })).toMatchObject({ started: true });
    expect(run.mock.calls[0][1].slice(1)).toEqual(['painel', '--sem-navegador', '--voz']);
    expect(run.mock.calls[0][2].env.JARVIS_VOZ).toBeUndefined();
  });

  test('painel de versão antiga: fecha e abre o atual; se não fechar, avisa', async () => {
    const oldLink = { url: 'http://127.0.0.1:1/?chave=x', pid: 1 }; // sem versao, como os de antes
    expect(launch.isOutdated(oldLink, 5)).toBe(true);
    expect(launch.isOutdated({ versao: 5 }, 5)).toBe(false);
    const openWindow = jest.fn(async () => true);
    const run = jest.fn(() => Object.assign(new EventEmitter(), { unref() {} }));
    const close = jest.fn(async () => true);
    const find = jest.fn().mockResolvedValueOnce(oldLink).mockResolvedValue({ ...oldLink, versao: 5 });
    expect(await launch.openPanel({ find, run, openWindow, close })).toMatchObject({ started: true, updated: true });
    expect(close).toHaveBeenCalledWith(oldLink);
    expect(run).toHaveBeenCalledTimes(1);
    await expect(launch.openPanel({ find: async () => oldLink, run, openWindow, close: async () => false })).rejects.toThrow('versão antiga');
  });

  test('pedido por voz ou em uma rotina: nunca fecha o painel que está atendendo', async () => {
    const oldLink = { url: 'http://127.0.0.1:1/?chave=x', pid: 1 };
    const [run, close] = [jest.fn(), jest.fn()];
    process.env.JARVIS_VOZ = '1';
    try {
      expect(await launch.openPanel({ find: async () => oldLink, run, close, openWindow: async () => true })).toMatchObject({ started: false, updated: false, opened: true });
    } finally { delete process.env.JARVIS_VOZ; }
    expect(close).not.toHaveBeenCalled();
    expect(run).not.toHaveBeenCalled();
    const open = jest.fn();
    await launch.updatePanel({ find: async () => oldLink, outdated: () => true, count: async () => 0, open });
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ keepOld: false })); // "atualiza o painel" continua trocando
  });

  test('sem Edge nem Chrome usa o navegador padrão', async () => {
    const fallback = jest.fn(async () => true);
    await launch.openAppWindow('http://127.0.0.1:1/', { env: { ProgramFiles: '/x' }, exists: () => false, fallback });
    expect(fallback).toHaveBeenCalled();
  });

  test('atalho: ícone válido e caminho com espaço e aspas no lançador', () => {
    const icon = shortcut.buildIcon();
    expect(icon.subarray(22, 30).toString('hex')).toBe('89504e470d0a1a0a');
    const vbs = shortcut.buildLauncher({ nodePath: 'C:\\Meu "Node"\\node.exe', cliPath: 'C:\\a b\\cli.js', logPath: 'C:\\l.log' });
    expect(vbs).toContain('"C:\\Meu ""Node""\\node.exe"');
    expect(vbs).toContain('painel --abrir --voz --avisos');
  });
});

test('PhoneBox: desligado por padrão, só neste computador e só contagens', async () => {
  const p = await import('../src/phonebox.js');
  expect(p.isPhoneboxEnabled({})).toBe(false);
  const send = jest.fn(async () => ({ ok: true }));
  await p.pushSummary({ email: { total: 5, contagem: { importante: 1 }, atualizadoEm: 7, importantes: [{ assunto: 'Segredo' }] }, jira: { total: 2, tarefas: [{ titulo: 'Segredo' }] } }, { send });
  await p.pushMailAlert(1, { send });
  expect(send.mock.calls.map(([u]) => u)).toEqual(['jarvis-emails', 'jarvis-tarefas'].map((k) => `http://127.0.0.1:8765/api/push/${k}`).concat('http://127.0.0.1:8765/api/notify'));
  expect(JSON.stringify(send.mock.calls)).not.toContain('Segredo');
});

test('resumo do celular só tem contagens', async () => {
  const { buildCompanionSummary, COMPANION_QUERIES } = await import('../src/companion.js');
  const s = buildCompanionSummary({
    email: { total: 5, contagem: { importante: 1 }, atualizadoEm: 7, importantes: [{ de: 'Banco', assunto: 'Segredo' }] },
    hoje: { itens: [{ nivel: 'atencao', titulo: 'Segredo' }, { nivel: 'ok', titulo: 'x' }] },
  }, 9);
  expect(s).toEqual({ versao: 1, em: 9, email: { naoLidos: 5, importantes: 1, sincronizadoEm: 7 }, tarefas: null, hoje: { atencao: 1 } });
  expect(COMPANION_QUERIES).toEqual(['resumo']);
});
