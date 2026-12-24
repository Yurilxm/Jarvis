import { describe, test, expect, jest, beforeAll, afterAll } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let home;
let assistant;
let handlers;
let session;
const oldDir = process.env.JARVIS_DEV_DIR;

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-ia-'));
  process.env.JARVIS_DEV_DIR = home;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  assistant = await import('../../src/voice/assistant.js');
  handlers = await import('../../src/voice/handlers.js');
  session = await import('../../src/voice/session.js');
});
afterAll(() => {
  if (oldDir === undefined) delete process.env.JARVIS_DEV_DIR;
  else process.env.JARVIS_DEV_DIR = oldDir;
  fs.rmSync(home, { recursive: true, force: true });
  jest.restoreAllMocks();
});

const parse = (o, opts) => assistant.parseAssistantReply(JSON.stringify(o), opts);

describe('o que sai do computador', () => {
  test('só a frase atual e o catálogo, sem segredos', async () => {
    const generate = jest.fn(async () => '{"tipo":"nada"}');
    await assistant.interpretWithAI('minha chave é ghp_abcdefghijklmnopqrstuvwxyz0123456789 guarda aí', { projectKey: 'SIGILO', generate });
    const [parts, opts] = generate.mock.calls[0];
    expect(parts).toHaveLength(1);
    expect(Object.keys(parts[0])).toEqual(['text']); // nada de inlineData (áudio)
    expect(parts[0].text).toContain('minha chave');
    expect(parts[0].text).not.toContain('ghp_abcdef');
    expect(parts[0].text).not.toContain('SIGILO');
    expect(opts).toMatchObject({ retries: 1, generationConfig: { responseMimeType: 'application/json' } });
  });
});

describe('resposta da IA', () => {
  test('comando do catálogo vira ação', () => {
    expect(parse({ tipo: 'comando', comando: 'jira-view', argumento: '71' }, { projectKey: 'SDG' }).match)
      .toMatchObject({ intent: 'jira-view', argv: ['jira', 'view', 'SDG-71'], matchedBy: 'ai' });
    expect(parse({ tipo: 'comando', comando: 'jira-list-of', argumento: 'João Exemplo' }).match.argv).toEqual(['jira', 'list', 'of', 'João Exemplo']);
    expect(parse({ tipo: 'pesquisa', texto: 'cotação do dólar' }).match.argv).toEqual(['__search__', 'cotação do dólar']);
  });

  test.each([
    ['texto solto'], ['null'], ['{"tipo":"comando","comando":"rm -rf"}'], ['{"tipo":"comando","comando":"__proto__"}'],
    ['{"tipo":"nada"}'], ['{"tipo":"resposta","texto":""}'],
  ])('%s é recusado', (raw) => expect(assistant.parseAssistantReply(raw)).toBeNull());

  test('argumento estranho vira pergunta, nunca opção de linha de comando', () => {
    for (const argumento of ['--force', '71; rm', '', undefined]) {
      expect(parse({ tipo: 'comando', comando: 'pr-merge', argumento })).toEqual({ answer: 'Qual é o número da PR?' });
    }
    expect(parse({ tipo: 'comando', comando: 'jira-list-of', argumento: '--all' })).toEqual({ answer: 'De quem?' });
    expect(parse({ tipo: 'comando', comando: 'jira-view', argumento: '7' })).toHaveProperty('answer'); // sem projeto
  });
});

