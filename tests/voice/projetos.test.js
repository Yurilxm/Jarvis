import { describe, test, expect, jest, beforeAll, afterAll } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let home; let m; let h; let matcher;
const old = process.env.JARVIS_DEV_DIR;
beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-mencao-'));
  process.env.JARVIS_DEV_DIR = home;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  m = await import('../../src/workspace/mention.js');
  h = await import('../../src/voice/handlers.js');
  matcher = await import('../../src/voice/intentMatcher.js');
});
afterAll(() => {
  if (old === undefined) delete process.env.JARVIS_DEV_DIR; else process.env.JARVIS_DEV_DIR = old;
  fs.rmSync(home, { recursive: true, force: true });
});

const projects = ['backend-login', 'Bellatrix_Pipeline', 'Bellatrix_robot', 'jarvis', 'Nano', 'Nick_site', 'topx', 'Veto', 'Visao'].map((name) => ({ name, path: `/p/${name}` }));

describe('nome do projeto na fala', () => {
  test.each([
    ['roda o comando UX no projeto Nixite.', 'Nick_site', 'roda o comando UX.'],
    ['Pode. É no projeto NIC site.', 'Nick_site', 'Pode. É.'],
    ['status do Nick site', 'Nick_site', 'status'],
    ['faz o check no projeto Visão', 'Visao', 'faz o check'],
    ['leia o Read Me do projeto Jarvis pra mim', 'jarvis', 'leia o Read Me pra mim'],
    ['como está o projeto Veto?', 'Veto', 'como está?'],
    ['status do projeto top x', 'topx', 'status'],
    ['abre o projeto back end login', 'backend-login', 'abre'],
    ['status do projeto Belatrix robô', 'Bellatrix_robot', 'status'],
  ])('%s', (said, name, rest) => {
    const r = m.findMention(said, projects);
    expect([r.project?.name, r.text]).toEqual([name, rest]);
  });

  test.each(['status do projeto', 'gerar contexto do projeto', 'tenho uma visão do problema', 'tarefas do Caio', 'abre a tela do Jarvis', 'quais projetos eu tenho', 'resumo do dia'])('não inventa projeto: %s', (said) => {
    expect(m.findMention(said, projects)).toEqual({ text: said });
  });

  test('projeto que não existe é avisado', () => {
    expect(m.findMention('roda o check no projeto Fulano', projects).unknown).toBe('Fulano');
  });

  test('a dica do Whisper leva os nomes como se fala', () => {
    expect(m.projectsHint(projects)).toContain('Nick site');
    expect(m.projectsHint([])).toBe('');
  });
});

describe('execução no projeto citado', () => {
  const ok = { code: 0, lines: ['✔ Nenhum segredo'], cancelled: false };
  const base = (extra = {}) => ({ execute: true, hasTerminal: false, projects, cwd: '/p/jarvis', speak: jest.fn(async () => true), run: jest.fn(async () => ok), openWindow: jest.fn(() => ({ ok: true })), show: jest.fn(async () => true), focus: jest.fn(async () => null), interpret: jest.fn(async () => null), ...extra });

  test('roda na pasta certa, sem IA na checagem e sem gravar histórico', async () => {
    const o = base();
    await h.handleText('faz o check no projeto Visão', o);
    expect(o.run.mock.calls[0][0]).toEqual(['check', '--no-sync', '--sem-ia']);
    expect(o.run.mock.calls[0][1].cwd).toBe('/p/Visao');
  });

  test('projeto desconhecido não roda no projeto atual', async () => {
    const o = base();
    await h.handleText('faz o check no projeto Fulano', o);
    expect(o.run).not.toHaveBeenCalled();
    expect(o.speak.mock.calls[0][0]).toContain('Não achei o projeto Fulano');
  });

  test('ação que altera continua perguntando, com o nome do projeto', async () => {
    const o = base();
    const r = await h.handleText('faz o pull no projeto Nixite', o);
    expect(r).toMatchObject({ action: 'confirm', question: expect.stringContaining('no projeto Nick_site. Posso fazer?') });
    expect(o.run).not.toHaveBeenCalled();
  });

  test('trocar o alvo pergunta de novo; um "pode" simples não troca nada', async () => {
    const pending = { intent: 'pull', argv: ['pull'], description: 'Atualiza a branch' };
    expect(h.retarget('Pode. É no projeto NIC site.', pending, projects)).toMatchObject({ match: { project: { name: 'Nick_site' } }, question: expect.stringContaining('Nick_site') });
    expect(h.retarget('pode', pending, projects)).toBeNull();
    expect(h.retarget('roda o status no projeto Veto', pending, projects)).toBeNull();
  });
});

