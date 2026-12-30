import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { EventEmitter } from 'node:events';
import { todayCard } from '../src/painel/cards.js';
import { createDpiWatch, createMouseWatcher, forgetMouse, lowLimit, mouseBattery, mouseItem, mouseSaid, percentOf } from '../src/pc/mouse-battery.js';
import { handleText } from '../src/voice/handlers.js';
import { drop } from '../src/voice/context.js';
import { isKnown } from '../src/voice/local.js';
import { routineSteps, saveRoutine } from '../src/voice/routines.js';
import { PROJECT_ACTIONS } from '../src/workspace/actions.js';
import { takeRequest } from '../src/workspace/agent-request.js';
import { runTaskRequest, taskRequest } from '../src/workspace/task-request.js';

const projects = ['topx', 'Nick_site', 'jarvis'].map((name) => ({ name, path: `/p/${name}` }));
const ask = (text) => { const r = taskRequest(text, { projects }); return r && [r.acao, r.roteiro, r.projeto?.name, r.objetivo]; };

describe('pedido sobre um projeto', () => {
  test.each([
    ['quero uma feature nova no topx', ['abrir', 'feature', 'topx', undefined]],
    ['Jarvis, quero uma feature nova no topx para mostrar o Ranking.', ['abrir', 'feature', 'topx', 'Criar uma funcionalidade para mostrar o Ranking']],
    ['cria uma funcionalidade no Nick site de cupom de desconto', ['abrir', 'feature', 'Nick_site', 'Criar uma funcionalidade de cupom de desconto']],
    ['quero uma feature nova no topx, por favor', ['abrir', 'feature', 'topx', undefined]],
    ['quero uma feature nova no Jarvis', ['abrir', 'feature', 'jarvis', undefined]],
    ['quero uma auditoria no nick site', ['abrir', 'auditoria', 'Nick_site', undefined]],
    ['faz uma auditoria com o agente no topx', ['abrir', 'auditoria', 'topx', undefined]],
    ['quero auditar o checkout do nick site', ['abrir', 'auditoria', 'Nick_site', 'Auditar o checkout']],
    ['copia o pacote do topx', ['copiar', 'feature', 'topx', undefined]],
    ['copia o pacote de auditoria do nick site', ['copiar', 'auditoria', 'Nick_site', undefined]],
  ])('%s', (text, wanted) => expect(ask(text)).toEqual(wanted));

  test.each(['faz uma auditoria no nick site', 'quero uma auditoria', 'quero uma auditoria no jarvis', 'quero uma auditoria em todos os projetos', 'não quero uma feature nova no topx', 'a feature do topx ficou boa', 'eu criei uma feature no topx', 'cria uma feature branch no topx', 'como eu faço uma feature no topx?', 'copia o pacote'])('não é: %s', (text) => expect(ask(text)).toBeNull());
});

describe('abrir e copiar', () => {
  beforeEach(() => drop('projeto'));
  const talk = async (text, opts = {}) => {
    const said = [];
    const openWindow = jest.fn(() => ({ ok: true }));
    const r = await handleText(text, { execute: true, hasTerminal: false, projects, openWindow, focus: async () => null, speak: async (t) => { said.push(t); }, ...opts });
    return { r, said, openWindow };
  };

  test('pergunta antes; o "sim" abre com o roteiro, e o objetivo não vai na linha de comando', async () => {
    const first = await talk('quero uma feature nova no topx para mostrar o ranking');
    expect(first.r.action).toBe('confirm');
    expect(first.r.question).toMatch(/agente no topx.*mostrar o ranking.*vão para a IA/);
    expect(first.openWindow).not.toHaveBeenCalled();
    const { openWindow } = await talk('sim', { confirmed: first.r.match });
    const [argv, dir] = openWindow.mock.calls[0];
    expect([argv[0], argv[1], dir]).toEqual(['agente', '--pedido', '/p/topx']);
    expect(argv.join(' ')).not.toContain('ranking');
    expect(takeRequest(argv[2])).toMatchObject({ projeto: 'topx', tipo: 'feature', objetivo: 'Criar uma funcionalidade para mostrar o ranking' });
  });

  test('sem projeto, pergunta qual e não abre nada', async () => {
    const { said, openWindow } = await talk('quero uma feature nova');
    expect(said.join()).toMatch(/Em qual projeto/);
    expect(openWindow).not.toHaveBeenCalled();
  });

  test('copiar põe o pacote na área de transferência e avisa o corte; falha não vira sucesso', async () => {
    const copy = jest.fn(async () => {});
    const build = jest.fn(async () => ({ markdown: 'PACOTE', parts: [{ titulo: 'Regras', tamanho: 12000, cortado: ['Voz'] }], notes: [] }));
    const r = await runTaskRequest(taskRequest('copia o pacote do topx', { projects }), { build, copy });
    expect(build).toHaveBeenCalledWith({ tipo: 'feature', goal: null, root: '/p/topx', name: 'topx' });
    expect(copy).toHaveBeenCalledWith('PACOTE');
    expect(r.fala).toMatch(/Copiei.*não coube inteira: Regras.*Nada foi enviado/);
    await expect(runTaskRequest({ acao: 'copiar', roteiro: 'feature', projeto: projects[0] }, { build, copy: async () => { throw new Error('ocupada'); } })).rejects.toThrow('ocupada');
  });

  test('os botões do painel copiam sem IA e sem gravar histórico no projeto', () => {
    for (const [id, tipo] of [['pacote', 'feature'], ['pacote-auditoria', 'auditoria']]) expect(PROJECT_ACTIONS[id].argv()).toEqual(['contexto', '--pacote', tipo, '--copiar', '--no-sync']);
  });
});

