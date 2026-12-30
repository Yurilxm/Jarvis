import { describe, expect, jest, test, beforeEach } from '@jest/globals';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { startFcc } from '../src/ai/fcc.js';
import { closestCommand } from '../src/cli-routing.js';
import { dataPath } from '../src/config/paths.js';
import { launchApp, launchUri, powershell } from '../src/pc/apps.js';
import { calendarRequest, runCalendar } from '../src/pc/calendar.js';
import { chatRequest, forgetChat, runChat } from '../src/pc/chat.js';
import { listOpened } from '../src/pc/opened.js';
import { createPointer, pointerLine } from '../src/pc/pointer.js';
import { cancelScheduled, listScheduled, schedule, sendDue } from '../src/pc/scheduled-messages.js';
import { forgetSubject } from '../src/pc/subject.js';
import { systemRequest } from '../src/pc/system.js';
import { createTask, taskHome } from '../src/notion/client.js';
import { notionRequest, runNotion } from '../src/notion/requests.js';
import { listDevices } from '../src/phone/adb.js';
import { phoneRequest } from '../src/phone/requests.js';
import { connectAdb, musicVolume, sendTv } from '../src/tv/control.js';
import { discover, parseNeighbors } from '../src/tv/discover.js';
import { runTv, tvRequest } from '../src/tv/requests.js';
import { isHomeIp, listTvs, saveTv } from '../src/tv/store.js';
import { openUrl } from '../src/voice/open-url.js';
import { handleText } from '../src/voice/handlers.js';
import { clearFailures, listFailures } from '../src/voice/failures.js';
import { NO_ACTION } from '../src/voice/assistant.js';
import * as rot from '../src/voice/routines.js';

const NOW = new Date(2026, 11, 25, 15).getTime(); // sexta-feira

describe('nada abre sozinho', () => {
  test('nos testes, nenhuma janela abre e nenhum script do Windows roda', async () => {
    expect(await launchUri('ms-settings:', { note: () => {} })).toBe(false);
    expect(await launchApp({ appId: 'x' })).toBe(false);
    expect(await openUrl('https://example.com')).toBe(false);
    await expect(powershell('1')).rejects.toThrow();
  });
  test('falar de configurações não abre as do Windows; pedir abre, e fica anotado', async () => {
    for (const f of ['configurações', 'as configurações ficaram boas', 'copia nas configurações do Google Agenda', 'eu já fiz as configurações do Discord', 'essas configurações do jogo estão ruins', 'abre as configurações do Discord', 'eu abri as configurações ontem', 'vai lá nas configurações do WhatsApp']) expect([f, systemRequest(f)?.acao]).not.toEqual([f, 'configuracoes']);
    for (const f of ['abre as configurações', 'entra nas configurações do Windows', 'quero que você abra as configurações do computador']) expect([f, systemRequest(f)?.acao]).toEqual([f, 'configuracoes']);
    await launchUri('ms-settings:sound', { run: async () => true });
    expect(listOpened().at(-1)).toMatchObject({ tela: 'ms-settings:sound' });
  });
  test('o fcc-server inicia sem abrir a página de administração', async () => {
    const run = jest.fn(() => Object.assign(new EventEmitter(), { pid: 1, unref() {}, kill() {} }));
    let up = false;
    await startFcc({ run, status: async () => { const r = { online: up }; up = true; return r; } });
    expect(run.mock.calls[0][2].env.FCC_OPEN_BROWSER).toBe('false');
  });
});

