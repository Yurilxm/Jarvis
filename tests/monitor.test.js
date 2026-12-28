import { jest } from '@jest/globals';
import { EventEmitter } from 'node:events';
import { forgetLeaving, runLeaving } from '../src/pc/leaving.js';
import { createMonitorWake, monitorOff, monitorOn } from '../src/pc/monitor.js';
import { runPlay } from '../src/pc/play.js';
import { runSystem } from '../src/pc/system.js';
import { pcAction } from '../src/voice/pc.js';
import { listRoutines, routineCards, routineSteps, saveRoutine } from '../src/voice/routines.js';

const settle = () => new Promise((r) => setTimeout(r, 5));
/** O vigia: um processo falso que responde o que o monitor disse. */
const guard = (answer) => {
  const child = Object.assign(new EventEmitter(), { stdout: Object.assign(new EventEmitter(), { destroy: jest.fn() }), kill: jest.fn(), unref: jest.fn() });
  const run = jest.fn(() => { if (answer) setImmediate(() => child.stdout.emit('data', Buffer.from(answer))); return child; });
  return { child, run };
};

describe('DDC/CI', () => {
  test('quem desliga fica solto, esperando a pessoa voltar', async () => {
    const { child, run } = guard('ok\r\n');
    expect(await monitorOff({ run, windows: true })).toBe('ok');
    expect(run.mock.calls[0][2]).toMatchObject({ detached: true, windowsHide: true });
    expect(child.unref).toHaveBeenCalled();
    expect(child.kill).not.toHaveBeenCalled();
  });
  test('monitor que não aceita, erro e demora: diz que não deu', async () => {
    const no = guard('sem-ddc\r\n');
    setTimeout(() => no.child.emit('close'), 10);
    expect(await monitorOff({ run: no.run, windows: true })).toBe('sem-ddc');
    const broken = guard();
    setTimeout(() => broken.child.emit('error', new Error('x')), 1);
    expect(await monitorOff({ run: broken.run, windows: true })).toBe('sem-ddc');
    const slow = guard();
    expect(await monitorOff({ run: slow.run, windows: true, waitMs: 5 })).toBe('sem-ddc');
    expect(slow.child.kill).toHaveBeenCalled(); // atrasado, apagaria a tela depois
  });
  test('ligar diz se o monitor obedeceu', async () => {
    for (const s of ['ok', 'nao-ligou', 'sem-ddc']) expect(await monitorOn({ run: async () => s, windows: true })).toBe(s);
    expect(await monitorOn({ run: async () => { throw new Error('x'); }, windows: true })).toBe('sem-ddc');
  });
  test('nos testes e fora do Windows, não mexe em nada', async () => {
    expect(await monitorOff({ windows: true })).toBe('sem-ddc');
    expect(await monitorOff({ windows: false })).toBe('sem-ddc');
    expect(await monitorOn({ windows: false })).toBe('sem-ddc');
  });
});

describe('"desliga o monitor" e "liga o monitor"', () => {
  const make = (off, on = 'ok') => ({ windows: true, run: jest.fn(async () => ''), monitorOff: jest.fn(async () => off), monitorOn: jest.fn(async () => on) });
  test('desliga de verdade; se ele não aceita, só descansa', async () => {
    const d = make('ok');
    expect((await runSystem({ acao: 'apagar-tela' }, d)).fala).toMatch(/^Desliguei o monitor/);
    expect(d.run).not.toHaveBeenCalled();
    const old = make('sem-ddc');
    expect((await runSystem({ acao: 'apagar-tela' }, old)).fala).toMatch(/^Apaguei a tela/);
    expect(old.run).toHaveBeenCalledTimes(1);
  });
  test('ligar não promete o que não viu', async () => {
    expect((await runSystem({ acao: 'acender-tela' }, make('ok'))).fala).toBe('Liguei o monitor.');
    expect((await runSystem({ acao: 'acender-tela' }, make('ok', 'nao-ligou'))).fala).toMatch(/botão dele/);
    expect((await runSystem({ acao: 'acender-tela' }, { ...make('ok', 'sem-ddc'), run: async () => { throw new Error('x'); } })).fala).toMatch(/botão do monitor/);
  });
  test('bloqueado usa os dois jeitos; antes de desligar o computador, nunca o DDC/CI', async () => {
    const both = make('ok');
    await runSystem({ acao: 'apagar-tela', bloqueado: true }, both);
    expect([both.monitorOff.mock.calls.length, both.run.mock.calls.length]).toEqual([1, 1]);
    const rest = make('ok');
    await runSystem({ acao: 'apagar-tela', sinal: true }, rest);
    expect([rest.monitorOff.mock.calls.length, rest.run.mock.calls.length]).toEqual([0, 1]);
  });
  test('dormir e desligar deixam o monitor ligado: a volta do sinal não o acorda', async () => {
    const d = make('ok');
    await runSystem({ acao: 'suspender' }, { ...d, confirmed: true });
    expect(d.monitorOn).toHaveBeenCalled();
    const screen = jest.fn(async () => 'ok');
    await pcAction({ acao: 'desligar' }, { speak: async () => {}, confirmed: true, pc: { windows: true, power: async () => true, monitorOn: screen } });
    await settle();
    expect(screen).toHaveBeenCalledTimes(1);
  });
});

