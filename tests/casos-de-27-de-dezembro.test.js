import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { dataPath } from '../src/config/paths.js';
import { clearPanelLink, exchangeContext, writePanelLink } from '../src/painel/link.js';
import { PanelHub } from '../src/painel/hub.js';
import { createMessagesCard } from '../src/painel/messages.js';
import { createPanelServer } from '../src/painel/server.js';
import { closestOpen } from '../src/pc/apps.js';
import { chatRequest, forgetChat, noisyCopy } from '../src/pc/chat.js';
import { fixProgram, pcRequest, rememberOpen } from '../src/pc/requests.js';
import { resumeRequest } from '../src/tv/watch.js';
import { dropAll, peek, put } from '../src/voice/context.js';
import { handleText } from '../src/voice/handlers.js';
import { localRequest, splitChat } from '../src/voice/local.js';
import { removeTv, saveTv } from '../src/tv/store.js';

/** O que falhou de verdade em 27/12, fala por fala. A janela do WhatsApp, a TV e a IA são falsas. */
const PEOPLE = ['Rafael', 'Fellipe Souza', 'Felipe Lima', 'Ana'];
const FIRST = 'E aí, mano? Vai jogar? Estou on.';
function world({ visto = true, achou = true, ai, open = [], tv } = {}) {
  const sent = [];
  const closed = [];
  const drive = jest.fn(async (app, o) => {
    if (o.op === 'buscar') return { estado: 'ok', nomes: PEOPLE };
    if (o.op === 'conferir') return { estado: 'ok', visto, achou };
    if (o.op === 'enviar') sent.push([o.nome, o.texto]);
    return { estado: 'ok', visto: true, ...(o.op === 'ver' ? { antes: true, depois: false } : {}) };
  });
  const pc = {
    windows: true, listApps: async () => [{ nome: 'Google Chrome', appId: 'Chrome' }], launchApp: async () => true, browserTabs: async () => 1,
    openWindows: async () => open.map((nome) => ({ nome })), closeApp: jest.fn(async (n) => { const hit = [...open, 'Google Chrome'].includes(n); if (hit) closed.push(n); return hit ? 1 : 0; }),
    volume: async () => ({ antes: 20, agora: 30, mudo: false }), power: async () => true,
  };
  const interpret = jest.fn(async () => ai ?? { answer: 'A IA RESPONDEU' });
  const extra = { local: { conversa: { drive, windows: true }, ...(tv ? { tv } : {}) }, pc, interpret, projects: [], focus: async () => null };
  const hub = new PanelHub({ handle: (t, o) => handleText(t, { ...o, ...extra }) });
  const say = async (...phrases) => {
    let from = 0;
    for (const p of phrases) {
      from = hub.messages.length;
      expect(hub.say(p, { fromPhone: true })).toBe(true);
      const end = Date.now() + 3000;
      while (hub.busy && Date.now() < end) await new Promise((r) => setTimeout(r, 2));
    }
    return hub.messages.slice(from).filter((m) => m.de === 'jarvis').map((m) => m.texto).join(' ');
  };
  return { sent, closed, drive, interpret, hub, say, pc };
}
let log;
beforeEach(() => { dropAll(); forgetChat(); log = jest.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => { log.mockRestore(); fs.rmSync(dataPath('voice.json'), { force: true }); });

describe('1. abrir e fechar com letra trocada e sem repetir o nome', () => {
  test.each([['chorme', 'chrome'], ['google chorme', 'google chrome'], ['discrod', 'discord'], ['whatsap', 'whatsapp'], ['spotfy', 'spotify'], ['setam', 'steam'], ['crome', 'chrome']])('%s é %s', (said, name) => { expect(fixProgram(said)).toBe(name); });
  test.each(['grave', 'bloco de notas', 'chamada', 'trave', 'opala'])('%s fica como está', (name) => { expect(fixProgram(name)).toBe(name); });

  test('"fecha o chorme" fecha o Chrome', async () => {
    const w = world();
    expect(await w.say('Fecha o chorme')).toBe('Fechei o Google Chrome.');
  });

  test.each(['Agora fecha', 'agora pode fechar', 'pode fechar', 'fecha', 'agora fecha ele', 'fecha agora'])('"%s" fecha o que acabou de abrir', async (frase) => {
    const w = world();
    await w.say('Abre o chorme');
    expect(await w.say(frase)).toBe('Fechei o Google Chrome.');
    expect(w.interpret).not.toHaveBeenCalled();
  });

  test('sem nada aberto há pouco, ou com outro assunto depois, não fecha nada', () => {
    expect(pcRequest('agora fecha')).toBeNull();
    rememberOpen('chrome', Date.now() - 1000);
    put('tv');
    expect(pcRequest('agora fecha')).toBeNull();
    expect(pcRequest('agora fecha a porta')?.alvo).not.toBe('chrome');
  });

  test('programa fora da lista: acha a janela aberta de nome quase igual, só se for uma', async () => {
    const w = world({ open: ['Blender', 'Bloco de Notas'] });
    expect(await w.say('fecha o blendre')).toBe('Fechei o Blender.');
    expect(closestOpen('blendre', [{ nome: 'Blender' }, { nome: 'Blender Player' }])).toBeNull();
    expect(closestOpen('jogo', [{ nome: 'Fogo' }])).toBeNull();
  });
});

describe('2. sair da conta do Discord', () => {
  test.each(['Desligar da minha conta do Discord por favor', 'desliga a minha conta do Discord', 'encerra a sessão do Discord', 'desconecta do Discord', 'faz log off no Discord', 'logout do Discord', 'sai do meu login do Discord', 'Desloga da minha conta do Discord'])('%s: pergunta antes', async (frase) => {
    const w = world();
    expect(await w.say(frase)).toMatch(/^Saio da conta do Discord/);
    expect(w.drive).not.toHaveBeenCalled();
    await w.say('não');
    expect(w.drive).not.toHaveBeenCalled();
  });
  test.each(['fecha o Discord', 'desliga o Discord', 'não desloga da minha conta do Discord', 'desliga o som do Discord'])('%s não é sair da conta', (frase) => { expect(chatRequest(frase)?.acao).not.toBe('sair'); });
});

describe('3. recibo, conferência e repetição no WhatsApp', () => {
  test('o mesmo recado de novo pergunta, com a hora do primeiro, e o "não" não apaga o recibo', async () => {
    const w = world();
    await w.say('Manda uma mensagem pro Rafael dizendo: Isso', 'sim');
    for (let i = 0; i < 2; i++) {
      expect(await w.say('Manda uma mensagem pro Rafael dizendo: isso.')).toMatch(/^Já enviei “Isso” para Rafael, no WhatsApp, às \d\d:\d\d\. Envio de novo\?$/);
      await w.say('não');
    }
    expect(w.sent).toHaveLength(1);
    expect(await w.say('você enviou mesmo?')).toMatch(/^Enviei sim/);
  });

  test('outro texto, ou outra pessoa, sai normalmente', async () => {
    const w = world();
    await w.say('Manda uma mensagem pro Rafael dizendo: Isso', 'sim', 'Manda uma mensagem pro Rafael dizendo: Beleza', 'sim', 'Manda uma mensagem pra Ana dizendo: Beleza', 'sim');
    expect(w.sent).toEqual([['Rafael', 'Isso'], ['Rafael', 'Beleza'], ['Ana', 'Beleza']]);
  });

  test.each(['Verifica se realmente vc respondeu.', 'vê se a mensagem foi enviada', 'confere se você mandou mesmo', 'você respondeu o Rafael?', 'qual foi a última mensagem que você mandou?'])('%s: olha a conversa e responde', async (frase) => {
    const w = world();
    expect(await w.say('Manda uma mensagem pro Rafael dizendo: Isso', 'sim', frase)).toMatch(/^Enviei sim, às .*Rafael.*“Isso”/);
    expect(w.sent).toHaveLength(1);
  });

  test('diz a verdade quando não dá para conferir', async () => {
    const w = world({ visto: false, achou: false });
    expect(await w.say('Verifica se realmente vc respondeu')).toMatch(/^Não enviei nenhuma mensagem/);
    expect(await w.say('Manda uma mensagem pro Rafael dizendo: Isso', 'sim', 'verifica se você respondeu')).toMatch(/não está à vista/);
    expect(await w.say('você respondeu a Ana?')).toMatch(/^Não enviei nada para Ana.*Rafael/);
    expect(await w.say('ele já leu?')).toMatch(/não consigo ver/);
    expect(await w.say('apaga a mensagem que você enviou')).toMatch(/não apago mensagens/);
    expect(w.sent).toHaveLength(1);
  });

  test.each(['verifica se o Rafael respondeu', 'vê se chegou mensagem', 'verifica se você enviou o e-mail'])('%s é outro pedido', (frase) => { expect(chatRequest(frase)?.acao).not.toBe('conferir'); });

  test('enviar e visualizar avisam o cartão; conversar, não', async () => {
    const w = world();
    const cards = [];
    w.hub.on('cartao', (e) => cards.push(e.dados));
    await w.say('bom dia para todos aqui');
    expect(cards).toEqual([]);
    await w.say('Manda uma mensagem pro Rafael dizendo: Isso');
    const before = cards.length;
    await w.say('sim');
    expect(cards.length).toBe(before + 1); // saiu agora
    await w.say('visualiza a mensagem da Ana');
    expect(cards.length).toBe(before + 2);
    expect(new Set(cards)).toEqual(new Set(['mensagens']));
  });

  test('o que a escuta enviou, em outro processo, também atualiza o painel', async () => {
    const hub = new PanelHub({ handle: jest.fn() });
    const got = jest.fn();
    hub.on('cartao', got);
    const server = createPanelServer({ hub, voice: Object.assign(new EventEmitter(), { status: () => ({ voz: 'desligado' }) }), cards: {} });
    writePanelLink(await server.listen(0));
    const at = Date.now();
    await exchangeContext({ enviada: { at, valor: { em: at, app: 'whatsapp', nome: 'Rafael', texto: 'Isso', visto: true } } });
    await exchangeContext({});
    clearPanelLink();
    await server.close();
    expect(got).toHaveBeenCalledTimes(1);
    expect(peek('enviada').nome).toBe('Rafael');
  });

  test('o cartão mostra o recibo, tira quem foi respondido e pergunta de novo ao celular', async () => {
    let clock = 1000000;
    const toPhone = jest.fn(async () => `@avisos ${JSON.stringify([{ app: 'WhatsApp', pacote: 'com.whatsapp', de: 'Rafael', texto: 'vai jogar?', em: 900000 }, { app: 'WhatsApp', pacote: 'com.whatsapp', de: 'Ana', texto: 'oi', em: 900000 }])}`);
    let sent = null;
    const card = createMessagesCard({ count: async () => '2 0', toPhone, sent: () => sent, now: () => clock });
    expect((await card()).pessoas).toHaveLength(2);
    clock += 1000;
    sent = { app: 'whatsapp', nome: 'Rafael', texto: 'Isso', em: clock, visto: true };
    card.soon();
    const now = await card();
    expect(now.enviada).toEqual({ app: 'whatsapp', para: 'Rafael', texto: 'Isso', em: clock, conferida: true });
    expect(now.pessoas.map((p) => p.de)).toEqual(['Ana']);
    expect(toPhone).toHaveBeenCalledTimes(2);
  });
});

describe('4. "essa mesma mensagem"', () => {
  const start = async (w) => { await w.say(`Manda uma mensagem pro Rafael dizendo: ${FIRST}`, 'sim'); expect(w.sent.map((s) => s[1]).join(' ')).toBe(FIRST); };

  test("vai igual, letra por letra, para o Felipe com dois L's", async () => {
    const w = world();
    await start(w);
    const before = w.sent.length;
    const said = await w.say("manda essa mesma mensagem agora pro Felipe com dois L's");
    if (/\?$/.test(said)) await w.say('sim');
    expect(new Set(w.sent.slice(before).map((s) => s[0]))).toEqual(new Set(['Fellipe Souza']));
    expect(w.sent.slice(before).map((s) => s[1]).join(' ')).toBe(FIRST);
  });

  test.each(['manda a mesma mensagem pra Ana', 'manda a mesma coisa pra Ana', 'envia esse mesmo texto para a Ana', 'manda também pra Ana', 'manda pra Ana também'])('%s', async (frase) => {
    const w = world();
    await start(w);
    const before = w.sent.length;
    await w.say(frase);
    expect(w.sent).toHaveLength(before);
    await w.say('sim');
    expect(w.sent.slice(before).map((s) => s[1]).join(' ')).toBe(FIRST);
    expect(w.sent.at(-1)[0]).toBe('Ana');
  });

  test('repetiu falando, e o microfone ouviu "Stone": vale o texto que já saiu, com pergunta', async () => {
    const w = world();
    await start(w);
    const before = w.sent.length;
    const said = await w.say('Manda uma mensagem pra Ana dizendo: E aí, mano? Vai jogar? Stone.');
    expect(said).toContain('Estou on');
    expect(said).not.toContain('Stone');
    expect(w.sent).toHaveLength(before);
  });

  test('diferença de verdade não é ruído', () => {
    expect(noisyCopy(FIRST, 'E aí, mano? Vai jogar? Stone')).toBe(true);
    expect(noisyCopy('Hoje eu chego às 8', 'Hoje eu chego às 9')).toBe(false);
    expect(noisyCopy('Você vai jogar amanhã?', 'Você vai jogar hoje?')).toBe(false);
    expect(noisyCopy('Oi, tudo bem?', 'Oi, tudo certo?')).toBe(false);
  });

  test('com texto novo na frase, vale o novo; sem nada enviado, pergunta o que escrever', async () => {
    const w = world();
    expect(await w.say('manda essa mesma mensagem pra Ana')).toBe('O que eu escrevo para Ana?');
    forgetChat();
    await start(w);
    await w.say('manda essa mensagem pra Ana: chego já', 'sim');
    expect(w.sent.at(-1)).toEqual(['Ana', 'Chego já']);
  });

  test('"troca X por Y" muda só o pedaço', async () => {
    const w = world();
    expect(await w.say('Manda uma mensagem pra Ana dizendo: vai jogar? Stone', 'troca Stone por estou on')).toMatch(/jogar\? estou on/i);
  });

  test('o recado guardado nunca vai para a IA', async () => {
    const w = world();
    await start(w);
    await w.say('me explica o que é um buraco negro');
    expect(JSON.stringify(w.interpret.mock.calls)).not.toMatch(/mano|Rafael/);
  });
});

describe('5. dois pedidos na mesma frase', () => {
  test.each([
    ['Visualiza a mensagem do Rafael e coloca onde eu parei em os originais', ['Visualiza a mensagem do Rafael', 'coloca onde eu parei em os originais']],
    ['Visualiza a mensagem do Rafael e manda um oi pra ele', ['Visualiza a mensagem do Rafael', 'manda um oi pra ele']],
    ['aumenta o volume e visualiza a mensagem do Rafael', ['aumenta o volume', 'visualiza a mensagem do Rafael']],
    ['Visualiza a mensagem do Rafael e curte', ['Visualiza a mensagem do Rafael', 'curte na mensagem de Rafael']],
    ['Visualiza a mensagem do Rafael e manda mensagem pra Ana dizendo que eu chego já e coloca a água pra ferver', ['Visualiza a mensagem do Rafael', 'manda mensagem pra Ana dizendo que eu chego já e coloca a água pra ferver']],
    ['Visualiza a mensagem do Rafael e marca como lida', []],
    ['Curte a última mensagem do Rafael, coloca um coraçãozinho', []],
    ['Abre o WhatsApp e visualiza a mensagem do Rafael', []],
    ['Manda mensagem pra Ana dizendo oi e coloca a mesa', []],
  ])('%s', (frase, partes) => { expect(splitChat(frase)).toEqual(partes); });

  test('faz as duas e conta cada uma', async () => {
    const w = world();
    const said = await w.say('Visualiza a mensagem do Rafael e aumenta o volume');
    expect(said).toMatch(/visualizei a mensagem de Rafael/);
    expect(said).toMatch(/30/);
  });

  test('uma que falha não impede a outra, e o final diz o que faltou', async () => {
    const w = world();
    w.pc.volume = async () => { throw new Error('O som não respondeu.'); };
    const said = await w.say('Aumenta o volume e visualiza a mensagem do Rafael');
    expect(said).toMatch(/som não respondeu.*visualizei a mensagem de Rafael.*Fiz 1 de 2 partes\. Faltou: “Aumenta o volume”/);
  });

  test('"não" a uma parte conta o que ficou por fazer', async () => {
    const w = world();
    w.pc.browserTabs = async () => 5;
    expect(await w.say('fecha o Chrome e aumenta o volume', 'não')).toBe('Tudo bem, não fiz isso nem o resto: “aumenta o volume”.');
  });
});

describe('6. "onde eu parei" é na TV', () => {
  const tv = { hasTv: true, known: () => [] };
  test.each([['coloca onde eu parei nos originais', 'originais'], ['coloca onde eu parei em os originais', 'originais'], ['continua os originais de onde eu parei', 'originais']])('%s', (t, nome) => { expect(resumeRequest(t, tv)).toEqual({ acao: 'continuar', retomar: true, nome }); });
  test.each(['coloca onde eu parei nos originais na netflix', 'abre onde eu parei nos originais no computador', 'abre onde eu parei no curso de react', 'volta onde eu parei no relatorio', 'coloca onde eu parei no navegador', 'coloca onde eu parei'])('%s não', (t) => { expect(resumeRequest(t, tv)).toBeNull(); });
  test('a frase inteira de verdade: visualiza no WhatsApp e continua na TV, sem IA nem navegador', async () => {
    saveTv({ nome: 'TV Box', ip: '192.168.0.9', tipo: 'adb' });
    try {
      expect(localRequest('Coloca onde eu parei nos originais', {})).toMatchObject({ tipo: 'tv', pedido: { acao: 'assistir', pedido: { acao: 'continuar', retomar: true, nome: 'originais' } } });
      const opened = jest.fn(() => ({ focus: async () => { throw new Error('sem TV no teste'); } }));
      const w = world({ tv: { reach: async (t) => ({ estado: 'pronta', tv: t }), open: opened } });
      const said = await w.say('Visualiza a mensagem do Rafael e coloca onde eu parei em os originais');
      expect(said).toMatch(/visualizei a mensagem de Rafael.*TV/);
      expect(opened).toHaveBeenCalledTimes(1);
      expect(w.interpret).not.toHaveBeenCalled();
    } finally { removeTv('192.168.0.9'); }
  });
  test('sem TV cadastrada, não inventa', () => { expect(resumeRequest('coloca onde eu parei nos originais', { ...tv, hasTv: false })).toBeNull(); });

  test('a IA não abre a Netflix se a pessoa não falou nela', async () => {
    const w = world({ ai: { tools: [{ tool: 'abrir_site', args: { site: 'netflix' } }] } });
    w.pc.openUrl = jest.fn(async () => true);
    expect(await w.say('Coloca onde eu parei nos originais')).toMatch(/^Não entendi/);
    expect(w.pc.openUrl).not.toHaveBeenCalled();
  });
});
