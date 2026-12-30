import { jest } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let home; let v; let handlers; let requests; let base; let novo; let agent; let agenda; let files; let system;
const old = process.env.JARVIS_DEV_DIR;
beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-base-'));
  process.env.JARVIS_DEV_DIR = home;
  v = await import('../../src/pc/volume.js');
  handlers = await import('../../src/voice/handlers.js');
  requests = await import('../../src/pc/requests.js');
  base = await import('../../src/workspace/personal-context.js');
  novo = await import('../../src/workspace/new-project.js');
  agent = await import('../../src/workspace/agent.js');
  agenda = await import('../../src/pc/calendar.js');
  files = await import('../../src/pc/files.js');
  system = await import('../../src/pc/system.js');
});
afterAll(() => {
  if (old === undefined) delete process.env.JARVIS_DEV_DIR; else process.env.JARVIS_DEV_DIR = old;
  fs.rmSync(home, { recursive: true, force: true });
});
beforeEach(() => { v.forgetVolume(); requests.rememberOpen(null, 0); jest.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => jest.restoreAllMocks());

/** Um computador de mentira, com volume de verdade. */
function computador(nivel = 50) {
  const pc = { nivel, abertos: [], windows: true, listApps: async () => [{ nome: 'WhatsApp', appId: 'w' }], launchApp: async (a) => { pc.abertos.push(a.nome); return true; }, findFolder: () => null,
    volume: async ({ valor, soma } = {}) => { const antes = pc.nivel; pc.nivel = Math.max(0, Math.min(100, valor ?? antes + (soma ?? 0))); return { antes, agora: pc.nivel, mudo: false }; } };
  const falas = []; const pediuAoCelular = [];
  const say = (texto, extra = {}) => handlers.handleText(texto, { execute: true, hasTerminal: false, projects: [], focus: async () => null, speak: async (t) => { falas.push(t); }, toPhone: async (p) => { pediuAoCelular.push(p); return `Abri ${p.alvo} no celular.`; }, pc, interpret: async () => ({ answer: 'IA' }), ...extra });
  return { pc, falas, say, pediuAoCelular };
}

describe('a conversa real sobre volume', () => {
  test('responde quanto está, e "só 5" soma 5', async () => {
    const { pc, falas, say } = computador(50);
    await say('Sim, eu quero que você aumente o volume. Me fala quanto tá o volume do computador, que aí eu falo quanto eu quero que aumente.');
    expect(pc.nivel).toBe(50);
    expect(falas.at(-1)).toBe('O volume está em 50. Quanto você quer aumentar?');
    await say('Eu quero que você aumente só 5.');
    expect(pc.nivel).toBe(55);
    expect(falas.at(-1)).toBe('Aumentei de 50 para 55.');
  });

  test('só o número também vale, e dá para corrigir', async () => {
    const { pc, say } = computador(50);
    await say('aumenta o volume, me fala quanto tá');
    await say('cinco');
    expect(pc.nivel).toBe(55);
    await say('abaixa 20');
    expect(pc.nivel).toBe(35);
    await say('Não, estava com 50, então eu queria que tivesse ido para 55.');
    expect(pc.nivel).toBe(55);
  });

  test('número solto fora do assunto não mexe em nada', () => {
    expect(v.volumeRequest('cinco')).toBeNull();
    expect(v.volumeRequest('aumenta 5')).toBeNull();
    v.rememberVolume('mais');
    expect(v.volumeRequest('me lembra em 5 minutos')).toBeNull();
    expect(v.volumeRequest('abre a tarefa 55')).toBeNull();
  });

  test('no limite, diz que já está nele', async () => {
    const { falas, say } = computador(100);
    await say('aumenta o volume');
    expect(falas.at(-1)).toBe('O volume já está no máximo.');
  });
});

describe('no computador ou no celular', () => {
  test('sem falar em celular, abre no PC; a IA não acrescenta', async () => {
    const { pc, say, pediuAoCelular } = computador();
    await say('Tá, você consegue agora abrir o WhatsApp pra mim?');
    await say('deixa aquele negócio de conversar com o povo aberto', { interpret: async () => ({ steps: ['abre o WhatsApp no celular'] }) });
    expect(pc.abertos).toEqual(['WhatsApp', 'WhatsApp']);
    expect(pediuAoCelular).toEqual([]);
  });

  test('"não, eu quero abrir no PC" e "não, no celular" corrigem o último', async () => {
    const { pc, say, pediuAoCelular } = computador();
    await say('abre o WhatsApp no celular');
    expect(pediuAoCelular).toEqual([{ acao: 'abrir', alvo: 'whatsapp' }]);
    await say('Não, eu quero abrir no PC.');
    expect(pc.abertos).toEqual(['WhatsApp']);
    await say('não, no celular');
    expect(pediuAoCelular).toHaveLength(2);
  });
});

test('frase longa sobre outra coisa não vira lista do Jira, mesmo que a IA escolha', async () => {
  const run = jest.fn(async () => ({ code: 0, lines: [] }));
  const { say } = computador();
  await say('olha só eu fiz muita coisa na vida e tudo que eu já trabalhei está guardado em um caderno azul bem velho', { run, interpret: async () => ({ match: { intent: 'jira-list-mine', argv: ['jira', 'list', 'mine'], matchedBy: 'ai' } }) });
  expect(run).not.toHaveBeenCalled();
});

test('dois arquivos em uma frase: procura cada um e conta dos dois', async () => {
  const search = async ({ palavras }) => (palavras.length === 1 ? [{ nome: 'contexto.md', caminho: 'C:\\d\\contexto.md' }] : []);
  const r = files.fileRequest('procura no PC dois arquivos, um chamado contexto e outro é contexto mobile');
  expect(r.nomes).toEqual([['contexto'], ['contexto', 'mobile']]);
  expect(await files.runFile(r, { search, run: async () => true, windows: true })).toMatch(/Achei.*contexto\.md.*Não achei arquivo com contexto mobile/);
});

test('print para o WhatsApp: copia o último, abre e diz que o envio é da pessoa', async () => {
  const copy = jest.fn(); const openWhatsApp = jest.fn(async () => true); const shot = jest.fn();
  const deps = { windows: true, copy, openWhatsApp, shot, lastShot: () => 'a.jpg' };
  const { fala } = await system.runSystem(system.systemRequest('consegue enviar essa imagem pra mim no WhatsApp?'), deps);
  expect(copy).toHaveBeenCalledWith('a.jpg');
  expect(shot).not.toHaveBeenCalled();
  expect(fala).toMatch(/Control V.*O envio fica com você/);
  expect((await system.runSystem({ acao: 'print-whatsapp', valor: 'ultimo' }, { ...deps, lastShot: () => null })).fala).toMatch(/Ainda não tirei/);
});

describe('calendário', () => {
  const HOJE = new Date(2026, 11, 24, 17).getTime();
  const pedido = (t) => agenda.calendarRequest(t, HOJE);
  test('pergunta, salva e só diz que salvou quando salvou', async () => {
    const r = pedido('Você consegue acessar o meu calendário e me falar e acrescentar lá no calendário um lembrete que no dia 25 é Natal?');
    const save = jest.fn(async () => ({ estado: 'ok' }));
    const remember = jest.fn();
    expect(await agenda.runCalendar(r, { save, remember })).toEqual({ pergunta: expect.stringMatching(/^Coloco Natal na sua agenda, .*25 de dezembro, sem horário\?$/) });
    expect(save).not.toHaveBeenCalled();
    expect(await agenda.runCalendar(r, { save, remember, confirmed: true })).toMatch(/^Salvei na sua agenda: Natal/);
    const url = new URL(save.mock.calls[0][0]);
    expect(url.host).toBe('calendar.google.com');
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ text: 'Natal', dates: '20261225/20261226' });
    remember.mockClear();
    expect(await agenda.runCalendar(r, { save: async () => ({ estado: 'sem-conta' }), remember, confirmed: true })).toMatch(/Nenhum navegador/);
    expect(remember).not.toHaveBeenCalled();
    expect(await agenda.runCalendar({ acao: 'ligar' }, { connect: async () => false, linked: () => true, open: jest.fn() })).toMatch(/já está ligada/);
  });
  test.each([
    ['coloca no calendário reunião com o Caio amanhã às 15 horas', 'Reunião com o Caio', '25/12/2026 15'],
    ['marca na minha agenda dentista dia 3 de março', 'Dentista', '03/03/2027 0'],
    ['agenda uma reunião para segunda às 10', 'Reunião', '28/12/2026 10'],
  ])('%s', (frase, titulo, quando) => {
    const r = pedido(frase); const d = new Date(r.inicio);
    expect([r.titulo, `${d.toLocaleDateString('pt-BR')} ${d.getHours()}`]).toEqual([titulo, quando]);
  });
});