test('hora de trabalhar abre o WhatsApp, e nove passos cabem', () => {
  expect(routineSteps('trabalho')).toContain('abre o WhatsApp');
  const steps = ['abre o painel', 'abre o Gemini no Chrome', 'abre o DeepSeek no Chrome', 'abre o ChatGPT no Chrome', 'abre o Spotify', 'abre o WhatsApp', 'abre o Ubuntu', 'coloca o volume em 40', 'abre o Barracuda VPN Client'];
  saveRoutine('trabalho', steps, (s) => isKnown(s));
  expect(routineSteps('trabalho')).toEqual(['liga o monitor', 'coloca o monitor no modo economia', ...steps]);
  expect(() => saveRoutine('longa', Array(17).fill('abre o painel'), () => true)).toThrow('1 a 16');
});

describe('bateria do mouse', () => {
  beforeEach(() => forgetMouse());
  const read = (out, now = 1e9) => mouseBattery({ run: async () => out, windows: true, now });

  test('tensão vira porcentagem: 3884 mV deram 64% no G HUB', async () => {
    expect([5000, 4186, 3884, 3500, 3000].map(percentOf)).toEqual([100, 100, 64, 0, 0]);
    expect(await read('3884,0')).toEqual({ estado: 'ok', carga: 64 });
  });

  test('carregando, dormindo ou sem suporte: nunca inventa porcentagem', async () => {
    expect(await read('4100,128')).toEqual({ estado: 'carregando' });
    for (const [out, estado] of [['sem-resposta', 'sem-resposta'], ['sem-tensao', 'sem-tensao'], ['', 'sem-resposta'], ['0,0', 'sem-resposta'], ['lixo,1', 'sem-resposta']]) {
      forgetMouse();
      const r = await read(out);
      expect(r).toEqual({ estado });
      expect(mouseItem(r).titulo).not.toMatch(/\d/);
    }
    expect(mouseItem({ estado: 'sem-receptor' })).toBeNull();
    expect(mouseSaid({ estado: 'sem-receptor' })).toMatch(/Não achei/);
    expect(await mouseBattery({ windows: false })).toEqual({ estado: 'sem-receptor' });
  });

  test('dormindo depois de uma leitura, mostra a última com a hora', async () => {
    await read('3884,0');
    expect(mouseItem(await read('sem-resposta', 1e9 + 6 * 6e4)).detalhe).toMatch(/dormindo.*às \d\d:\d\d, cerca de 64%/i);
  });

  test('mostra o DPI de agora; resposta estranha não vira número', async () => {
    expect(mouseItem(await read('3884,0,1600')).titulo).toBe('Mouse em 1600 DPI, com cerca de 64%');
    forgetMouse();
    expect((await read('3884,0,99999999')).dpi).toBeUndefined();
    forgetMouse();
    expect(mouseItem(await read('4100,128,800')).titulo).toBe('Mouse em 800 DPI, carregando');
  });

  test('trocou o DPI sem querer: avisa a tela uma vez, e só enquanto alguém olha', async () => {
    const answers = ['1600', '1600', 'parado', '3200', '3200', 'sem-resposta', '0'];
    let asked = 0;
    const start = () => {
      const child = Object.assign(new EventEmitter(), { stdout: Object.assign(new EventEmitter(), { setEncoding() {} }), kill() {} });
      child.stdin = Object.assign(new EventEmitter(), { write: () => { const a = answers[asked++] ?? 'parado'; setImmediate(() => child.stdout.emit('data', `${a}\n`)); } });
      return child;
    };
    let on = true;
    const seen = [];
    const watch = createDpiWatch({ watched: () => on, changed: (d) => seen.push(d), start, everyMs: 5, windows: true });
    while (asked < 9) await new Promise((r) => setTimeout(r, 5));
    on = false;
    await new Promise((r) => setTimeout(r, 30));
    const before = asked;
    await new Promise((r) => setTimeout(r, 40));
    watch.stop();
    expect(seen).toEqual([1600, 3200]);
    expect(asked).toBe(before);
    const checks = async () => ({ em: 1, itens: [{ nivel: 'ok', titulo: 'x' }, { id: 'mouse', titulo: 'antigo' }] });
    expect((await todayCard(checks, { mouse: async () => [{ id: 'mouse', titulo: 'novo' }] })()).itens.map((i) => i.titulo)).toEqual(['x', 'novo']);
  });

  test('avisa uma vez por descarga, e o limite é da pessoa', async () => {
    const list = [30, 20, 19, 'carregando', 18].map((x) => (x === 'carregando' ? { estado: x } : { estado: 'ok', carga: x }));
    const watch = createMouseWatcher({ read: async () => list.shift() });
    const told = [];
    for (let i = 0; i < 5; i++) told.push(Boolean(await watch()));
    expect(told).toEqual([false, true, false, false, true]);
    expect([lowLimit(), lowLimit({ mouseAviso: 35 }), lowLimit({ mouseAviso: 0 }), lowLimit({ mouseAviso: 'x' })]).toEqual([20, 35, 0, 20]);
    const never = jest.fn();
    expect(await createMouseWatcher({ read: never, limit: () => 0 })()).toBeNull();
    expect(never).not.toHaveBeenCalled();
  });
});