describe('TV', () => {
  test.each([
    ['liga a TV', { acao: 'tecla', tecla: 'ligar' }], ['Jarvis, desliga a televisão por favor', { acao: 'tecla', tecla: 'desligar' }], ['aumenta o volume da TV', { acao: 'tecla', tecla: 'mais', vezes: 5 }],
    ['abre a Netflix na TV', { acao: 'abrir', app: 'netflix' }], ['coloca o YouTube na televisão', { acao: 'abrir', app: 'youtube' }], ['procura a TV na rede', { acao: 'procurar' }],
    ['quero comprar uma TV', null], ['me fala da TV Globo', null], ['vi na TV que vai chover', null], ['me lembra de ligar a TV', null], ['liga o computador', null], ['não liga a TV', null],
  ])('%s', (frase, pedido) => expect(tvRequest(frase)).toEqual(pedido));

  test('só fala com a rede de casa, e só com teclas da lista', async () => {
    expect(['192.168.0.9', '10.0.0.2', '172.20.1.1'].every(isHomeIp)).toBe(true);
    expect(['8.8.8.8', '172.32.0.1', '192.168.0.9;reboot', '192.168.0', '192.168.0.300'].some(isHomeIp)).toBe(false);
    expect(() => saveTv({ nome: 'x', ip: '8.8.8.8', tipo: 'adb' })).toThrow();
    const run = jest.fn();
    await expect(sendTv({ ip: '192.168.0.9', tipo: 'adb' }, { tecla: '26; reboot' }, { run })).rejects.toThrow();
    await expect(sendTv({ ip: '8.8.8.8', tipo: 'adb' }, { tecla: 'ligar' }, { run })).rejects.toThrow();
    expect(run).not.toHaveBeenCalled();
  });

  test('Android: liga pelo adb e avisa quando a TV ainda não permitiu', async () => {
    const adb = (estado) => jest.fn(async (a) => (a[0] === 'devices' ? `List of devices attached\n192.168.0.9:5555\t${estado}\n` : ''));
    const run = adb('device');
    expect(await sendTv({ ip: '192.168.0.9', tipo: 'adb' }, { tecla: 'ligar' }, { run })).toBe('ok');
    expect(run).toHaveBeenLastCalledWith(['-s', '192.168.0.9:5555', 'shell', 'input', 'keyevent', '224']);
    expect(await connectAdb('192.168.0.9', { run: adb('unauthorized') })).toBe('permitir');
    expect(await sendTv({ ip: '192.168.0.9', tipo: 'adb' }, { app: 'netflix' }, { run: jest.fn(async () => { throw new Error('x'); }) })).toBe('sem-resposta');
  });

  test('Roku: um toque por vez, sem sair da rede de casa', async () => {
    const get = jest.fn(async () => ({ ok: true }));
    await sendTv({ ip: '192.168.0.8', tipo: 'roku' }, { tecla: 'mais', vezes: 3 }, { get });
    expect(get.mock.calls.map(([u]) => u)).toEqual(Array(3).fill('http://192.168.0.8:8060/keypress/VolumeUp'));
  });

  test('a busca separa o que dá para controlar e guarda quando é um só', async () => {
    expect(parseNeighbors('  192.168.0.9   00-32-3d-74-5b-00   dinâmico\n  192.168.0.255  ff-ff-ff-ff-ff-ff  estático\n 10.0.0.3 aa-bb-cc-dd-ee-ff', '192.168.0')).toEqual([{ ip: '192.168.0.9', mac: '00:32:3d:74:5b:00' }]);
    const near = async () => [{ ip: '192.168.0.7', mac: 'a' }, { ip: '192.168.0.9', mac: 'b' }];
    const find = () => discover({ card: () => ({ ip: '192.168.0.5', base: '192.168.0' }), knock: async () => {}, ssdp: async () => new Map(), neighbors: near, isOpen: async (ip, p) => ip.endsWith('.9') && (p === 5555 || p === 8008) });
    expect((await find()).map((x) => [x.ip, x.tipo])).toEqual([['192.168.0.9', 'adb'], ['192.168.0.7', null]]);
    const { fala } = await runTv({ acao: 'procurar' }, { find, connect: async () => 'permitir' });
    expect(fala).toMatch(/Sempre permitir/);
    expect(listTvs()).toEqual([{ nome: 'TV Box', ip: '192.168.0.9', tipo: 'adb' }]);
    // A TV aparece no adb, mas não é um celular no cabo
    expect(await listDevices({ run: async () => 'List\n192.168.0.9:5555\tdevice\nAAA\tdevice\n' })).toEqual([{ serial: 'AAA', estado: 'device' }]);
    fs.rmSync(dataPath('tv.json'));
    expect((await runTv({ acao: 'tecla', tecla: 'ligar' })).fala).toMatch(/Ainda não tenho uma TV/);
  });
});

