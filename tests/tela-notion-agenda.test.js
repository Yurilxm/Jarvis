import fs from 'node:fs';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { dataPath } from '../src/config/paths.js';
import { closeApp } from '../src/pc/apps.js';
import { dueEvents, rememberEvent, withOwn } from '../src/pc/calendar-watch.js';
import { saveEvent } from '../src/pc/calendar-write.js';
import { nthItem, pickItem, runScreen, screenRequest, tapScreen } from '../src/pc/screen-control.js';
import { createScreenFeed } from '../src/pc/screen-feed.js';
import { rememberWeb, webRequest } from '../src/pc/web.js';
import { connectNotion, createTask, hasNotion, listTasks, setDone, trashTask } from '../src/notion/client.js';
import { forgetNotion, notionRequest, runNotion } from '../src/notion/requests.js';
import { localAction } from '../src/voice/local.js';

const item = (n, k = 0, x = {}) => ({ n, k, l: 300, t: 300, w: 200, a: 20, ...x });

describe('mexer na janela aberta', () => {
  test('acha pelo nome escrito, botão antes de texto; o que envia pergunta antes', async () => {
    const itens = [item('Entrar na sala', 20), item('Entrar'), item('Enviar mensagem')];
    expect(pickItem(itens, 'entrar').k).toBe(0);
    expect(pickItem(itens, 'banana')).toBeNull();
    const drive = jest.fn(async ({ op }) => (op === 'listar' ? { estado: 'ok', h: '7', janela: 'Teste', itens } : { estado: 'ok' }));
    const go = (t, x) => runScreen(typeof t === 'string' ? screenRequest(t) : t, { drive, windows: true, ...x });
    expect((await go('clica em entrar')).fala).toBe('Cliquei em Entrar.');
    drive.mockClear();
    const r = await go('clica em enviar');
    expect(r.pergunta).toMatch(/Clico em “Enviar mensagem”/);
    expect(drive).toHaveBeenCalledTimes(1);
    await go(r.pedido, { confirmed: true });
    expect(drive).toHaveBeenLastCalledWith(expect.objectContaining({ op: 'clicar', h: '7', item: itens[2] }));
  });

  test('"primeiro vídeo" pula o anúncio, que não tem duração no nome', () => {
    const links = [item('Compre agora o curso completo', 5, { t: 200 }), item('Aula de React 12 minutos', 5, { t: 400 }), item('Outra aula 3 minutos', 5, { t: 600 })];
    expect(nthItem({ itens: links, l: 0, t: 0, largura: 1900 }, 0).n).toMatch(/^Aula/);
  });

  test('clique sugerido pela IA sempre pergunta', async () => {
    const tela = { drive: jest.fn(), windows: true };
    const r = await localAction({ tipo: 'tela', pedido: screenRequest('aperta enter'), descricao: 'x' }, { speak: async () => {}, fromAI: true, deps: { tela } });
    expect(r.action).toBe('confirm');
    expect(tela.drive).not.toHaveBeenCalled();
  });

  test('toque do celular: só de 0 a 1', async () => {
    const run = jest.fn(async () => '');
    for (const p of [null, {}, { x: 2, y: 0 }, { x: '0.5', y: 0.5 }, { x: NaN, y: 0 }]) expect(await tapScreen(p, { run })).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(await tapScreen({ x: 0.5, y: 1, rolar: 99999 }, { run })).toBe(true);
    expect(JSON.parse(run.mock.calls[0][1].JARVIS_TOQUE)).toEqual({ x: 0.5, y: 1, rolar: 1200, vezes: 1 });
  });

  test('imagens da tela: um processo só; se ele cair, avisa e abre outro', async () => {
    const { EventEmitter } = await import('node:events');
    const made = [];
    const start = () => {
      const c = new EventEmitter();
      Object.assign(c, { stdout: Object.assign(new EventEmitter(), { setEncoding() {} }), stdin: Object.assign(new EventEmitter(), { write: () => setImmediate(() => (made.length === 1 && c.n++ ? c.emit('exit') : c.stdout.emit('data', 'aGk=\r\n'))) }), kill() {}, n: 0 });
      made.push(c);
      return c;
    };
    const feed = createScreenFeed({ start });
    expect(String(await feed())).toBe('hi');
    await expect(feed()).rejects.toThrow('sem imagem');
    expect(String(await feed())).toBe('hi');
    expect(made).toHaveLength(2);
    feed.stop();
  });

  test('fechar: diz a verdade quando a janela continua aberta', async () => {
    expect(await closeApp('valorant', { run: async () => '{"achou":1,"ficou":1}' })).toBe('aberto');
    expect(await closeApp('valorant', { run: async () => '{"achou":2,"ficou":0}' })).toBe(2);
    expect(await closeApp('valorant', { run: async () => '{"achou":0,"ficou":0}' })).toBe(0);
  });
});

