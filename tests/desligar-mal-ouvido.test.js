import { jest } from '@jest/globals';
import { forgetLeaving, leavingRequest, runLeaving } from '../src/pc/leaving.js';
import { runSystem, systemRequest } from '../src/pc/system.js';
import { handleText } from '../src/voice/handlers.js';
import { routineCards } from '../src/voice/routines.js';
import { PanelHub } from '../src/painel/hub.js';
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

describe('saindo de casa: desliga ou suspende', () => {
  beforeEach(forgetLeaving);
  afterEach(forgetLeaving);
  const make = (o = {}) => ({ tv: jest.fn(async () => {}), lock: jest.fn(async () => true), screen: jest.fn(async () => {}), suspend: jest.fn(async () => {}), turn: jest.fn(async () => true), windows: true, ...o });
  test.each([['suspende', 'suspender'], ['pode suspender', 'suspender'], ['coloca pra dormir', 'suspender'], ['não desliga, suspende', 'suspender'], ['desliga', 'desligar'], ['pode desligar, vou dormir', 'desligar'], ['desliga que eu já vou dormir', 'desligar'], ['não suspende, desliga', 'desligar'], ['quero desligar, não suspender', 'desligar'], ['reinicia', 'reiniciar'], ['desliga ou suspende', 'qual'], ['vou dormir', 'qual'], ['bloqueia', 'qual'], ['não desliga', 'nada']])('resposta: %s', async (f, acao) => {
    expect((await runLeaving({ acao: 'saindo' }, make())).fala).toMatch(/Desligo ou suspendo o computador\?/);
    expect(leavingRequest(f)).toEqual({ acao });
  });
  test('suspender pede a senha na volta; desligar e reiniciar chamam o comando certo, com a tela acesa', async () => {
    const d = make();
    expect((await runLeaving({ acao: 'suspender' }, d)).fala).toMatch(/Vou suspender o computador/);
    await tick();
    expect([d.lock, d.suspend, d.turn].map((f) => f.mock.calls.length)).toEqual([1, 1, 0]);
    for (const acao of ['desligar', 'reiniciar']) {
      const off = make();
      expect((await runLeaving({ acao }, off)).fala).toMatch(new RegExp(`Vou ${acao} o computador em um minuto`));
      await tick();
      expect(off.turn.mock.calls).toEqual([[acao]]);
      expect([off.lock, off.suspend, off.screen].map((f) => f.mock.calls.length)).toEqual([0, 0, 1]);
    }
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
  test('hora de dormir: desliga a TV, pergunta e nunca desliga o computador sozinha', async () => {
    jest.useFakeTimers();
    try {
      const d = make();
      expect((await runLeaving(leavingRequest('hora de dormir'), d)).fala).toMatch(/^Boa noite! Desligo ou suspendo.*Sem resposta, não faço nada/);
      expect(d.tv).toHaveBeenCalledTimes(1);
      // "Sim" não diz qual: pergunta de novo, e o prazo continua
      expect(leavingRequest('sim')).toEqual({ acao: 'qual' });
      expect((await runLeaving({ acao: 'qual' }, d)).fala).toMatch(/Qual deles/);
      await jest.advanceTimersByTimeAsync(41000);
      expect([d.lock, d.suspend, d.turn].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
      expect(leavingRequest('sim')).toBeNull(); // a pergunta venceu
    } finally { jest.useRealTimers(); }
    expect(leavingRequest('hora de dormir, desliga o computador')).toEqual({ acao: 'dormir', logo: 'desligar' });
    for (const f of ['que hora de dormir é boa?', 'hora de dormir do bebê', 'me lembra da hora de dormir']) expect(leavingRequest(f)).toBeNull();
  });
  test('"não" deixa o computador como está', async () => {
    const d = make();
    await runLeaving({ acao: 'dormir' }, d);
    expect(leavingRequest('não')).toEqual({ acao: 'nada' });
    await runLeaving({ acao: 'nada' }, d);
    expect(d.lock).not.toHaveBeenCalled();
  });
  test('no painel e no celular, o botão e a resposta chegam ao mesmo lugar', async () => {
    const d = make();
    const hub = new PanelHub({ handle: (t, o) => handleText(t, { ...o, projects: [], focus: async () => null, interpret: async () => ({ answer: 'IA' }), local: { saindo: d } }) });
    const say = async (t) => { hub.say(t, { fromPhone: true }); while (hub.busy) await new Promise((r) => setTimeout(r, 2)); return hub.messages.at(-1).texto; };
    expect(await say(routineCards().find((c) => c.titulo === 'Hora de dormir').frase)).toMatch(/^Boa noite!/);
    expect(await say('sim')).toMatch(/Qual deles/);
    expect(d.turn).not.toHaveBeenCalled();
    expect(await say('desliga')).toMatch(/em um minuto/);
    expect(d.turn).toHaveBeenCalledTimes(1);
  });
  test('bloquear fica fora dos conjuntos, mas o pedido próprio continua, até com a pergunta aberta', async () => {
    await runLeaving({ acao: 'dormir' }, make());
    expect(leavingRequest('bloqueia o computador')).toBeNull();
    const lockScreen = jest.fn(async () => true);
    await handleText('bloqueia o computador', { execute: true, projects: [], focus: async () => null, speak: async () => {}, pc: { windows: true, lockScreen } });
    expect(lockScreen).toHaveBeenCalledTimes(1);
    for (const c of routineCards().filter((x) => /dormir|Saindo/.test(x.titulo))) expect(JSON.stringify(c)).not.toMatch(/bloque/);
  });
  test.each([['vou dormir, desliga o computador', 'Desligo'], ['desliga o computador que eu vou dormir', 'Desligo'], ['vou dormir, reinicia o PC', 'Reinicio'], ['vou dormir', 'Suspendo']])('fora da pergunta, "%s" pergunta certo', async (f, verbo) => {
    const r = await handleText(f, { execute: true, projects: [], focus: async () => null, speak: async () => {}, pc: { windows: true }, local: { sistema: { windows: true } } });
    expect([r.action, r.question?.split(' ')[0]]).toEqual(['confirm', verbo]);
  });
  test('"não suspende" não suspende', () => { for (const f of ['não suspende', 'não suspende o computador', 'não é pra suspender o PC']) expect(systemRequest(f)).toBeNull(); });
  test('já diz ao sair', () => { expect(leavingRequest('tô saindo de casa, suspende o computador')).toEqual({ acao: 'saindo', logo: 'suspender' }); });
  test('"desliga tudo" pergunta, não mexe na TV e, sem resposta, não faz nada', async () => {
    jest.useFakeTimers();
    try {
      const d = make();
      expect((await runLeaving(leavingRequest('desliga tudo pra mim'), d)).fala).toMatch(/Sem resposta, não faço nada/);
      await jest.advanceTimersByTimeAsync(60000);
      for (const f of [d.tv, d.lock, d.suspend, d.turn]) expect(f).not.toHaveBeenCalled();
    } finally { jest.useRealTimers(); }
    expect(leavingRequest('desliga tudo menos a TV')).toBeNull();
  });
});
