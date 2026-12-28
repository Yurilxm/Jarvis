import { jest } from '@jest/globals';
import { forgetLeaving, leavingRequest, runLeaving } from '../src/pc/leaving.js';
import { runSystem, systemRequest } from '../src/pc/system.js';
import { handleText } from '../src/voice/handlers.js';
import { settle } from '../src/voice/self-correct.js';

const tick = () => new Promise((r) => setTimeout(r, 5));

describe('"desligar" ouvido como "deixe ligar"', () => {
  test.each([['Deixe ligar o monitor', 'desligar o monitor'], ['Jarvis, deixa ligar o meu monitor.', 'Jarvis, desligar o meu monitor.'], ['de ligar a tela', 'desligar a tela'], ['deixa eu ligar o monitor', 'desligar o monitor'], ['deixe ligar a TV', 'desligar a TV'], ['Deixa de ligar a lanterna', 'desligar a lanterna']])('%s', (heard, said) => {
    expect(settle(heard)).toBe(said);
  });
  test.each(['liga o monitor', 'ligar o monitor', 'deixa eu ligar a TV', 'deixa ligar para a Ana', 'deixe ligar pro Bruno', 'deixa o monitor ligado', 'pode deixar, liga o monitor', 'tem como deixar ligar a tela sozinha', 'manda "deixe ligar a TV"', 'deixa ligar a TVzinha'])('não mexe: %s', (f) => {
    expect(settle(f)).toBe(f);
  });
  test('a conversa inteira desliga, e nunca liga', async () => {
    const [monitorOn, monitorOff, said] = [jest.fn(async () => 'ok'), jest.fn(async () => 'ok'), []];
    const say = (t) => handleText(t, { execute: true, projects: [], focus: async () => null, interpret: async () => ({ answer: 'IA' }), speak: async (x) => { said.push(x); }, local: { sistema: { windows: true, run: async () => '', monitorOn, monitorOff } } });
    await say('Deixe ligar o monitor');
    expect(monitorOff).toHaveBeenCalledTimes(1);
    expect(said.at(-1)).toMatch(/^Desliguei o monitor/);
    await say('não deixe ligar o monitor');
    expect(monitorOn).not.toHaveBeenCalled();
    await say('liga o monitor');
    expect(monitorOn).toHaveBeenCalledTimes(1);
  });
});

describe('suspender', () => {
  test('não confunde com conversa nem com outro aparelho', () => {
    for (const f of ['que horas eu vou dormir hoje?', 'não vou dormir', 'como ativar o modo dormir do iPhone?', 'coloca a TV pra dormir', 'o bebê vai dormir', 'modo descanso', 'suspende a reunião']) expect(systemRequest(f)?.acao).not.toBe('suspender');
  });
  test('pergunta antes', async () => {
    const run = jest.fn(async () => '');
    expect((await runSystem({ acao: 'suspender' }, { windows: true, run, monitorOn: async () => 'ok' })).pergunta).toMatch(/^Suspendo o computador\?/);
    expect(run).not.toHaveBeenCalled();
  });
});

describe('saindo de casa: desliga, suspende ou bloqueia', () => {
  beforeEach(forgetLeaving);
  afterEach(forgetLeaving);
  const make = (o = {}) => ({ tv: jest.fn(async () => {}), lock: jest.fn(async () => true), off: jest.fn(async () => {}), rest: jest.fn(async () => {}), suspend: jest.fn(async () => {}), shutdown: jest.fn(async () => true), wait: async () => {}, windows: true, ...o });
  test.each([['suspende', 'suspender'], ['pode suspender', 'suspender'], ['coloca pra dormir', 'suspender'], ['não desliga, suspende', 'suspender'], ['não suspende, só bloqueia', 'bloquear'], ['bloqueia', 'bloquear'], ['desliga', 'desligar']])('resposta: %s', async (f, acao) => {
    expect((await runLeaving({ acao: 'saindo' }, make())).fala).toMatch(/Desligo, suspendo ou só bloqueio/);
    expect(leavingRequest(f)).toEqual({ acao });
  });
  test('suspender bloqueia antes, e a fala diz o que acontece', async () => {
    const d = make();
    expect((await runLeaving({ acao: 'suspender' }, d)).fala).toMatch(/vou suspender o computador/);
    await tick();
    expect([d.lock, d.suspend, d.off, d.shutdown].map((f) => f.mock.calls.length)).toEqual([1, 1, 0, 0]);
    expect((await runLeaving({ acao: 'bloquear' }, make())).fala).toMatch(/continua ligado/);
    const open = make({ lock: async () => false });
    expect((await runLeaving({ acao: 'suspender' }, open)).fala).toMatch(/não suspendi/);
    await tick();
    expect(open.suspend).not.toHaveBeenCalled();
  });
  test('na conversa, "suspende" responde a pergunta, sem perguntar de novo', async () => {
    const [d, said] = [make(), []];
    const say = (t) => handleText(t, { execute: true, projects: [], focus: async () => null, interpret: async () => ({ answer: 'IA' }), speak: async (x) => { said.push(x); }, local: { saindo: d } });
    await say('tô saindo de casa');
    expect((await say('suspende')).action).toBe('done');
    await tick();
    expect(d.suspend).toHaveBeenCalledTimes(1);
    expect(said).toHaveLength(2);
  });
  test('já diz ao sair', () => { expect(leavingRequest('tô saindo de casa, suspende o computador')).toEqual({ acao: 'saindo', logo: 'suspender' }); });
  test('"desliga tudo" pergunta, não mexe na TV e, sem resposta, não faz nada', async () => {
    jest.useFakeTimers();
    try {
      const d = make();
      expect((await runLeaving(leavingRequest('desliga tudo pra mim'), d)).fala).toMatch(/Sem resposta, não faço nada/);
      await jest.advanceTimersByTimeAsync(60000);
      for (const f of [d.tv, d.lock, d.suspend, d.shutdown]) expect(f).not.toHaveBeenCalled();
    } finally { jest.useRealTimers(); }
    expect(leavingRequest('desliga tudo menos a TV')).toBeNull();
  });
});