describe('execução', () => {
  const run = () => jest.fn(async () => ({ code: 0, lines: ['ok'], cancelled: false }));
  const handle = async (text, reply, extra = {}) => {
    const spoken = [];
    const opts = { execute: true, hasTerminal: false, speak: async (t) => spoken.push(t), interpret: jest.fn(async () => reply), run: run(), openWindow: jest.fn(() => ({ ok: true, message: '' })), ...extra };
    return { result: await handlers.handleText(text, opts), spoken, ...opts };
  };
  const ai = (o) => parse(o, { projectKey: 'SDG' });

  test('frase pronta não consulta a IA', async () => {
    const r = await handle('status do projeto', null);
    expect(r.interpret).not.toHaveBeenCalled();
    expect(r.run).toHaveBeenCalled();
  });

  test('leitura escolhida pela IA roda direto', async () => {
    const r = await handle('será que mexi em alguma coisa por aqui', ai({ tipo: 'comando', comando: 'status' }));
    expect(r.run.mock.calls[0][0]).toEqual(['status']);
  });

  test('toda ação que altera algo só pergunta, sem executar', async () => {
    const { SIMPLE_INTENTS, ARG_INTENTS, PR_INTENTS } = await import('../../src/voice/intents.js');
    const changing = [...SIMPLE_INTENTS, ...ARG_INTENTS, ...PR_INTENTS].filter((i) => i.window).map((i) => i.id)
      .concat('pull', 'history-sync', 'add-project', 'report', 'context', 'copy-last', 'review', 'analyze');
    for (const comando of changing) {
      const r = await handle('faz aquele negócio lá', ai({ tipo: 'comando', comando, argumento: '12' }));
      expect([comando, r.result.action]).toEqual([comando, 'confirm']);
      expect(r.run).not.toHaveBeenCalled();
      expect(r.openWindow).not.toHaveBeenCalled();
    }
  });

  test('git pull pergunta mesmo com frase pronta, e roda depois do sim', async () => {
    const r = await handle('atualizar repositório', null);
    expect(r.result).toMatchObject({ action: 'confirm', intent: 'pull' });
    const yes = await handle('pode', null, { confirmed: r.result.match });
    expect(yes.run.mock.calls[0][0]).toEqual(['pull']);
  });

  test('conversa é falada; sem ajuda da IA, admite que não entendeu', async () => {
    const r = await handle('me conta uma curiosidade', { answer: 'Polvos têm três corações.' });
    expect(r.spoken).toEqual(['Polvos têm três corações.']);
    expect((await handle('blá blá qualquer coisa', null)).result.action).toBe('unknown');
  });

  test('aiFallback: false desliga', async () => {
    fs.writeFileSync(path.join(home, 'voice.json'), '{"aiFallback":false}');
    const r = await handle('me conta uma curiosidade', { answer: 'x' });
    fs.rmSync(path.join(home, 'voice.json'));
    expect(r.interpret).not.toHaveBeenCalled();
  });
});

test('modelo rápido fora do ar: tenta o principal; os dois fora: diz que falhou', async () => {
  const generate = jest.fn(async (_p, { model }) => {
    if (/lite/.test(model)) throw Object.assign(new Error('sobrecarga'), { status: 503 });
    return '{"tipo":"resposta","texto":"Oi!"}';
  });
  expect(await assistant.interpretWithAI('oi tudo bem', { generate })).toEqual({ answer: 'Oi!' });
  expect(await assistant.interpretWithAI('oi tudo bem', { generate: async () => { throw new Error('sem rede'); } })).toEqual({ error: 'sem rede' });
});

test('cota esgotada: avisa uma vez e para de insistir', async () => {
  const generate = jest.fn(async () => { throw Object.assign(new Error('cota'), { status: 429 }); });
  expect((await assistant.interpretWithAI('oi tudo bem', { generate })).answer).toMatch(/limite de uso/);
  expect(await assistant.interpretWithAI('oi tudo bem', { generate })).toHaveProperty('error');
  expect(generate).toHaveBeenCalledTimes(2); // um por modelo
});

test.each([
  ['Sim.', true], ['Pode fazer.', true], ['Confirmo', true],
  ['Não.', false], ['Pode não', false], ['Isso não', false], ['Cancela', false],
  ['lista as branches', null], ['pode ser que amanhã eu queira fazer isso', null], ['hum', null],
])('confirmação: %s → %s', (text, expected) => expect(session.parseConfirmation(text)).toBe(expected));
