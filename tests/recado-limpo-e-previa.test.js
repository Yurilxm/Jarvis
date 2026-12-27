import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { chatRequest, forgetChat, runChat } from '../src/pc/chat.js';
import { cutOrder, looksLikeOrderText } from '../src/pc/message-text.js';
import { notepadRequest } from '../src/pc/notepad.js';
import { PanelHub } from '../src/painel/hub.js';
import { dropAll } from '../src/voice/context.js';
import { handleText } from '../src/voice/handlers.js';
import { localRequest } from '../src/voice/local.js';

/**
 * Um pedido foi enviado como recado a uma pessoa de verdade: "Por favor. Fala. Oi,
 * tudo bem?". Aqui ficam esse caso e os sete tropeços da auditoria de 27/12, com
 * nomes inventados (o repositório é público). WhatsApp e IA são falsos.
 */
const PEOPLE = ['Ana', 'Ana Britto', 'Ana Lima', 'Simone', 'Carlos'];
function world({ people = PEOPLE, open = 'ok', ai } = {}) {
  const sent = [];
  const ops = [];
  const drive = jest.fn(async (app, o) => {
    ops.push(o.op);
    if (o.op === 'buscar') return { estado: 'ok', nomes: people };
    if (open !== 'ok') return { estado: open };
    if (o.op === 'enviar') sent.push([app, o.nome, o.texto]);
    return { estado: 'ok', visto: true };
  });
  const interpret = jest.fn(async () => ai ?? { answer: 'IA' });
  const extra = { local: { conversa: { drive, windows: true, read: async () => null, person: async () => null } }, interpret, projects: [], focus: async () => null, pc: { windows: true, power: jest.fn(), listApps: async () => [], launchApp: jest.fn() } };
  const run = jest.fn(async () => ({ code: 0, lines: [], cancelled: false, timedOut: false, error: null }));
  const hub = new PanelHub({ handle: (t, o) => handleText(t, { ...o, ...extra, run }) });
  const wait = async () => { const end = Date.now() + 3000; while (hub.busy && Date.now() < end) await new Promise((r) => setTimeout(r, 2)); };
  const say = async (...phrases) => { let from = 0; for (const p of phrases) { from = hub.messages.length; hub.say(p, { fromPhone: true }); await wait(); } return hub.messages.slice(from).filter((m) => m.de === 'jarvis').map((m) => m.texto).join(' '); };
  return { sent, ops, drive, interpret, hub, say, wait, extra, run };
}
let log;
beforeEach(() => { dropAll(); forgetChat(); log = jest.spyOn(console, 'log').mockImplementation(() => {}); });
afterEach(() => log.mockRestore());

describe('o caso da Ana: o pedido não entra no recado', () => {
  const OI = 'Oi, tudo bem?';
  // O Whisper põe os pontos em um lugar diferente a cada vez
  const HEARD = [
    'Jarvis, tem como você mandar mensagem para Ana lá, por favor? Fala, oi, tudo bem.',
    'Jarvis, tem como você mandar mensagem para Ana lá? Por favor. Fala. Oi, tudo bem?',
    'Tem como você mandar mensagem para Ana, por favor. Fala. Oi, tudo bem?', // a que vazou
    'Tem como você mandar mensagem para Ana. Por favor, fala oi, tudo bem.',
    'Manda mensagem pra Ana, por favor. Diz. Oi, tudo bem?',
    'Manda uma mensagem pra Ana, por favor? Manda. Oi, tudo bem?',
    'Manda mensagem pra Ana, por gentileza, escreve assim: oi, tudo bem?',
    'Você consegue mandar mensagem pra Ana lá no WhatsApp, por favor? Fala pra ela, oi, tudo bem?',
  ];
  test.each(HEARD)('%s', async (said) => {
    const w = world();
    const asked = await w.say(said);
    expect(asked).toBe('Há também Ana Britto e Ana Lima. Envio para Ana, no WhatsApp: “Oi, tudo bem?”?');
    expect(w.sent).toEqual([]); // nada sai sem o "sim"
    await w.say('sim');
    expect(w.sent.map((s) => s[2]).join(' ').replace('Oi tudo', 'Oi, tudo')).toBe(OI);
    expect(new Set(w.sent.map((s) => s[1]))).toEqual(new Set(['Ana']));
  });

  test.each([
    ['Manda mensagem pra Ana dizendo por favor me liga', 'Por favor me liga.'],
    ['Manda mensagem pra Ana: fala com o Carlos', 'Fala com o Carlos.'],
    ['Fala pra Ana que é pra ela mandar o documento', 'É pra ela mandar o documento.'],
    ['Manda mensagem pra Ana dizendo "por favor, fala com a minha mãe"', 'por favor, fala com a minha mãe'],
    ['Manda pra Ana, por favor, que eu chego às 9.', 'Eu chego às 9.'],
  ])('o que é recado continua: %s', async (said, texto) => {
    expect(chatRequest(said)?.texto).toBe(texto);
    const w = world();
    expect(await w.say(said)).toContain(`“${texto}”?`);
  });

  test('limpeza não estraga recado que começa com nome ou cumprimento', () => {
    expect(cutOrder('Fala, mano, beleza?')).toBe('Fala, mano, beleza?');
    expect(cutOrder('Por favor. Fala. Oi')).toBe('Oi');
    expect(cutOrder('Por favor me liga', true)).toBe('Por favor me liga');
  });
});

