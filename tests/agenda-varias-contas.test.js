import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { checkAgenda, runChecks, summarizeCheckup } from '../src/checkup.js';
import { calendarLinks, connectCalendar, disconnectCalendar, forgetCalendar, readEvents, tellAgenda } from '../src/pc/calendar-read.js';
import { dueEvents } from '../src/pc/calendar-watch.js';

const link = (n) => `https://calendar.google.com/calendar/ical/conta${n}/private-${n}abc/basic.ics`;
const ics = (...events) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events.map((e) => `BEGIN:VEVENT\r\n${e.join('\r\n')}\r\nEND:VEVENT\r\n`).join('')}END:VCALENDAR\r\n`;
const OLD = ics(['UID:velho', 'DTSTART:20210412T120000Z', 'DTEND:20210412T130000Z', 'SUMMARY:Aula antiga']);
const REMEDIO = ['UID:remedio', 'DTSTART;VALUE=DATE:20260128', 'DTEND;VALUE=DATE:20260129', 'RRULE:FREQ=MONTHLY;INTERVAL=1;WKST=SU;BYMONTHDAY=28', 'SUMMARY:Remédio da cachorra'];
const NEW = ics(REMEDIO, ['UID:dentista', 'DTSTART:20261230T180000Z', 'DTEND:20261230T190000Z', 'SUMMARY:Dentista']);
const reply = (text) => ({ ok: true, status: 200, text: async () => text });
const get = jest.fn(async (url) => reply(url === link(1) ? OLD : NEW));
const at = (d, h = 9) => new Date(2026, 11, d, h).getTime();
const events = (from, to) => readEvents(from, to, { get });

beforeEach(async () => { disconnectCalendar(); get.mockClear(); await connectCalendar({ url: link(1), get }); });

describe('duas contas do Google', () => {
  test('a segunda se junta à primeira, sem repetir, e o remédio de todo dia 28 aparece', async () => {
    expect((await events(at(28, 0), at(29, 0)))).toEqual([]);
    await connectCalendar({ url: link(2), get });
    await connectCalendar({ url: link(2), get });
    expect(calendarLinks()).toEqual([link(1), link(2)]);
    for (const month of [0, 6, 11]) expect((await events(new Date(2026, month, 28).getTime(), new Date(2026, month, 29).getTime())).map((e) => [e.titulo, e.diaTodo])).toEqual([['Remédio da cachorra', true]]);
  });

  test('avisa do remédio às 8h do dia 28, uma vez, e não chama de novos os da conta recém-ligada', async () => {
    const due = (now) => dueEvents({ now, events });
    expect(await due(at(27))).toEqual([]);
    await connectCalendar({ url: link(2), get });
    expect(await due(at(27, 10))).toEqual([]);
    expect(await due(at(28, 7))).toEqual([]);
    expect(await due(at(28, 8))).toEqual([{ titulo: 'Agenda de hoje', texto: 'Remédio da cachorra.' }]);
    expect(await due(at(28, 9))).toEqual([]);
  });

  test('uma conta fora do ar não esconde a outra, e isso é dito', async () => {
    await connectCalendar({ url: link(2), get });
    forgetCalendar();
    const half = (from, to) => readEvents(from, to, { get: async (u) => (u === link(1) ? { ok: false, status: 404 } : reply(NEW)) });
    const r = await runChecks({ now: at(28), checks: [['Agenda', (now) => checkAgenda(now, { events: half })]] });
    expect(r.itens.map((i) => i.titulo)).toEqual(['Hoje: Remédio da cachorra', 'Uma das suas agendas não respondeu', 'Quarta-feira, 30: Dentista']);
    expect(JSON.stringify(r)).not.toMatch(/private-/);
    expect(await tellAgenda({ de: at(28, 0), ate: at(29, 0), quando: 'Hoje' }, { events: half, reminders: () => [], now: at(28) })).toMatch(/Remédio da cachorra.*pode faltar algo/);
    forgetCalendar();
    await expect(readEvents(at(28), at(29), { get: async () => { throw new Error('x'); } })).rejects.toThrow(/internet/);
  });
});

describe('cartão "Hoje"', () => {
  const item = (d, titulo, h) => ({ titulo, inicio: h ? at(d, h) : at(d, 0), fim: h ? at(d, h + 1) : at(d + 1, 0), diaTodo: !h });
  const read = async (list, now) => (await checkAgenda(now, { linked: () => true, events: async () => list })).map((i) => `${i.nivel} ${i.titulo} ${i.detalhe}`);
  test('hoje e três dias para a frente; o que já terminou sai', async () => {
    expect(await read([item(28, 'Reunião', 8), item(28, 'Remédio'), item(29, 'Mercado', 15), item(31, 'Festa')], at(28, 12))).toEqual(['atencao Hoje: Remédio Agenda · dia todo', 'info Amanhã: Mercado Agenda · às 15:00', 'info Quinta-feira, 31: Festa Agenda · dia todo']);
    expect(await read([], at(28))).toEqual(['ok Nada na agenda Hoje e nos próximos 3 dias']);
    expect(await checkAgenda(at(28), { linked: () => false })).toEqual([]);
  });
  test('pede até o fim do terceiro dia, e o check-up falado cita o de hoje', async () => {
    const ask = jest.fn(async () => [item(28, 'Remédio')]);
    const r = await runChecks({ now: at(28), checks: [['Agenda', (now) => checkAgenda(now, { linked: () => true, events: ask })]] });
    expect(ask).toHaveBeenCalledWith(at(28, 0), new Date(2027, 0, 1).getTime());
    expect(summarizeCheckup(r)).toMatch(/Hoje: Remédio/);
  });
});