describe('rotinas de casa', () => {
  test('aparecem para quem já tinha rotinas; apagada não volta', () => {
    rot.saveRoutine('estudo', ['abre o Chrome'], () => true);
    expect(Object.keys(rot.listRoutines())).toEqual(expect.arrayContaining(['estudo', 'cheguei em casa', 'cinema']));
    rot.removeRoutine('cinema');
    expect(rot.listRoutines().cinema).toBeUndefined();
    rot.saveRoutine('cinema', ['abre o Chrome'], () => true);
    expect(rot.listRoutines().cinema).toEqual(['abre o Chrome']);
  });
  test('cada passo é um pedido que já funciona sozinho', async () => {
    const { isKnown } = await import('../src/voice/local.js');
    fs.rmSync(dataPath('rotinas.json'), { force: true });
    for (const passos of Object.values(rot.listRoutines())) for (const p of passos) expect([p, isKnown(p)]).toEqual([p, true]);
  });
  test.each([['Jarvis, cheguei em casa', 'cheguei em casa'], ['modo cinema', 'cinema'], ['vou ver um filme', 'cinema']])('%s', (f, nome) => expect(rot.routineRequest(f)).toEqual({ acao: 'rodar', nome }));
  test.each(['ontem eu cheguei em casa tarde', 'quando cheguei em casa estava chovendo', 'que filme eu vejo hoje'])('conversa: %s', (f) => expect(rot.routineRequest(f)).toBeNull());
  test('sem TV, avisa e segue para os outros passos', async () => {
    const pc = { windows: true, volume: jest.fn(async () => ({ antes: 1, agora: 30, mudo: false })) };
    const said = [];
    rot.saveRoutine('cheguei em casa', ['liga a TV', 'coloca o volume em 30'], () => true);
    await handleText('cheguei em casa', { execute: true, hasTerminal: false, projects: [], focus: async () => null, speak: async (t) => { said.push(t); }, pc, local: { sistema: { windows: true, monitorOn: async () => 'ok' } } });
    expect(said.join('\n')).toMatch(/Ainda não tenho uma TV/);
    expect(said.join('\n').match(/modo Economia/g)).toHaveLength(1); // ainda sem aprender, diz uma vez como ensinar
    expect(pc.volume).toHaveBeenCalled();
  });
});

