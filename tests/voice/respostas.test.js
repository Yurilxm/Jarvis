import { describe, test, expect, jest, beforeAll, afterAll } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SIMPLE_INTENTS } from '../../src/voice/intents.js';

let home;
let handlers;
let matcher;
let summaries;
const oldDir = process.env.JARVIS_DEV_DIR;

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-voz-teste-'));
  process.env.JARVIS_DEV_DIR = home;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  handlers = await import('../../src/voice/handlers.js');
  matcher = await import('../../src/voice/intentMatcher.js');
  summaries = await import('../../src/voice/tts-summaries.js');
});
afterAll(() => {
  if (oldDir === undefined) delete process.env.JARVIS_DEV_DIR;
  else process.env.JARVIS_DEV_DIR = oldDir;
  fs.rmSync(home, { recursive: true, force: true });
  jest.restoreAllMocks();
});

const result = (over = {}) => ({ code: 0, lines: ['ok'], cancelled: false, timedOut: false, error: null, ...over });
async function say(text, { res = result(), ...opts } = {}) {
  const spoken = [];
  const run = jest.fn(async () => res);
  const openWindow = jest.fn(() => ({ ok: true, message: 'aberta' }));
  const options = {
    execute: true, hasTerminal: false, cwd: home, interpret: async () => null,
    speak: async (t) => { spoken.push(t); }, run, openWindow,
    // Nunca o de verdade: abriria e fecharia programas de quem roda os testes
    system: async (id) => ({ ok: true, speech: `feito: ${id}` }), show: async () => true, focus: async () => null, emails: async () => ({ total: 0 }),
    mail: { load: () => [], byUid: () => null, installed: () => 'ativa' }, ...opts,
  };
  let out = await handlers.handleText(text, options);
  if (out.action === 'confirm') out = await handlers.handleText(text, { ...options, confirmed: out.match });
  return { out, spoken, run, openWindow };
}

describe('todo comando do catálogo responde por voz', () => {
  const load = async () => (await import('../../src/voice/intents.js')).SIMPLE_INTENTS;

  const silent = new Set(['cancel', 'pause', 'quiet']); // a sessão responde por eles
  // Um teste por comando: juntos em um só, estouravam o prazo com o computador ocupado
  test.each(SIMPLE_INTENTS.filter((i) => !silent.has(i.id)).map((i) => [i.id, i]))('%s: sucesso, erro e saída vazia sempre geram fala', async (id, intent) => {
    for (const res of [result(), result({ lines: [] }), result({ code: 1, lines: [] })]) {
      const { spoken } = await say(intent.phrases[0], { res });
      expect({ id, falou: spoken.length > 0 && spoken.every((s) => s.trim()) }).toEqual({ id, falou: true });
    }
  }, 20000);

  test('cada frase leva ao próprio intent, sem duplicatas', async () => {
    const seen = new Map();
    for (const intent of await load()) {
      for (const phrase of intent.phrases) {
        expect([phrase, seen.get(phrase)]).toEqual([phrase, undefined]);
        seen.set(phrase, intent.id);
        expect([phrase, matcher.matchIntent(phrase).intent]).toEqual([phrase, intent.id]);
      }
    }
  });

  test('comandos que alteram algo abrem janela, nunca rodam às cegas', async () => {
    for (const phrase of ['faz o commit', 'desfazer commit', 'fazer merge', 'aprovar pr 5', 'mover SDG-71', 'criar task']) {
      const { run, openWindow, spoken } = await say(phrase);
      expect([phrase, run.mock.calls.length, openWindow.mock.calls.length]).toEqual([phrase, 0, 1]);
      expect(spoken.join()).toMatch(/janela/);
    }
  });
});

describe('execução', () => {
  test('erro do comando é falado com o motivo', async () => {
    const { out, spoken } = await say('status', { res: result({ code: 1, lines: ['✖  JIRA_TOKEN não configurado.'] }) });
    expect(out.action).toBe('error');
    expect(spoken.at(-1)).toMatch(/JIRA_TOKEN não configurado/);
  });

  test('comando lento avisa antes da resposta', async () => {
    const { spoken } = await say('status', {
      slowNoticeMs: 5,
      run: () => new Promise((r) => setTimeout(() => r(result()), 50)),
    });
    expect(spoken[0]).toMatch(/instante/);
    expect(spoken).toHaveLength(2);
  });

  test('cancelado não fala duas vezes: a sessão avisa', async () => {
    const { out, spoken } = await say('status', { res: result({ cancelled: true, code: null }) });
    expect(out.action).toBe('cancelled');
    expect(spoken).toEqual([]);
  });

  test('lista curta é lida; longa devolve os itens', async () => {
    const lines = (n) => Array.from({ length: n }, (_, i) => `│  SDG-${i + 1}  Tarefa ${i + 1}  │`);
    const short = await say('minhas tarefas', { res: result({ lines: lines(2) }) });
    expect(short.spoken[0]).toMatch(/2 tarefas.*SDG-1: Tarefa 1/);
    const long = await say('minhas tarefas', { res: result({ lines: lines(9) }) });
    expect(long.out.items).toHaveLength(9);
  });

  test('frase desconhecida x ruído', async () => {
    expect((await say('trocar a lâmpada da sala')).out.action).toBe('unknown');
    expect((await say('hum')).out.action).toBe('none');
  });
});