test('pesquisa: "apaga o primeiro X e coloca Y" refaz a última', () => {
  rememberWeb({ site: 'youtube', navegador: 'brave', termo: 'Martim Marquim Inglaterra', url: 'x' });
  for (const f of ['apague o primeiro martim e coloca react', 'Você escreveu Martin Marquim Inglaterra, certo? Eu quero que você apague Martin, o primeiro, e escreva react']) expect(webRequest(f)).toMatchObject({ acao: 'pesquisar', site: 'youtube', navegador: 'brave', termo: 'react Marquim Inglaterra' });
  expect(webRequest('apaga a luz e coloca música')).toBeNull();
});

describe('agenda', () => {
  const MIN = 6e4;
  const now = new Date(2026, 11, 28, 14, 31).getTime();
  const at = (h, m = 0) => new Date(2026, 11, 28, h, m).getTime();
  const reuniao = { uid: 'a', titulo: 'Reunião', inicio: at(15), fim: at(16), diaTodo: false, local: '' };
  beforeEach(() => {
    fs.rmSync(dataPath('agenda-avisos.json'), { force: true });
    fs.mkdirSync(dataPath('.'), { recursive: true });
    fs.writeFileSync(dataPath('agenda.json'), JSON.stringify({ url: 'https://calendar.google.com/calendar/ical/x/private-abc/basic.ics' }));
  });

  test('avisa 30 e 5 minutos antes, uma vez cada, e quando aparece um novo', async () => {
    const run = (t, list, ids) => dueEvents({ now: t, events: async () => list, uids: async () => ids });
    expect((await run(now, [reuniao], ['a'])).map((x) => x.texto)).toEqual(['Reunião, em 29 minutos, às 15:00.']);
    expect(await run(now + MIN, [reuniao], ['a'])).toEqual([]);
    expect(await run(now + 25 * MIN, [reuniao], ['a'])).toHaveLength(1);
    const novo = { ...reuniao, uid: 'b', titulo: 'Dentista', inicio: at(20) };
    expect(await run(now + 26 * MIN, [reuniao, novo], ['a', 'b'])).toEqual([{ titulo: 'Novo na sua agenda', texto: 'Dentista, hoje, às 20:00.' }]);
    expect(await run(now + 27 * MIN, [reuniao, novo], ['a', 'b'])).toEqual([]);
    expect(fs.readFileSync(dataPath('agenda-avisos.json'), 'utf-8')).not.toMatch(/Dentista|Reunião/);
  });

  test('o que o Jarvis salvou aparece antes de o Google atualizar, sem repetir', () => {
    rememberEvent({ titulo: 'Prova', inicio: at(18), diaTodo: false }, now);
    expect(withOwn([], at(0), at(23), now)).toHaveLength(1);
    expect(withOwn([{ titulo: 'Prova', inicio: at(18) }], at(0), at(23), now)).toHaveLength(1);
  });

  test('salvar: passa ao navegador que está com a conta e lembra dele', async () => {
    const remember = jest.fn();
    const run = jest.fn(async ({ processo }) => (processo === 'chrome' ? 'ok' : 'sem-conta'));
    const opts = { open: async () => true, find: () => 'x', run, remember, config: () => ({ navegador: 'brave' }) };
    expect(await saveEvent('https://x', 'Prova', opts)).toEqual({ estado: 'ok', navegador: 'chrome' });
    expect(run.mock.calls.map(([o]) => o.processo)).toEqual(['brave', 'chrome']);
    expect(remember).toHaveBeenCalledWith({ navegadorAgenda: 'chrome' });
  });
});