describe('guarda: texto com jeito de pedido não sai', () => {
  test.each(['Por favor. Fala. Oi', 'Fala', 'Jarvis, oi', 'Tem como você mandar um oi', 'Oi. Manda pra ela', 'Manda uma mensagem pra Ana dizendo oi', 'Escreve que eu cheguei'])('%s', (t) => expect(looksLikeOrderText(t)).toBe(true));
  test.each(['Oi, tudo bem?', 'Cheguei', 'Vou te mandar o documento', 'Obrigado por favorecer', 'Você pode me ligar?', 'O Jarvis tá funcionando', 'Falei com ele'])('%s é recado', (t) => expect(looksLikeOrderText(t)).toBe(false));

  test('nem com o "sim": o executor recusa e pede só o recado', async () => {
    const w = world();
    const opts = w.extra.local.conversa;
    const pedido = { acao: 'enviar', app: 'whatsapp', nome: 'Ana', certo: true, texto: 'Por favor. Fala. Oi, tudo bem?', dito: 'x' };
    for (const limpo of [undefined, true]) expect((await runChat({ ...pedido, limpo }, { ...opts, confirmed: true })).fala).toMatch(/^Não enviei nada: .*Diga só o recado para Ana\.$/);
    expect(w.sent).toEqual([]);
    expect(w.ops).toEqual([]);
    // Responde só com o recado: prévia de novo, e aí sim
    expect(await w.say('Oi, tudo bem?')).toBe('Envio para Ana, no WhatsApp: “Oi, tudo bem?”?');
  });

  test('texto montado pela IA passa pela mesma limpeza e pela prévia', async () => {
    const w = world();
    const r = await runChat({ acao: 'enviar', app: 'whatsapp', nome: 'Ana', texto: 'Por favor. Fala. Oi, tudo bem?', duvida: true, dito: 'vê se a Ana, por favor. Fala. Oi, tudo bem?' }, { ...w.extra.local.conversa, fromAI: true });
    expect(r.pergunta).toMatch(/Envio para Ana, no WhatsApp: “Oi, tudo bem\?”\?$/);
    expect(w.sent).toEqual([]);
  });
});

describe('a pessoa certa', () => {
  test('com homônimos, a resposta troca a pessoa e nunca vale como "sim"', async () => {
    for (const reply of ['quero a Ana Lima', 'sim, a Ana Lima', 'pode ser a Lima', 'não, é a Ana Lima']) {
      dropAll(); forgetChat();
      const w = world();
      await w.say('Manda mensagem pra Ana dizendo oi');
      expect(await w.say(reply)).toMatch(/Envio para Ana Lima, no WhatsApp: “Oi”\?$/);
      expect(w.sent).toEqual([]);
      await w.say('sim');
      expect(w.sent).toEqual([['whatsapp', 'Ana Lima', 'Oi']]);
    }
  });

  test('a resposta falada à pergunta do painel também', async () => {
    const w = world();
    await w.say('Manda mensagem pra Ana dizendo oi');
    expect(w.hub.answerSpoken('quero a Ana Lima')).toMatchObject({ respondida: true, aceita: false, corrigida: true });
    await w.wait();
    expect(w.hub.messages.at(-1).texto).toMatch(/Envio para Ana Lima/);
    expect(w.sent).toEqual([]);
  });

  test('sem ninguém com o nome exato, escolhe-se em uma lista', async () => {
    const w = world({ people: ['Ana Britto', 'Ana Lima'] });
    expect(await w.say('Manda mensagem pra Ana dizendo oi')).toMatch(/^Achei 2: Ana Britto; Ana Lima\. Qual deles\?/);
    expect(await w.say('Ana Lima')).toBe('Envio para Ana Lima, no WhatsApp: “Oi”?');
    expect(w.sent).toEqual([]);
  });

  test('um pedido novo com a pergunta aberta não vira o texto do anterior', async () => {
    const w = world();
    await w.say('Manda mensagem pro Carlos dizendo oi');
    expect(await w.say('Manda uma mensagem pra Simone dizendo cheguei')).toBe('Envio para Simone, no WhatsApp: “Cheguei”?');
    await w.say('sim');
    expect(w.sent).toEqual([['whatsapp', 'Simone', 'Cheguei']]);
  });
});

