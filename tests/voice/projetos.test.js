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

const projects = ['backend-login', 'Chess-coach', 'Bellatrix_Pipeline', 'Bellatrix_robot', 'jarvis', 'Nano', 'Nick_site', 'topx', 'Veto', 'Visao'].map((name) => ({ name, path: `/p/${name}` }));

describe('nome do projeto na fala', () => {
  test.each([
    ['Roda o comando UX no projeto "Chess coach", por favor.', 'Chess-coach', 'Roda o comando UX, por favor.'],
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

  test('nome desconhecido em minúsculas também não roda no projeto atual', () => {
    expect(m.findMention('roda o ux no projeto fulano', projects).unknown).toBe('fulano');
    for (const t of ['roda o ux no projeto atual', 'roda o ux no projeto por favor', 'o que mudou no projeto hoje']) expect(m.findMention(t, projects).unknown).toBeUndefined();
  });

  test('a dica do Whisper leva os nomes como se fala', () => {
    expect(m.projectsHint(projects)).toContain('Nick site');
    expect(m.projectsHint([])).toBe('');
  });
});

describe('frases do dia a dia', () => {
  test('todo comando entende os jeitos naturais de pedir', async () => {
    const { FRASES } = await import('./frases-naturais.js');
    const { SIMPLE_INTENTS } = await import('../../src/voice/intents.js');
    const wrong = Object.entries(FRASES).flatMap(([id, list]) => list.map((t) => [t, id, matcher.matchIntent(t, { projectKey: 'SDG' })])).filter(([, id, r]) => r.intent !== id || r.matchedBy === 'keyword');
    expect(wrong.map(([t, id, r]) => `${t} → ${r.intent}, e não ${id}`)).toEqual([]);
    expect(SIMPLE_INTENTS.map((i) => i.id).filter((id) => !FRASES[id] && id !== 'jira-list-all' && id !== 'review-staged')).toEqual([]);
  });

  test('conversa real sobre o README: mostra em vez de prometer', async () => {
    const dir = fs.mkdtempSync(path.join(home, 'nick-'));
    fs.writeFileSync(path.join(dir, 'README.md'), '# Loja\n\nVende canecas.\n');
    const list = [{ name: 'Nick_site', path: dir }, { name: 'jarvis', path: home }];
    const said = [];
    const show = jest.fn(async () => true);
    const interpret = jest.fn(async () => ({ answer: 'Entendido.' }));
    const go = (t) => h.handleText(t, { execute: true, hasTerminal: false, projects: list, cwd: home, speak: async (s) => { said.push(s); }, show, interpret });
    h.forgetTopic();
    for (const t of ['Qual é o regime lá do Nick site?', 'Regime não, quis dizer Read Me.', 'Não precisa ler pra mim não. Só quero que você coloque ele aqui pra eu ler aqui no terminal mesmo.', 'Coloca aqui pra eu ler no nosso chat. Eu ainda não estou vendo ele.']) {
      show.mockClear();
      expect([t, (await go(t)).intent]).toEqual([t, 'project-readme']);
      expect(show).toHaveBeenCalledWith({ tela: 'readme', nome: 'Nick_site' });
    }
    expect(interpret).not.toHaveBeenCalled();
    await go('lê o readme do Nick site');
    expect(said.at(-1)).toContain('Vende canecas');
    show.mockResolvedValue(false);
    await go('mostra o readme do Nick site');
    expect(said.at(-1)).toContain('painel está fechado');
    // sem assunto recente, "coloca aqui" não vira README
    h.forgetTopic();
    expect((await go('coloca isso aqui na tela')).intent).toBe('ai-answer');
  });

  test('abrir e fechar programas; falha é dita', async () => {
    const { systemAction } = await import('../../src/voice/system.js');
    const deps = { mailRunning: () => false, openMail: () => true, closeMail: async () => true, startAI: async () => 'iniciado', stopAI: async () => false, aiStatus: async () => ({ online: true }), closePanel: async () => true };
    expect(await systemAction('thunderbird-open', deps)).toEqual({ ok: true, speech: 'Abri o Thunderbird.' });
    expect((await systemAction('thunderbird-close', deps)).speech).toContain('já estava fechado');
    expect(await systemAction('thunderbird-close', { ...deps, mailRunning: () => true, closeMail: async () => false })).toMatchObject({ ok: false });
    expect((await systemAction('ai-start', deps)).speech).toContain('Liguei');
    expect(await systemAction('ai-stop', deps)).toMatchObject({ ok: false, speech: expect.stringContaining('não foi iniciado por mim') });
    expect((await systemAction('painel-close', deps)).ok).toBe(true);
  });

  test('"Jarvis" abre só o que está fechado, e uma falha não impede o resto', async () => {
    const { openTogether, openTogetherInBackground } = await import('../../src/painel/together.js');
    const off = { mail: () => false, openMail: () => true, useAI: () => true, startAI: async () => 'iniciado', panel: async () => null, windows: async () => null, open: async () => ({ opened: true }) };
    expect((await openTogether(off)).sort()).toEqual(['ia', 'painel', 'thunderbird']);
    expect(await openTogether({ ...off, mail: () => true, startAI: async () => { throw new Error('x'); }, panel: async () => ({}), windows: async () => 1 })).toEqual([]);
    expect(await openTogether({ ...off, mail: () => true, useAI: () => false, panel: async () => ({}), windows: async () => 0 })).toEqual(['painel']);
    const run = jest.fn(() => ({ once() {}, unref() {} }));
    expect(openTogetherInBackground({ cfg: { autoOpen: false }, run, now: 1e12 })).toBe(false);
    expect(openTogetherInBackground({ run, now: 1e12 })).toBe(true);
    expect(openTogetherInBackground({ run, now: 1e12 + 5000 })).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
  });

  test('a IA não promete o que não faz', async () => {
    const { parseAssistantReply, NO_ACTION } = await import('../../src/voice/assistant.js');
    const reply = (texto) => parseAssistantReply(JSON.stringify({ tipo: 'resposta', comando: '', argumento: '', texto })).answer;
    for (const t of ['Entendido. Vou gerar o resumo do README do projeto atual para você ler no terminal.', 'Já estou abrindo.', 'Pronto, copiei para você.']) expect(reply(t)).toBe(NO_ACTION);
    for (const t of ['O céu é azul por causa da atmosfera.', 'Posso ler o README se você pedir.', 'Vou bem, e você?']) expect(reply(t)).toBe(t);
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