describe('frases do dia a dia', () => {
  test.each([
    ['Jarvis, quais e-mails eu tenho?', 'email-list'], ['tem email novo?', 'email-list'], ['lê meus e-mails', 'email-list'],
    ['Jarvis, tira esse e-mail da entrada', 'email-remove'], ['remove esse email da caixa de entrada', 'email-remove'],
    ['Você consegue me mostrar quais são os comandos que eu tenho aqui no Jarvis?', 'help'], ['cadê os comandos', 'help'],
    ['roda o comando UX', 'ux'], ['Jarvis, rode o comando check', 'check'], ['faz o commit', 'commit'],
    ['leia o read me', 'project-readme'], ['gerar readme', 'docs-readme'],
    // os antigos continuam
    ['analisar meus e-mails', 'email-clean'], ['status do projeto', 'status'], ['minhas tarefas', 'jira-list-mine'],
  ])('%s → %s', (said, intent) => expect(matcher.matchIntent(said).intent).toBe(intent));

  const speakTo = async (text, extra) => {
    const speak = jest.fn(async () => true);
    const openWindow = jest.fn(() => ({ ok: true }));
    const interpret = jest.fn();
    await h.handleText(text, { execute: true, hasTerminal: false, projects, speak, openWindow, interpret, show: async () => true, focus: async () => null, ...extra });
    return { said: speak.mock.calls.map((c) => c[0]).join(' '), openWindow, interpret };
  };

  test('lista de comandos: resposta curta e a tela abre no painel', async () => {
    const show = jest.fn(async () => true);
    const { said } = await speakTo('quais são os comandos', { show });
    expect(show).toHaveBeenCalledWith({ tela: 'comandos' });
    expect(said.length).toBeLessThan(120);
    expect((await speakTo('quais são os comandos', { show: async () => false })).said).toMatch(/abre o painel/);
  });

  test('e-mails: lê os importantes sem passar pela IA', async () => {
    const emails = async () => ({ total: 9, contagem: { importante: 2 }, importantes: [{ de: 'Banco', assunto: 'Fatura' }, { de: 'Ana', assunto: 'Reunião' }] });
    const { said, interpret } = await speakTo('quais e-mails eu tenho?', { emails });
    expect(said).toMatch(/9 e-mails não lidos.*2 parecem importantes.*Banco: Fatura; Ana: Reunião/);
    expect(interpret).not.toHaveBeenCalled();
  });

  test('"tira esse e-mail" só abre a janela de confirmação, e só com um e-mail aberto', async () => {
    const none = await speakTo('tira esse e-mail da entrada');
    expect(none.openWindow).not.toHaveBeenCalled();
    expect(none.said).toMatch(/Abra ele no painel/);
    const { openWindow } = await speakTo('tira esse e-mail da entrada', { focus: async () => 7 });
    expect(openWindow.mock.calls[0][0]).toEqual(['email', 'quarentena', '--mensagem', '7', '--confirmar']);
  });

  test('README é lido do arquivo, não inventado pela IA', async () => {
    const dir = path.join(home, 'loja');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'README.md'), '# Loja\n\n![selo](x.png)\n\nVende **canecas** pela [internet](https://x.y).\n\n```\ncodigo\n```\n');
    const { said, interpret } = await speakTo('leia o readme do projeto Loja', { projects: [{ name: 'loja', path: dir }] });
    expect(said).toContain('Vende canecas pela internet.');
    expect(said).not.toMatch(/codigo|selo/);
    expect(interpret).not.toHaveBeenCalled();
  });
});