describe('os sete tropeços da auditoria', () => {
  test('1. "Coloca na minha tela agora", sem nada aberto há pouco: pergunta se é o painel', async () => {
    const w = world();
    expect(await w.say('Coloca na minha tela agora, por favor.')).toMatch(/^Coloco o painel na sua tela\?/);
    expect(w.interpret).not.toHaveBeenCalled();
    await w.say('sim');
    expect(JSON.stringify(w.run.mock.calls)).toContain('--frente');
  });

  test('2. "Manda oi para Simone no whatsapp": só "Oi", para ela', async () => {
    const w = world();
    expect(await w.say('Manda oi para Simone no whatsapp.')).toBe('Envio para Simone, no WhatsApp: “Oi”?');
    await w.say('sim');
    expect(w.sent).toEqual([['whatsapp', 'Simone', 'Oi']]);
  });

  test('3. "Você pesquisou tudo errado. Mas ok, desligar" encerra a conversa, não o computador', async () => {
    const w = world();
    const r = await handleText('Nossa, você pesquisou tudo errado. Mas ok, desligar.', { ...w.extra, speak: async () => {} });
    expect(r.action).toBe('cancel');
    expect(w.interpret).not.toHaveBeenCalled();
    expect(w.extra.pc.power).not.toHaveBeenCalled();
  });

  test('4. a queixa antes de "escreve no bloco de notas" não entra no texto', () => {
    const said = 'Você não escreveu. Escreve no bloco de notas pra mim, por favor, o teste do jarvis.';
    expect(notepadRequest(said)).toEqual({ acao: 'escrever', nova: false, texto: 'O teste do jarvis.' });
    expect(chatRequest(said)).toBeNull();
    expect(localRequest(said)?.tipo).toBe('notas');
  });

  test('5. quem conta que está em chamada no Discord não pediu nada, nem se a IA achar que sim', async () => {
    const said = 'Primeiro, ele ainda tá ativando sem chamar ele. Tem alguns momentos que ele acaba acionando e não pode. Ele só tem que quando eu acionar ele. Entendeu? Então, por exemplo, eu tô aqui gravando um áudio pra alguém, tô jogando, tô em call, sabe? Tô em call no Discord e do nada ele fica falando, entende';
    expect(chatRequest(said)).toBeNull();
    for (const call of [{ tool: 'enviar_mensagem', args: { app: 'discord' } }, { tool: 'ligar_para', args: { app: 'discord' } }, { tool: 'abrir_programa', args: { nome: 'Discord' } }]) {
      const w = world({ ai: { tools: [call] } });
      await w.say(said);
      expect(w.ops).toEqual([]);
      expect(w.extra.pc.launchApp).not.toHaveBeenCalled();
      expect(w.hub.pending).toBeFalsy();
    }
  });

  test('6. "abre a conversa com Ana Britto": abre a dela; se abrir outra, não faz nada e diz', async () => {
    const w = world();
    expect(await w.say('abre a conversa com Ana Britto no WhatsApp')).toBe('Abri a conversa com Ana Britto no WhatsApp.');
    expect(w.drive.mock.calls.at(-1)[1]).toMatchObject({ op: 'abrir', nome: 'Ana Britto' });
    expect(await world({ open: 'outra-conversa' }).say('abre a conversa com Ana Britto no WhatsApp')).toMatch(/não é a que você pediu/);
  });

  test('7. "Ana Brito", com um T, é a Ana Britto: a prévia mostra o nome salvo', async () => {
    const w = world();
    expect(await w.say('Manda mensagem pra Ana Brito falando assim: "O que você tá pensando em fazer nele?"')).toBe('Não achei “Ana Brito” escrito assim; o mais parecido é Ana Britto. Envio para Ana Britto, no WhatsApp: “O que você tá pensando em fazer nele?”?');
    expect(w.sent).toEqual([]);
    await w.say('sim');
    expect(w.sent).toEqual([['whatsapp', 'Ana Britto', 'O que você tá pensando em fazer nele?']]);
  });
});