describe('base de contexto', () => {
  test('entra na tarefa do agente, sem segredos; a de mobile só em projeto de celular', async () => {
    const from = path.join(home, 'origem'); fs.mkdirSync(from);
    fs.writeFileSync(path.join(from, 'contexto.md'), `Uso Next.js. Chave ${'ghp_'}abcdefghijklmnopqrstuvwxyz0123456789`);
    fs.writeFileSync(path.join(from, 'contexto-mobile.md'), 'Uso Expo.');
    expect(base.addContext(path.join(from, 'contexto.md'))).toEqual({ nome: 'contexto.md', trocado: false });
    base.addContext(path.join(from, 'contexto-mobile.md'));
    base.addNote('prefiro TypeScript');
    const brief = async (goal) => { const t = await agent.prepareTask({ project: { name: 'x', path: home }, goal, mode: 'planejar' }); expect(t.args.join(' ')).not.toContain('Next.js'); return fs.readFileSync(t.brief, 'utf-8'); };
    const web = await brief('Criar um site de bolos');
    expect(web).toMatch(/Base de contexto[\s\S]*- Prefiro TypeScript[\s\S]*Uso Next\.js/);
    expect(web).not.toMatch(/ghp_abc|Expo/);
    expect(await brief('Criar um aplicativo de treino')).toContain('Uso Expo.');
  });

  test('recusa o que não é texto e guarda a versão anterior ao trocar', () => {
    const f = path.join(home, 'foto.png'); fs.writeFileSync(f, 'x');
    expect(() => base.addContext(f)).toThrow(/\.md ou \.txt/);
    expect(() => base.addContext(path.join(home, 'nada.md'))).toThrow('Não achei');
    const novoTexto = path.join(home, 'contexto.md'); fs.writeFileSync(novoTexto, 'versão dois');
    expect(base.addContext(novoTexto).trocado).toBe(true);
    expect(fs.readFileSync(path.join(base.contextDir(), 'contexto.md.anterior'), 'utf-8')).toContain('Next.js');
    expect(base.listContext().map((x) => x.nome)).toEqual(['anotacoes.md', 'contexto-mobile.md', 'contexto.md']);
  });
});