describe('mouse e teclado pelo celular', () => {
  test('só aceita o que é da lista, e o texto nunca vira comando', () => {
    for (const p of [null, {}, { x: 2, y: 0 }, { x: '0.5', y: 0.5 }, { x: NaN, y: 0 }, { tecla: 'win' }, { tecla: 'constructor' }, { texto: '' }, { texto: 'a'.repeat(501) }, { x: 0, y: 0, x2: 3, y2: 0 }]) expect(pointerLine(p)).toBeNull();
    expect(pointerLine({ x: 0.5, y: 1, duplo: true })).toBe('clique 0.50000 1.00000 2 esquerdo');
    expect(pointerLine({ x: 0.5, y: 1, botao: 'direito\ntexto x' })).toBe('clique 0.50000 1.00000 1 esquerdo');
    expect(pointerLine({ x: 0.5, y: 0, rolar: 99999 })).toBe('rolar 0.50000 0.00000 1200');
    expect(pointerLine({ x: 0, y: 0, x2: 1, y2: 1 })).toBe('arrastar 0.00000 0.00000 1.00000 1.00000');
    expect(pointerLine({ texto: 'oi\ntecla 13' })).toMatch(/^texto [\w+/=]+$/);
  });
  test('um processo para todos os toques; se o Windows recusar, avisa', async () => {
    const lines = [];
    const start = jest.fn(() => { const c = new EventEmitter(); return Object.assign(c, { stdout: Object.assign(new EventEmitter(), { setEncoding() {} }), stdin: Object.assign(new EventEmitter(), { write: (l) => { lines.push(l); setImmediate(() => c.stdout.emit('data', l.startsWith('tecla') ? '-\r\n' : 'ok\r\n')); } }), kill() {} }); });
    const tap = createPointer({ start });
    expect(await tap({ x: 0, y: 0 })).toBe(true);
    expect(await tap({ x: 9, y: 0 })).toBe(false);
    await expect(tap({ tecla: 'enter' })).rejects.toThrow();
    expect(start).toHaveBeenCalledTimes(1);
    expect(lines).toEqual(['clique 0.00000 0.00000 1 esquerdo\n', 'tecla 13\n']);
    tap.stop();
  });
  test('mensagem preparada no celular', () => {
    expect(phoneRequest('prepara uma mensagem no WhatsApp do celular dizendo chego às nove')).toEqual({ acao: 'mensagem', alvo: 'chego às nove' });
    expect(chatRequest('prepara uma mensagem no WhatsApp do celular dizendo chego às nove')).toBeNull();
  });
});

describe('mensagens agendadas', () => {
  beforeEach(() => { cancelScheduled(); forgetChat(); });
  const add = (nome, texto = 'oi') => schedule({ em: NOW + 36e5, app: 'whatsapp', nome, texto });
  const talk = async (frase, extra = {}) => runChat(chatRequest(frase, NOW), { windows: true, now: () => NOW, drive: jest.fn(), ...extra });

  test('cancela só a da pessoa; sem nome e com várias, pergunta qual', async () => {
    add('Ana'); add('Marisa');
    expect((await talk('cancela a mensagem agendada')).fala).toMatch(/São 2/);
    expect(listScheduled()).toHaveLength(2);
    expect((await talk('cancela a mensagem agendada para a Marisa')).fala).toBe('Cancelei a mensagem agendada para Marisa.');
    expect(listScheduled().map((m) => m.nome)).toEqual(['Ana']);
    add('Bia');
    expect((await talk('cancela todas as mensagens agendadas')).fala).toMatch(/Cancelei as 2/);
  });
  test('mudar a hora ou o texto pergunta antes', async () => {
    add('Ana', 'bom dia');
    const r = await talk('muda a mensagem agendada para a Ana para amanhã às 9');
    expect(r.pergunta).toMatch(/Ana: sábado, 26 de dezembro.*09:00, “bom dia”\?/);
    expect(listScheduled()[0].em).toBe(NOW + 36e5);
    await runChat(r.pedido, { windows: true, confirmed: true, now: () => NOW });
    expect(new Date(listScheduled()[0].em).getHours()).toBe(9);
    const t = await talk('troca o texto da mensagem agendada para a Ana para boa tarde');
    expect(t.pergunta).toMatch(/“boa tarde”\?/);
  });
  test('o painel caiu no meio do envio: avisa e não manda de novo', async () => {
    add('Ana');
    let during;
    sendDue({ now: NOW + 36e5, drive: () => { during = listScheduled(); return new Promise(() => {}); } });
    expect(during[0].enviando).toBeTruthy();
    const drive = jest.fn();
    expect(await sendDue({ now: NOW + 37e5, drive })).toEqual([expect.stringMatching(/Parei no meio.*Ana/)]);
    expect(drive).not.toHaveBeenCalled();
    expect(listScheduled()).toEqual([]);
  });
});