describe('Notion', () => {
  const KEY = `ntn_${'x'.repeat(40)}`;
  const ID = (n) => `00000000-0000-0000-0000-00000000000${n}`;
  const title = (t) => ({ type: 'title', title: [{ plain_text: t }] });
  const server = jest.fn(async (url, { method, body }) => {
    const route = url.replace('https://api.notion.com/v1/', '');
    const data = body ? JSON.parse(body) : {};
    const reply = route === 'search' ? (data.filter.value === 'page' ? [{ id: ID(2), parent: { type: 'workspace' }, properties: { title: title('Casa') } }]
      : [{ id: ID(1), title: [{ plain_text: 'Tarefas' }], properties: { Nome: { name: 'Nome', type: 'title' }, Situação: { name: 'Situação', type: 'status', status: { options: [{ id: 'x', name: 'A fazer' }, { id: 'y', name: 'Concluído' }], groups: [{ option_ids: ['x'] }, { option_ids: ['y'] }] } } } }])
      : route.endsWith('/query') ? [{ id: ID(3), properties: { Nome: title('Estudar React'), Situação: { status: { name: 'A fazer' } } } }]
        : method === 'GET' && route.startsWith('blocks/') ? [{ id: ID(4), type: 'to_do', to_do: { checked: false, rich_text: [{ plain_text: 'Comprar café' }] } }] : undefined;
    return { ok: true, status: 200, json: async () => ({ results: reply }) };
  });
  const last = () => { const [url, o] = server.mock.calls.at(-1); return [o.method, url.split('/v1/')[1], o.body && JSON.parse(o.body)]; };
  beforeEach(() => { forgetNotion(); server.mockClear(); });

  test('só guarda um token que o Notion aceitou', async () => {
    fs.rmSync(dataPath('notion.json'), { force: true });
    expect(await connectNotion({ clipboard: async () => 'jarvis base colar', get: server })).toBe(false);
    await expect(connectNotion({ clipboard: async () => KEY, get: async () => ({ ok: false, status: 401 }) })).rejects.toThrow(/token/);
    expect(hasNotion()).toBe(false);
    expect(await connectNotion({ clipboard: async () => KEY, get: server })).toBe(true);
    expect(hasNotion()).toBe(true);
  });

  test('tabela com status e caixinhas: lê, conclui e manda para a lixeira', async () => {
    const list = await listTasks({ get: server });
    expect(list.map((x) => [x.texto, x.feita, x.onde])).toEqual([['Estudar React', false, 'Tarefas'], ['Comprar café', false, 'Casa']]);
    await setDone(list[0], true, { get: server });
    expect(last()).toEqual(['PATCH', `pages/${ID(3)}`, { properties: { Situação: { status: { name: 'Concluído' } } } }]);
    await setDone(list[1], true, { get: server });
    expect(last()).toEqual(['PATCH', `blocks/${ID(4)}`, { to_do: { checked: true } }]);
    await trashTask(list[0], { get: server });
    expect(last()).toEqual(['PATCH', `pages/${ID(3)}`, { in_trash: true }]);
    await createTask({ id: ID(1), tipo: 'linha', titulo: 'Nome' }, 'Ler', { get: server });
    expect(last()[2]).toMatchObject({ parent: { data_source_id: ID(1) }, properties: { Nome: { title: [{ text: { content: 'Ler' } }] } } });
    expect(() => trashTask({ id: '../users', tipo: 'linha' }, { get: server })).toThrow(/inválido/);
  });

  test('pergunta antes de alterar; "apaga ela" é a última citada', async () => {
    const tarefas = [{ id: ID(3), texto: 'Comprar café', feita: false }, { id: ID(4), texto: 'Comprar pão', feita: false }];
    const api = { hasNotion: () => true, listTasks: async () => tarefas, setDone: jest.fn(), trashTask: jest.fn() };
    const go = (t, x) => runNotion(typeof t === 'string' ? notionRequest(t, { linked: () => true }) : t, { api, open: jest.fn(), ...x });
    const r = await go('marca comprar café como concluída no Notion');
    expect(r.pergunta).toBe('Marco “Comprar café” como concluída no Notion?');
    expect(api.setDone).not.toHaveBeenCalled();
    await go(r.pedido, { confirmed: true });
    expect(api.setDone).toHaveBeenCalledWith(tarefas[0], true);
    expect((await go('apaga ela')).pergunta).toMatch(/^Apago “Comprar café”/);
    expect((await go('apaga a tarefa comprar do Notion')).fala).toMatch(/^Achei 2/);
    expect((await go('a segunda')).pergunta).toMatch(/Comprar pão/);
    expect(api.trashTask).not.toHaveBeenCalled();
  });

  test('sem o token, ensina a ligar; tarefa com número continua no Jira', async () => {
    const open = jest.fn();
    expect((await runNotion({ acao: 'listar' }, { api: { hasNotion: () => false }, open, program: async () => null, wait: () => {} })).fala).toMatch(/Novo token/);
    expect(notionRequest('conclui a tarefa 71', { linked: () => true })).toBeNull();
    expect(notionRequest('apaga a tarefa revisar contrato', { linked: () => false })).toBeNull();
  });
});