describe('casamento', () => {
  test.each([
    ['comparar versões do projeto', null],
    ['vamos sair para almoçar', null],
    ['eu acho que sim', null],
    ['para', 'cancel'],
    ['Jarbas, status', 'status'],
    ['Jarvis, tá aí?', 'presence'],
    ['Jarvis, preciso de você', 'presence'],
    ['pausa por 30 minutos', 'pause'],
    ['status da task 12', 'jira-view'],
    ['tarefas do Fellipe Prado', 'jira-list-of'],
  ])('%s → %s', (text, intent) => {
    expect(matcher.matchIntent(text, { projectKey: 'SDG' }).intent ?? null).toBe(intent);
  });

  test('chave falada', () => {
    expect(matcher.extractJiraKey('ver a task 71', 'SDG')).toBe('SDG-71');
    expect(matcher.extractJiraKey('ver S.D.G. 71', 'SDG')).toBe('SDG-71');
    expect(matcher.extractJiraKey('ver a task 71')).toBeNull();
  });
});

test('describeResult nunca devolve vazio', () => {
  for (const r of [{ timedOut: true }, { error: new Error('x') }, { cancelled: true }, { code: 3 }, {}]) {
    expect(summaries.describeResult({ intent: 'nada' }, result({ lines: [], ...r })).speech).toBeTruthy();
  }
});

describe('erros de transcrição', () => {
  test.each([
    ['Mas essas não são as minhas ixar.', 'jira-list-mine'], ['Jarvis. Conselar.', 'cancel'], ['Ja, desligar.', 'cancel'],
    ['Quais são as minhas eixas?', 'jira-list-mine'], ['Listar as brancas.', 'branch-list'],
    ['as paredes brancas da casa', null], ['os eixos do carro', null], ['comparar preços', null], ['vou comprar pão', null],
    ['Tem Caio, tem Felipe, não é Yuri que está ali.', null],
  ])('%s → %s', (text, intent) => expect(matcher.matchIntent(text, { projectKey: 'SDG' }).intent).toBe(intent));
});

describe('pesquisa e área de transferência', () => {
  const match = (t) => matcher.matchIntent(t, { projectKey: 'SDG' });
  test.each([
    ['Você consegue pesquisar algo no Google para mim? Qual é a temperatura de hoje?', 'web-search', 'Qual é a temperatura de hoje'],
    ['Jarvis, pesquisa receita de bolo no Google', 'web-search', 'receita de bolo'],
    ['Já tá copiado na área de transferência?', 'copy-last', undefined],
    ['Quantos e-mails eu tenho?', 'email-list', undefined],
    ['Qual a cotação do dólar hoje?', null, undefined],
  ])('%s → %s', (text, intent, arg) => {
    expect(match(text).intent).toBe(intent);
    expect(match(text).arg).toBe(arg);
  });

  test('tarefa sobre clima não vira pesquisa', () => {
    expect(match('relatório da task 14 do clima').intent).toBe('report');
  });

  test('a pesquisa vai codificada no endereço', async () => {
    const open = jest.fn(async () => true);
    const spoken = [];
    await handlers.executeIntent(match('pesquisa bolo & café no Google'), { speak: async (t) => spoken.push(t), open });
    expect(open).toHaveBeenCalledWith('https://www.google.com/search?q=bolo%20%26%20caf%C3%A9');
    expect(spoken).toEqual(['Abri a pesquisa no navegador.']);
  });

  test('copia o último arquivo gerado, e diz quando não há', async () => {
    const spoken = [];
    const copy = jest.fn(async () => {});
    const speak = async (t) => { spoken.push(t); };
    await handlers.executeIntent(match('já tá copiado na área de transferência'), { speak, copy });
    expect(copy).not.toHaveBeenCalled();
    const file = path.join(os.tmpdir(), `jarvis-${process.pid}`, 'CONTEXT.md');
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'conteúdo');
    await handlers.executeIntent(match('gera o contexto do projeto'), { speak, run: async () => ({ code: 0, lines: [`✔ CONTEXT.md salvo em ${file}`] }) });
    await handlers.executeIntent(match('já copiou ele na área de transferência?'), { speak, copy });
    fs.rmSync(path.dirname(file), { recursive: true });
    expect(copy).toHaveBeenCalledWith('conteúdo');
    expect(spoken[0]).toMatch(/Ainda não gerei/);
    expect(spoken.at(-1)).toBe('Copiei agora o contexto do projeto. É só colar.');
  });
});