describe('agenda: remarcar', () => {
  beforeEach(() => forgetSubject());
  const e = { titulo: 'Reunião com o time', inicio: new Date(2026, 11, 26, 10).getTime(), fim: new Date(2026, 11, 26, 12).getTime(), diaTodo: false };
  const deps = (over) => ({ now: NOW, events: async () => [e], save: jest.fn(async () => ({ estado: 'ok' })), erase: jest.fn(async () => 'ok'), remember: jest.fn(), ...over });
  test('pergunta, cria no horário novo com a mesma duração e só então apaga o antigo', async () => {
    const r = calendarRequest('muda a reunião de amanhã para segunda às 15 horas', NOW);
    expect(r).toMatchObject({ acao: 'remarcar', palavras: ['reuniao'] });
    const d = deps();
    const ask = await runCalendar(r, d);
    expect(ask.pergunta).toMatch(/de sábado, 26 de dezembro, às 10:00 para segunda-feira, 28 de dezembro, às 15:00\?/);
    expect(d.save).not.toHaveBeenCalled();
    expect(await runCalendar(ask.pedido, { ...d, confirmed: true })).toMatch(/^Pronto/);
    expect(decodeURIComponent(d.save.mock.calls[0][0])).toContain('20261228T150000/20261228T170000');
    expect(d.erase).toHaveBeenCalled();
  });
  test('não salvou: o antigo fica', async () => {
    const d = deps({ events: async () => [{ ...e, titulo: 'Reunião da obra' }], save: async () => ({ estado: 'erro' }) });
    const { pedido } = await runCalendar(calendarRequest('passa a reunião de amanhã para as 16', NOW), d);
    expect(await runCalendar(pedido, { ...d, confirmed: true })).toMatch(/antigo continua/);
    expect(d.erase).not.toHaveBeenCalled();
  });
});

describe('Notion: prazo e prioridade', () => {
  test('entende a frase e pergunta com o que a lista aceita', async () => {
    const r = notionRequest('coloca pagar a luz até segunda no Notion com prioridade alta', { linked: () => true, now: NOW });
    expect(r).toEqual({ acao: 'criar', texto: 'pagar a luz', prazo: '2026-12-28', prioridade: 'alta' });
    expect(notionRequest('coloca comprar presente para a Ana no Notion', { linked: () => true, now: NOW })).toEqual({ acao: 'criar', texto: 'comprar presente para a Ana' });
    const api = { hasNotion: () => true, createTask: jest.fn(), taskHome: async () => ({ id: 'x', nome: 'Tarefas', tipo: 'linha', titulo: 'Nome', prazo: 'Prazo', prioridade: { coluna: 'Prioridade', tipo: 'select', opcoes: ['🔥 Alta', 'Baixa'] } }) };
    const ask = await runNotion(r, { api });
    expect(ask.pergunta).toBe('Crio “Pagar a luz”, até 28 de dezembro e com prioridade 🔥 Alta, em Tarefas, no Notion?');
    await runNotion(ask.pedido, { api, confirmed: true });
    expect(api.createTask.mock.calls[0].slice(1)).toEqual(['Pagar a luz', undefined, { prazo: '2026-12-28', prioridade: '🔥 Alta' }]);
    const plain = await runNotion(r, { api: { ...api, taskHome: async () => ({ id: 'x', nome: 'Tarefas', tipo: 'caixinha' }) } });
    expect(plain.pergunta).toMatch(/A lista não tem coluna de data nem essa opção de prioridade/);
  });
  test('grava nas colunas certas da tabela', async () => {
    const calls = [];
    const props = { Nome: { type: 'title', name: 'Nome' }, Feito: { type: 'checkbox', name: 'Feito' }, Prazo: { type: 'date', name: 'Prazo' }, Prioridade: { type: 'select', name: 'Prioridade', select: { options: [{ name: 'Alta' }] } } };
    const get = async (url, o) => { calls.push(JSON.parse(o.body ?? '{}')); return { ok: true, json: async () => ({ results: [{ id: '0'.repeat(32), title: [{ plain_text: 'Tarefas' }], properties: props }] }) }; };
    const home = await taskHome({ get, key: 'k' });
    await createTask(home, 'Luz', { get, key: 'k' }, { prazo: '2026-12-28', prioridade: 'Alta' });
    expect(calls.at(-1).properties).toMatchObject({ Prazo: { date: { start: '2026-12-28' } }, Prioridade: { select: { name: 'Alta' } } });
  });
});