describe('projeto novo', () => {
  test('pergunta antes; com o sim cria a pasta e abre o agente planejando', async () => {
    const root = fs.mkdtempSync(path.join(home, 'projetos-'));
    const git = jest.fn(async () => ''); const openWindow = jest.fn(() => ({ ok: true }));
    const { say, falas } = computador();
    const opts = { openWindow, local: { projeto: { root, git } } };
    const r = await say('Jarvis, eu quero criar um projeto que controla os meus gastos do mês', opts);
    expect(r.action).toBe('confirm');
    expect(r.question).toMatch(/Crio a pasta controla-gastos-mes.*vão para a IA/);
    expect(fs.readdirSync(root)).toEqual([]);
    await say('sim', { ...opts, confirmed: r.match });
    expect(fs.readdirSync(root)).toEqual(['controla-gastos-mes']);
    expect(git).toHaveBeenCalledWith(path.join(root, 'controla-gastos-mes'), ['init', '-b', 'main']);
    expect(openWindow.mock.calls[0][0].slice(0, 2)).toEqual(['agente', '--pedido']);
    expect(openWindow.mock.calls[0][0].join(' ')).not.toContain('gastos do mês');
    expect(falas.at(-1)).toMatch(/plano antes de escrever/);
  });

  test('nome dito vira só um nome de pasta, e pasta existente não é usada', async () => {
    const root = fs.mkdtempSync(path.join(home, 'projetos-'));
    const r = novo.newProjectRequest('cria um projeto chamado ../../Windows que faça os pedidos dos clientes');
    expect(r.nome).toMatch(/^[a-z0-9-]+$/);
    fs.mkdirSync(path.join(root, 'loja'));
    expect((await novo.runNewProject({ acao: 'criar', nome: 'loja', objetivo: 'x' }, { root })).pergunta).toContain('pasta loja-2');
  });
});