describe('saindo de casa', () => {
  afterEach(forgetLeaving);
  const make = () => ({ tv: async () => {}, lock: async () => true, off: jest.fn(async () => {}), rest: jest.fn(async () => {}), shutdown: jest.fn(async () => true), wait: async () => {}, windows: true });
  test('bloquear desliga o monitor; desligar só o deixa descansar', async () => {
    const lock = make();
    expect((await runLeaving({ acao: 'bloquear' }, lock)).fala).toMatch(/apaguei o monitor/);
    expect([lock.off.mock.calls.length, lock.rest.mock.calls.length]).toEqual([1, 0]);
    const down = make();
    await runLeaving({ acao: 'desligar' }, down);
    await settle();
    expect([down.off.mock.calls.length, down.rest.mock.calls.length]).toEqual([0, 1]);
  });
  test('não desligou: a tela fica como está', async () => {
    const d = { ...make(), shutdown: async () => false };
    expect((await runLeaving({ acao: 'desligar' }, d)).fala).toMatch(/Não consegui/);
    await settle();
    expect(d.rest).not.toHaveBeenCalled();
  });
});

describe('conjuntos', () => {
  test('o que usa a tela do computador liga o monitor antes; o cinema, que é na TV, não', () => {
    for (const nome of ['trabalho', 'descanso', 'cheguei em casa']) expect(routineSteps(nome)[0]).toBe('liga o monitor');
    expect(routineSteps('cinema')).not.toContain('liga o monitor');
    expect(routineCards().find((c) => c.nome === 'descanso').resumo).not.toMatch(/monitor/);
  });
  test('o passo não é gravado, e quem já fala do monitor decide', () => {
    saveRoutine('leitura', ['abre o Chrome', 'desliga o monitor'], () => true);
    expect(routineSteps('leitura')).toEqual(['abre o Chrome', 'desliga o monitor']);
    expect(listRoutines().descanso).not.toContain('liga o monitor');
  });
  test('hora de jogar também', async () => {
    const screen = jest.fn(async () => 'ok');
    await runPlay({ acao: 'jogar' }, { windows: true, screen, apps: async () => [], launch: async () => true, account: async () => ({}), volume: async () => ({}), steam: async () => ({}) }).catch(() => {});
    await settle();
    expect(screen).toHaveBeenCalledTimes(1);
  });
});

describe('o computador acordou', () => {
  const make = () => {
    let t = 1000000;
    const d = { on: jest.fn(async () => 'ok'), light: jest.fn(async () => {}), now: () => t };
    return { d, wake: createMonitorWake(d), pass: (ms) => { t += ms; } };
  };
  test('liga ao subir e ao voltar do modo dormir, não a cada volta do relógio', async () => {
    const { d, wake, pass } = make();
    await settle();
    expect(d.on).toHaveBeenCalledTimes(1);
    pass(10000); wake.tick(); await settle();
    expect(d.on).toHaveBeenCalledTimes(1);
    pass(3600000); wake.tick(); await settle();
    expect(d.on).toHaveBeenCalledTimes(2);
    expect(d.light).not.toHaveBeenCalled(); // pode ter acordado sozinho, de madrugada
    wake.stop();
  });
  test('o celular chegou logo depois: acende de vez, uma vez só', async () => {
    const { d, wake, pass } = make();
    wake.phones(1); await settle();
    expect(d.light).not.toHaveBeenCalled(); // celular de sempre, sem ter dormido
    pass(3600000); wake.phones(1); wake.phones(2); await settle();
    expect(d.light).toHaveBeenCalledTimes(1);
    pass(3600000); wake.tick();
    for (let i = 0; i < 40; i++) { pass(10000); wake.tick(); }
    wake.phones(1); await settle();
    expect(d.light).toHaveBeenCalledTimes(1);
    wake.stop();
  });
});