describe('o que falha aparece', () => {
  test('pedido que a IA não entendeu vai para a auditoria; conversa, não', async () => {
    clearFailures();
    const opts = { execute: true, hasTerminal: false, projects: [], focus: async () => null, speak: async () => {}, interpret: async () => ({ answer: NO_ACTION }) };
    const old = process.env.JARVIS_AI_BASE_URL;
    process.env.JARVIS_AI_BASE_URL = 'http://127.0.0.1:1/v1';
    await handleText('abre aquele negócio lá do lado do outro', opts);
    await handleText('eu gosto muito de dias de chuva', opts);
    if (old === undefined) delete process.env.JARVIS_AI_BASE_URL; else process.env.JARVIS_AI_BASE_URL = old;
    expect(listFailures().map((f) => f.motivo)).toEqual(['não entendi']);
  });
  test('comando digitado errado sugere o certo', () => {
    expect(closestCommand('stauts')).toBe('status');
    expect(closestCommand('agnda')).toBe('agenda');
    expect(closestCommand('xyzxyz')).toBeNull();
  });
});

describe('volume da TV Box', () => {
  const dump = (n) => `- STREAM_SYSTEM:\n   Max: 7\n   Current: 400 (hdmi): 3\n   Devices: hdmi\n- STREAM_MUSIC:\n   Muted: false\n   Max: 15\n   Current: 2 (speaker): 11, 400 (hdmi): ${n}, 40000000 (default): 11\n   Devices: hdmi\n- STREAM_ALARM:\n   Max: 7`;
  const box = (sdk) => { let n = 6; return jest.fn(async (a) => { if (a[0] === 'devices') return '192.168.0.9:5555\tdevice\n'; if (a.includes('getprop')) return `${sdk}\n`; if (a.includes('service')) n = Number(a[a.indexOf('service') + 7]); return a.includes('dumpsys') ? dump(n) : ''; }); };
  const tv = { ip: '192.168.0.9', tipo: 'adb' };
  const calls = (run, what) => run.mock.calls.map(([a]) => a.join(' ')).filter((c) => c.includes(what));
  test('lê o volume do vídeo, no aparelho de som em uso', () => { expect(musicVolume(dump(6))).toEqual({ atual: 6, max: 15 }); expect(musicVolume('')).toBeNull(); });
  test('muda o do vídeo, um pouco por vez, e aceita um número de 0 a 100', async () => {
    const run = box(25);
    expect(await sendTv(tv, { tecla: 'mais', vezes: 5 }, { run })).toBe('ok');
    expect(await sendTv(tv, { valor: 40 }, { run })).toBe('ok');
    expect(calls(run, 'service call audio').map((c) => c.match(/i32 3 i32 (\d+)/)[1])).toEqual(['8', '6']);
    expect(calls(run, 'keyevent')).toEqual([]);
  });
  test('em outra versão do Android, usa as teclas', async () => {
    const run = box(30);
    expect(await sendTv(tv, { tecla: 'menos', vezes: 2 }, { run })).toBe('ok');
    expect(calls(run, 'keyevent')).toHaveLength(1);
    expect(await sendTv(tv, { valor: 40 }, { run })).toBe('sem-volume');
    expect(calls(run, 'service call')).toEqual([]);
  });
  test('Netflix de celular na TV Box', async () => {
    const run = jest.fn(async (a) => (a[0] === 'devices' ? '192.168.0.9:5555\tdevice\n' : a.includes('com.netflix.mediaclient') ? 'Events injected: 1' : 'No activities found'));
    expect(await sendTv(tv, { app: 'netflix' }, { run })).toBe('ok');
  });
  test('"coloca o volume da TV em 40"', () => expect(tvRequest('coloca o volume da TV em 40')).toEqual({ acao: 'volume', valor: 40 }));
});
