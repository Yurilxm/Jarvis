import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, jest } from '@jest/globals';
import { EventEmitter } from 'node:events';
import { forgetLeaving, runLeaving } from '../src/pc/leaving.js';
import { createMonitorWake, monitorOff, monitorOn, monitorPreset } from '../src/pc/monitor.js';
import { runPlay } from '../src/pc/play.js';
import { runSystem, systemRequest } from '../src/pc/system.js';
import { handleText } from '../src/voice/handlers.js';
import { pcAction } from '../src/voice/pc.js';
import { knownModes, learnMonitorMode, setMonitorMode } from '../src/pc/monitor-mode.js';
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
  const make = () => ({ tv: async () => {}, screen: jest.fn(async () => {}), turn: jest.fn(async () => true), windows: true });
  test('desligar deixa a tela acesa até o fim: apagada, parecia suspensão', async () => {
    const down = make();
    expect((await runLeaving({ acao: 'desligar' }, down)).fala).toMatch(/A tela fica acesa/);
    await settle();
    expect(down.screen).toHaveBeenCalledTimes(1);
  });
  test('não desligou: a tela fica como está', async () => {
    const d = { ...make(), turn: async () => false };
    expect((await runLeaving({ acao: 'desligar' }, d)).fala).toMatch(/Não consegui/);
    await settle();
    expect(d.screen).not.toHaveBeenCalled();
  });
});

describe('conjuntos', () => {
  test('o que usa a tela do computador liga o monitor antes; o cinema, que é na TV, não', () => {
    for (const nome of ['trabalho', 'descanso', 'cheguei em casa']) expect(routineSteps(nome)[0]).toBe('liga o monitor');
    expect(routineSteps('cinema')).not.toContain('liga o monitor');
    for (const nome of ['trabalho', 'descanso', 'estudo', 'cheguei em casa', 'cinema'].filter((n) => listRoutines()[n])) {
      expect(routineSteps(nome)).toContain('coloca o monitor no modo economia');
      expect(routineSteps(nome).filter((p) => /volume/.test(p))).toEqual([expect.stringMatching(/em 40$/)]);
    }
    expect(routineCards().find((c) => c.nome === 'descanso').resumo).not.toMatch(/liga o monitor/);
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

describe('modo de imagem do monitor', () => {
  beforeEach(() => fs.rmSync(path.join(process.env.JARVIS_DEV_DIR, 'monitor-modos.json'), { force: true }));
  test.each([
    ['coloca o monitor no modo economia', { acao: 'modo-monitor', valor: 'economia' }], ['bota o monitor em FPS', { acao: 'modo-monitor', valor: 'fps' }],
    ['guarda o modo do monitor como FPS', { acao: 'guardar-modo', valor: 'fps' }], ['esse é o modo economia do monitor', { acao: 'guardar-modo', valor: 'economia' }],
    ['liga o monitor', { acao: 'acender-tela' }], ['quantos FPS o meu monitor aguenta?', null], ['não coloca o monitor em FPS', null],
  ])('%s', (f, r) => { if (r) expect(systemRequest(f)).toEqual(r); else expect(String(systemRequest(f)?.acao)).not.toMatch(/modo/); });

  test('sem ter aprendido, não adivinha nem mexe no monitor', async () => {
    const preset = jest.fn();
    expect(await setMonitorMode('fps', { preset })).toEqual({ estado: 'nao-sei', fala: expect.stringMatching(/guarda o modo do monitor como FPS/) });
    expect(preset).not.toHaveBeenCalled();
  });
  test('aprende o que está na tela, troca e confere se mudou', async () => {
    await learnMonitorMode('fps', { preset: async () => 5 });
    expect((await learnMonitorMode('economia', { preset: async () => 5 })).fala).toMatch(/mesmo modo que guardei como FPS/);
    expect((await learnMonitorMode('economia', { preset: async () => 'desligado' })).fala).toMatch(/Não guardei/);
    expect(knownModes()).toEqual({ fps: 5 });
    await learnMonitorMode('economia', { preset: async () => 11 });
    const preset = jest.fn(async (n) => n);
    expect((await setMonitorMode('economia', { preset })).estado).toBe('ok');
    expect(preset).toHaveBeenCalledWith(11);
    expect((await setMonitorMode('fps', { preset: async () => 1 })).estado).toBe('nao-mudou');
    // Gravar um modo recusado tira o monitor do modo em que ele está: depois da primeira vez, só lê
    const only = jest.fn(async () => 0);
    expect(await setMonitorMode('fps', { preset: only })).toEqual({ estado: 'so-no-menu', fala: expect.stringMatching(/só aceita pelo menu/) });
    expect(only.mock.calls).toEqual([[]]);
    expect((await setMonitorMode('fps', { preset: async () => 5 })).estado).toBe('ok'); // a pessoa já o escolheu no menu
    expect(knownModes()).toEqual({ fps: 5, economia: 11 });
  });
  test('na rotina, um passo que falha não para os outros, e o fim diz o que faltou', async () => {
    saveRoutine('teste', ['coloca o monitor no modo economia', 'abre o Spotify', 'coloca o volume em 40'], () => true);
    const said = [];
    const volume = jest.fn(async () => ({ antes: 1, agora: 40, mudo: false }));
    const pc = { windows: true, volume, listApps: async () => { throw new Error('sem lista'); }, apps: async () => { throw new Error('sem lista'); } };
    await learnMonitorMode('economia', { preset: async () => 8 });
    const r = await handleText('rotina teste', { execute: true, hasTerminal: false, projects: [], focus: async () => null, speak: async (t) => { said.push(t); return true; }, pc, local: { sistema: { windows: true, modo: { preset: async () => 0 } } } });
    expect(said.join(' ')).toMatch(/não aceitou o modo Economia.*Fiz 2 de 3 partes\. Faltou: “abre o Spotify”/);
    expect(volume).toHaveBeenCalled();
    expect(r.action).toBe('error');
  });
  test('resposta estranha do Windows não vira número', async () => {
    for (const [out, wanted] of [['5', 5], ['desligado', 'desligado'], ['', 'sem-ddc'], ['erro 5', 'sem-ddc']]) expect(await monitorPreset(5, { run: async () => out, windows: true })).toBe(wanted);
  });
});
