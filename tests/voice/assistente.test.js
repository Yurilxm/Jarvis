import { describe, test, expect, jest, beforeAll, afterAll, afterEach } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let home;
let assistant;
let providers;
let handlers;
let session;
const oldDir = process.env.JARVIS_DEV_DIR;

beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-ia-'));
  process.env.JARVIS_DEV_DIR = home;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  assistant = await import('../../src/voice/assistant.js');
  providers = await import('../../src/voice/assistant-providers.js');
  handlers = await import('../../src/voice/handlers.js');
  session = await import('../../src/voice/session.js');
});
afterAll(() => {
  if (oldDir === undefined) delete process.env.JARVIS_DEV_DIR;
  else process.env.JARVIS_DEV_DIR = oldDir;
  fs.rmSync(home, { recursive: true, force: true });
  jest.restoreAllMocks();
});

afterEach(() => { assistant.forgetTurns(); providers.resetProviders(); });
const fake = (generate, id = 'fake') => [{ id, label: id, generate }];
const parse = (o, opts) => assistant.parseAssistantReply(JSON.stringify(o), opts);

describe('o que sai do computador', () => {
  test('só o texto falado e o catálogo, sem segredos nem projeto', async () => {
    const generate = jest.fn(async () => '{"tipo":"nada"}');
    await assistant.interpretWithAI(`minha chave é ${'ghp_'}abcdefghijklmnopqrstuvwxyz0123456789 guarda aí`, { projectKey: 'SIGILO', providers: fake(generate) });
    const [prompt] = generate.mock.calls[0];
    expect(typeof prompt).toBe('string'); // nada de áudio
    expect(prompt).toContain('minha chave');
    expect(prompt).not.toMatch(/ghp_abcdef|SIGILO/);
  });

  test('de um comando pronto fica só o nome, nunca a frase nem o resultado', async () => {
    await handlers.handleText('status do projeto', { execute: true, hasTerminal: false, speak: async () => {}, run: async () => ({ code: 0, lines: ['Branch segredo-interno'] }) });
    const generate = jest.fn(async () => '{"tipo":"nada"}');
    await assistant.interpretWithAI('e agora o que eu faço', { providers: fake(generate) });
    expect(generate.mock.calls[0][0]).toContain('[Status do repositório atual]');
    expect(generate.mock.calls[0][0]).not.toMatch(/segredo-interno|status do projeto/);
  });
});

describe('conversa', () => {
  const answer = (texto) => JSON.stringify({ tipo: 'resposta', texto });
  const search = JSON.stringify({ tipo: 'pesquisa', texto: 'dia de Vênus' });

  test('pergunta de continuação leva o assunto anterior', async () => {
    const generate = jest.fn(async () => answer('Porque Vênus gira devagar.'));
    await assistant.interpretWithAI('Como assim o dia de Vênus é mais longo que o ano?', { providers: fake(generate) });
    await assistant.interpretWithAI('Você pode me falar o porquê?', { providers: fake(generate) });
    expect(generate.mock.calls[1][0]).toContain('dia de Vênus');
    expect(generate.mock.calls[1][0]).toContain('gira devagar');
    await assistant.interpretWithAI('e isso?', { providers: fake(generate), cfg: { aiMemory: false } });
    expect(generate.mock.calls[2][0]).not.toContain('gira devagar');
  });

  test('a memória expira e é curta', () => {
    for (let i = 0; i < 5; i++) assistant.rememberTurn({ voce: 'v' + i, jarvis: 'j' }, 1000);
    expect(assistant.recentTurns(2000).map((t) => t.voce)).toEqual(['v2', 'v3', 'v4']);
    expect(assistant.recentTurns(1000 + 6 * 60 * 1000)).toEqual([]);
  });

  test('"por que" respondido com pesquisa é refeito como explicação', async () => {
    const generate = jest.fn(async (prompt) => (/obrigatoriamente/.test(prompt) ? answer('Vênus gira muito devagar.') : search));
    const r = await assistant.interpretWithAI('Por que o dia de Vênus é mais longo que o ano?', { providers: fake(generate) });
    expect(r.answer).toBe('Vênus gira muito devagar.');
  });

  test('o que muda com o tempo continua sendo pesquisa', async () => {
    const generate = jest.fn(async () => search);
    expect((await assistant.interpretWithAI('por que o dólar subiu hoje', { providers: fake(generate) })).match.intent).toBe('web-search');
    expect(generate).toHaveBeenCalledTimes(1);
  });
});

describe('provedores', () => {
  const ok = '{"tipo":"resposta","texto":"Oi!"}';

  test('servidor local fora: usa o próximo, e não insiste no que caiu', async () => {
    const down = jest.fn(async () => { throw new Error('ECONNREFUSED'); });
    const up = jest.fn(async () => ok);
    const list = [...fake(down, 'local'), ...fake(up, 'gemini')];
    for (let i = 0; i < 3; i++) expect(await assistant.interpretWithAI('oi tudo bem', { providers: list })).toMatchObject({ answer: 'Oi!', provider: 'gemini' });
    expect(down).toHaveBeenCalledTimes(1);
  });

  test('todos fora: erro; cota: aviso claro', async () => {
    expect(await assistant.interpretWithAI('oi tudo bem', { providers: fake(async () => { throw new Error('sem rede'); }) })).toEqual({ error: 'sem rede' });
    providers.resetProviders();
    const quota = fake(async () => { throw Object.assign(new Error('cota'), { status: 429 }); });
    expect((await assistant.interpretWithAI('oi tudo bem', { providers: quota })).answer).toMatch(/limite de uso/);
  });

  test('ordem configurável; sem servidor local configurado, só Gemini', () => {
    const ids = (cfg) => providers.listProviders(cfg).map((p) => p.id.split(':')[0]);
    expect(new Set(ids())).toEqual(new Set(['gemini']));
    process.env.JARVIS_AI_BASE_URL = 'http://127.0.0.1:9/v1';
    try {
      expect(ids()[0]).toBe('local');
      expect(ids({ aiProviders: ['local'] })).toEqual(['local']);
      expect(ids({ aiProviders: ['gemini', 'local', '__proto__'] }).at(-1)).toBe('local');
    } finally { delete process.env.JARVIS_AI_BASE_URL; }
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
    expect((await handle('você consegue blá blá qualquer coisa', null)).result.action).toBe('unknown');
    expect((await handle('vou ter que tomar outro banho', null)).result.action).toBe('none'); // conversa de fundo
  });

  test('aiFallback: false desliga', async () => {
    fs.writeFileSync(path.join(home, 'voice.json'), '{"aiFallback":false}');
    const r = await handle('me conta uma curiosidade', { answer: 'x' });
    fs.rmSync(path.join(home, 'voice.json'));
    expect(r.interpret).not.toHaveBeenCalled();
  });
});

test.each([
  ['Sim.', true], ['Pode fazer.', true], ['Confirmo', true],
  ['Não.', false], ['Pode não', false], ['Isso não', false], ['Cancela', false],
  ['lista as branches', null], ['pode ser que amanhã eu queira fazer isso', null], ['hum', null],
])('confirmação: %s → %s', (text, expected) => expect(session.parseConfirmation(text)).toBe(expected));
