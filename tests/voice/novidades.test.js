import { jest } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let home; let h; let read; let cal; let rot; let dit; let win; let disk; let base; let agent; let clone; let status; let cards; let web;
const old = process.env.JARVIS_DEV_DIR;
beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-novo-'));
  process.env.JARVIS_DEV_DIR = home;
  h = await import('../../src/voice/handlers.js');
  read = await import('../../src/pc/calendar-read.js');
  cal = await import('../../src/pc/calendar.js');
  rot = await import('../../src/voice/routines.js');
  dit = await import('../../src/pc/dictation.js');
  win = await import('../../src/pc/windows.js');
  disk = await import('../../src/pc/disk.js');
  base = await import('../../src/workspace/personal-context.js');
  agent = await import('../../src/workspace/agent.js');
  clone = await import('../../src/workspace/clone-project.js');
  status = await import('../../src/ai/status.js');
  cards = await import('../../src/painel/cards.js');
  web = await import('../../src/pc/web.js');
});
afterAll(() => {
  if (old === undefined) delete process.env.JARVIS_DEV_DIR; else process.env.JARVIS_DEV_DIR = old;
  fs.rmSync(home, { recursive: true, force: true });
});
beforeEach(() => { dit.stopDictation(); jest.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => jest.restoreAllMocks());

const talk = async (text, extra = {}) => {
  const said = [];
  const r = await h.handleText(text, { execute: true, hasTerminal: false, projects: [], focus: async () => null, interpret: async () => { throw new Error('a IA não devia ser chamada'); }, speak: async (t) => { said.push(t); }, ...extra });
  return { r, said: said.join(' ') };
};

const ICS = `BEGIN:VCALENDAR
VERSION:2.0
BEGIN:VTIMEZONE
TZID:America/Sao_Paulo
BEGIN:STANDARD
DTSTART:19700101T000000
TZOFFSETFROM:-0300
TZOFFSETTO:-0300
END:STANDARD
END:VTIMEZONE
BEGIN:VEVENT
UID:a
DTSTART;TZID=America/Sao_Paulo:20261201T090000
DTEND;TZID=America/Sao_Paulo:20261201T093000
RRULE:FREQ=DAILY
EXDATE;TZID=America/Sao_Paulo:20261226T090000
SUMMARY:Daily
END:VEVENT
BEGIN:VEVENT
UID:a
RECURRENCE-ID;TZID=America/Sao_Paulo:20261225T090000
DTSTART;TZID=America/Sao_Paulo:20261225T110000
DTEND;TZID=America/Sao_Paulo:20261225T113000
SUMMARY:Daily mais tarde
END:VEVENT
BEGIN:VEVENT
UID:b
DTSTART:20261225T180000Z
DTEND:20261225T190000Z
SUMMARY:Médico
END:VEVENT
BEGIN:VEVENT
UID:c
STATUS:CANCELLED
DTSTART:20261225T200000Z
DTEND:20261225T210000Z
SUMMARY:Cancelado
END:VEVENT
END:VCALENDAR`.replace(/\n/g, '\r\n');
const at = (s) => Date.parse(s);
const LINK = 'https://calendar.google.com/calendar/ical/eu%40exemplo.com/private-0123abc/basic.ics';

describe('agenda', () => {
  test('lê repetições, exceções, fuso e ignora cancelados', () => {
    const day = (d) => read.eventsBetween(ICS, at(`2026-12-${d}T00:00:00-03:00`), at(`2026-12-${d}T23:59:59-03:00`)).map((e) => [e.titulo, new Date(e.inicio).toISOString()]);
    expect(day(25)).toEqual([['Daily mais tarde', '2026-12-25T14:00:00.000Z'], ['Médico', '2026-12-25T18:00:00.000Z']]);
    expect(day(26)).toEqual([]);
    expect(day(27)).toEqual([['Daily', '2026-12-27T12:00:00.000Z']]);
  });

  test('só guarda o endereço secreto do Google, e ele não aparece em erro', async () => {
    const get = jest.fn(async () => ({ ok: true, status: 200, text: async () => ICS }));
    for (const bad of ['', 'https://exemplo.com/a.ics', LINK.replace('calendar.google.com', 'calendar.google.com.mau.com'), LINK.replace('https', 'http')]) expect(await read.connectCalendar({ url: bad, get })).toBe(false);
    expect(get).not.toHaveBeenCalled();
    await expect(read.connectCalendar({ url: LINK, get: async () => ({ ok: false, status: 404 }) })).rejects.toThrow(/^(?!.*0123abc)/);
    expect(read.hasCalendar()).toBe(false);
    expect(await read.connectCalendar({ url: LINK, get })).toBe(true);
    expect(get).toHaveBeenCalledWith(LINK, expect.objectContaining({ redirect: 'error' }));
    expect(cal.calendarRequest('minha agenda de hoje')).toMatchObject({ acao: 'ler', quando: 'Hoje' });
    expect(read.disconnectCalendar()).toBe(true);
    expect(cal.calendarRequest('minha agenda de hoje')).toBeNull(); // sem agenda, segue o resumo do dia
  });

  test('sem agenda ligada, explica como ligar; com ela, conta tudo sem a IA', async () => {
    expect((await talk('o que eu tenho amanhã?')).said).toMatch(/Endereço secreto/);
    const r = { de: at('2026-12-25T00:00:00-03:00'), ate: at('2026-12-26T00:00:00-03:00'), quando: 'Amanhã' };
    const said = await read.tellAgenda(r, { events: async (a, b) => read.eventsBetween(ICS, a, b), reminders: () => [{ texto: 'pagar a luz', em: r.de + 36e5 }] });
    expect(said).toMatch(/2 compromissos: .*Daily mais tarde; .*Médico\. E um lembrete meu: .*pagar a luz/);
  });
});

describe('rotinas', () => {
  test('"modo trabalho" faz os passos em ordem, com as mesmas regras', async () => {
    rot.saveRoutine('trabalho', ['coloca o volume em 30', 'desliga o computador', 'aumenta o volume'], () => true);
    const pc = { windows: true, volume: jest.fn(async () => ({ antes: 20, agora: 30, mudo: false })), power: jest.fn(async () => true) };
    const { r } = await talk('ativa o modo trabalho', { pc });
    expect(pc.volume).toHaveBeenCalledTimes(1);
    expect(r.action).toBe('confirm'); // desligar continua perguntando
    expect(pc.power).not.toHaveBeenCalled();
  });

  test('criar confere cada passo; trocar e apagar perguntam', async () => {
    await expect(talk('cria a rotina estudo com voa até a lua e abre o Chrome')).resolves.toMatchObject({ r: { action: 'error' } });
    expect(rot.listRoutines().estudo).toBeUndefined();
    await talk('cria a rotina estudo com abre o Chrome e coloca o volume em 20');
    expect(rot.listRoutines().estudo).toEqual(['abre o Chrome', 'coloca o volume em 20']);
    expect(() => rot.saveRoutine('laco', ['modo trabalho'], () => true)).toThrow(/Não sei/);
    expect((await talk('apaga a rotina estudo')).r.action).toBe('confirm');
    expect(rot.listRoutines().estudo).toBeDefined();
  });

  test('modo escuro e modo ditado não são rotinas', () => {
    for (const f of ['modo escuro', 'modo ditado', 'cria um projeto com rotina de treino']) expect(rot.routineRequest(f)).toBeNull();
  });
});

describe('ditado', () => {
  test('digita o que ouve, sem IA nem comando, até pedir para parar', async () => {
    const typed = [];
    const local = { ditado: { windows: true, type: async (t = '') => { if (t) typed.push(t); return { ok: true }; } } };
    await talk('digita o que eu falar', { local });
    expect(dit.dictating()).toBe(true);
    const { r } = await talk('desliga o computador e apaga tudo', { local });
    expect(r).toMatchObject({ action: 'done', silent: true });
    expect(typed.join('')).toMatch(/desliga o computador e apaga tudo/i);
    await talk('para de digitar', { local });
    expect(dit.dictating()).toBe(false);
  });
});

describe('janelas e disco', () => {
  test('entende os lados e avisa o que não está aberto', async () => {
    expect(win.windowsRequest('Chrome na esquerda, VS Code na direita').janelas.map((j) => j.lugar)).toEqual(['esquerda', 'direita']);
    expect(win.windowsRequest('vira na esquerda depois da ponte e na direita')).toBeNull();
  });

  test('mede e não apaga nada', async () => {
    const dir = path.join(home, 'grande');
    fs.mkdirSync(dir);
    fs.writeFileSync(path.join(dir, 'a.bin'), Buffer.alloc(1000));
    expect(disk.human(1.5 * 1024 ** 3)).toBe('1,5 GB');
    expect(disk.diskRequest('apaga os arquivos temporários')).toBeFalsy();
    expect(fs.existsSync(path.join(dir, 'a.bin'))).toBe(true);
  });
});

describe('base de contexto em todo projeto', () => {
  test('projeto novo e existente levam a base, e ninguém consegue tirá-la', async () => {
    base.addText('Prefiro TypeScript e textos em português.', 'preferencias');
    expect(base.personalContext('qualquer coisa', home)).toMatch(/Prefiro TypeScript/);
    const { brief } = await agent.prepareTask({ project: { name: 'x', path: home }, goal: 'fazer login', context: '', mode: 'planejar' });
    const task = fs.readFileSync(brief, 'utf-8');
    expect(task).toMatch(/Leia inteiro antes de propor/);
    expect(task).toMatch(/Prefiro TypeScript/);
  });

  test('clonar só do GitHub, sem token no endereço, e a pasta parcial some', async () => {
    const dest = path.join(home, 'copia');
    const run = jest.fn(async () => { fs.mkdirSync(dest, { recursive: true }); throw new Error('falhou'); });
    await expect(clone.cloneProject({ url: 'https://github.com/a/b' }, dest, { token: 'ghp_segredo', run })).rejects.toThrow();
    expect(fs.existsSync(dest)).toBe(false);
    expect(JSON.stringify(run.mock.calls.map((c) => c[0]))).not.toContain('ghp_segredo');
  });
});

describe('painel', () => {
  test('a IA mostrada é a que respondeu, e a pausa mostra a reserva', () => {
    const providers = [{ id: 'proxy:a', modelo: 'google/gemini-3.1-flash-lite', local: true }, { id: 'proxy:b', modelo: 'nvidia/nemotron-3.5-lightning', local: true }];
    const args = { providers, server: { online: true }, fcc: true, now: 1000 };
    const before = status.aiStatus(args);
    status.notePause('proxy:a', 61000, false);
    const after = status.aiStatus(args);
    expect(after.atual).not.toEqual(before.atual);
  });

  test('exclusão concluída avisa na hora, uma vez só', () => {
    let orders = 1; let index = 1; let now = 0;
    const changed = cards.createMailPulse({ index: () => index, orders: () => orders, now: () => now });
    changed();
    expect(changed()).toBeFalsy();
    orders = 2;
    expect(changed()).toBeTruthy();
    expect(changed()).toBeFalsy();
    now = 60000; index = 2;
    expect(changed()).toBeTruthy();
  });

  test('canal da Kick: o endereço só sai da busca se for um nome válido', async () => {
    const get = async () => ({ json: async () => ({ channels: [{ slug: '../mau' }, { slug: 'tck10' }] }) });
    expect(await web.findChannel('kick', 'TCK', { get })).toEqual({ url: 'https://kick.com/tck10', nome: 'tck10' });
    expect(await web.findChannel('kick', 'TCK', { get: async () => { throw new Error('sem rede'); } })).toBeNull();
  });
});
