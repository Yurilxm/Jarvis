import { jest } from '@jest/globals';
import { cleanForTranslation, translateMail } from '../src/email/translate.js';
import { createMessagesCard, parseCounts, senders } from '../src/painel/messages.js';
import { packScript } from '../src/pc/apps.js';
import { chatRequest, forgetChat, noteChatPerson, runChat } from '../src/pc/chat.js';
import { plainPerson, rememberNick } from '../src/pc/contacts.js';
import { notepadRequest } from '../src/pc/notepad.js';
import { pcRequest, rememberOpen } from '../src/pc/requests.js';
import { findPerson } from '../src/pc/who.js';
import { pcAction } from '../src/voice/pc.js';
import { localAction } from '../src/voice/local.js';
import { settle } from '../src/voice/self-correct.js';

const NAMES = ['Marisa', 'Bruno Lima', 'Carlos'];
/** WhatsApp de mentira: só acha nome que existe. */
const phone = (extra = {}) => jest.fn(async (app, o) => (o.op === 'buscar' ? { estado: 'ok', nomes: NAMES.filter((n) => n.toLowerCase().includes(o.nome.toLowerCase())), ...extra } : { estado: 'ok', antes: true, depois: false }));
const run = (r, drive, more = {}) => runChat(r, { drive, windows: true, ...more });
beforeEach(() => { forgetChat(); rememberNick('mãe', 'Marisa'); });

describe('visualizar: entra e sai da conversa', () => {
  test('a mensagem da mãe, pelo apelido', async () => {
    const drive = phone();
    const r = chatRequest('Minha mãe mandou mensagem. Visualiza só lá pra mim, por favor.');
    expect(r).toEqual({ acao: 'ver', app: 'whatsapp', nome: 'mãe' });
    expect((await run(r, drive)).fala).toBe('Pronto, visualizei a mensagem de Marisa e saí da conversa.');
    expect(drive.mock.calls.map(([, o]) => o.op)).toEqual(['buscar', 'ver']);
  });
  test('"agora visualiza pra mim" é de quem se falava', () => {
    expect(chatRequest('Tá, agora visualiza pra mim. Visualiza pra mim.')).toBeNull();
    noteChatPerson('Marisa');
    expect(chatRequest('Tá, agora visualiza pra mim. Visualiza pra mim.')).toMatchObject({ acao: 'ver', nome: 'Marisa' });
  });
  test('sem dizer de quem, pergunta', async () => {
    expect((await run(chatRequest('visualiza a mensagem no WhatsApp'), phone())).fala).toBe('De quem é a mensagem? Diga o nome.');
    expect(chatRequest('Da minha mãe.')).toMatchObject({ acao: 'ver', nome: 'minha mãe' });
  });
  test('se continuou como não lida, não diz que deu certo', async () => {
    const drive = jest.fn(async (app, o) => (o.op === 'buscar' ? { estado: 'ok', nomes: ['Marisa'] } : { estado: 'ok', antes: true, depois: true }));
    expect((await run({ acao: 'ver', app: 'whatsapp', nome: 'mãe' }, drive)).fala).toMatch(/ainda mostra/);
  });
  test.each(['visualiza o projeto', 'visualiza meus e-mails', 'não visualiza a mensagem da Ana', 'como eu visualizo uma mensagem?'])('%s não abre conversa', (s) => expect(chatRequest(s)?.acao).not.toBe('ver'));
});

describe('quem é a pessoa', () => {
  test.each([['pra um parceiro meu chamado Bruno', 'pra Bruno'], ['com um colega chamado Yvo', 'com Yvo'], ['pro meu amigo Bruno', 'pro Bruno'], ['pra uma amiga minha que se chama Ana', 'pra Ana'],
    ['manda pra Ana dizendo que um amigo meu chamado Bruno vem', 'manda pra Ana dizendo que um amigo meu chamado Bruno vem'], ['o contato é Ana', 'o contato é Ana'], ['fala com uma amiga minha', 'fala com uma amiga minha']])('%s', (a, b) => expect(plainPerson(a)).toBe(b));
  test.each([['Acha um parceiro meu chamado Bruno no WhatsApp', 'Bruno'], ['abre a conversa com um colega chamado Yvo', 'Yvo']])('%s abre a conversa', (s, nome) => expect(chatRequest(s)).toMatchObject({ acao: 'abrir', nome }));
  test.each(['procura o clima no Google', 'acha o filme Creed', 'abre a conversa com o ChatGPT'])('%s não é contato', (s) => expect(chatRequest(s)).toBeNull());
  test('as regras não acharam: a IA diz o nome, só com palavras ditas, e aí pergunta', async () => {
    const person = jest.fn(async () => 'Bruno Lima');
    const r = await run({ acao: 'enviar', app: 'whatsapp', nome: 'tal do Bruno Lima lá', texto: 'Oi', dito: 'manda pro tal do Bruno Lima lá: Oi' }, phone(), { person });
    expect(person.mock.calls[0][0]).not.toMatch(/Oi/); // o recado não vai
    expect(r.pergunta).toMatch(/Envio para Bruno Lima/);
    expect(await findPerson('acha o Bruno', { ask: async () => '{"nome":"Carlos"}' })).toBeNull();
    expect(await findPerson('acha o tal do Bruno', { ask: async () => '{"nome":"Bruno"}' })).toBe('Bruno');
  });
});

describe('gravar áudio', () => {
  test('"da minha mãe" responde para quem é', async () => {
    const drive = phone();
    expect((await run(chatRequest('Abre o WhatsApp e solta a gravação de áudio pra mim, por favor. Oi, mano.'), drive)).fala).toBe('Gravar para quem? Diga o nome.');
    expect((await run(chatRequest('Da minha mãe.'), drive)).gravar).toMatchObject({ acao: 'gravar', nome: 'Marisa' });
  });
  test('com jogo em tela cheia pergunta antes, e o "sim" abre por cima, calado', async () => {
    const drive = phone({ ocupado: true });
    const r = await run({ acao: 'gravar', app: 'whatsapp', nome: 'mãe' }, drive);
    expect(r.pergunta).toMatch(/tela cheia/);
    const speak = jest.fn();
    expect(await localAction({ tipo: 'conversa', pedido: r.pedido }, { speak, confirmed: true, deps: { conversa: { drive, windows: true } } })).toEqual({ action: 'quiet', mudo: true });
    expect(speak).not.toHaveBeenCalled();
    expect(drive.mock.calls.at(-1)[1]).toMatchObject({ op: 'gravar', porCima: true });
  });
});

describe('Bloco de Notas e a fala de quem pensa', () => {
  test('escreve só o texto na aba aberta', () => {
    rememberOpen('bloco de nota');
    expect(notepadRequest('Abre uma nova aba.')).toEqual({ acao: 'aba', nova: true });
    expect(notepadRequest(settle('Escreve pra mim nessa nova aba. É... Teste do Jarvis.'))).toEqual({ acao: 'escrever', nova: false, texto: 'Teste do Jarvis.' });
    expect(notepadRequest('abre uma nova aba no Chrome')).toBeNull();
  });
  test('"pra mim me" no fim não é nome de programa', () => expect(pcRequest('Abre o bloco de nota pra mim me')).toMatchObject({ acao: 'abrir', alvo: 'bloco de nota' }));
  test.each([[false, /^Abrindo Bloco/], [true, /atrás, para não atrapalhar/]])('tela ocupada: %s', async (ocupada, fala) => {
    const said = []; const placeWindow = jest.fn(async () => true);
    await pcAction({ acao: 'abrir', alvo: 'bloco de notas' }, { speak: async (t) => said.push(t), projects: [], pc: { windows: true, listApps: async () => [{ nome: 'Bloco de Notas', appId: 'x' }], launchApp: async () => true, findFolder: () => null, lookAtScreen: async () => ({ janela: '5', ocupada }), placeWindow } });
    expect(said[0]).toMatch(fala);
    expect(placeWindow).toHaveBeenCalledWith('Bloco de Notas', { janela: '5', ocupada });
  });
});

describe('cartão de mensagens', () => {
  test('conta pelo título e separa programa fechado de zero', () => {
    expect(parseCounts('15 -')).toEqual({ whatsapp: 15, discord: null });
    expect(parseCounts(null)).toEqual({ whatsapp: null, discord: null });
  });
  test('uma linha por pessoa, sem o texto', async () => {
    const list = [{ pacote: 'com.whatsapp', app: 'WhatsApp', de: 'Marisa', texto: 'segredo', em: 1 }, { pacote: 'com.whatsapp', app: 'WhatsApp', de: 'Marisa', texto: 'b', em: 3 }, { pacote: 'com.discord', app: 'Discord', de: 'Yvo', texto: 'c', em: 2 }, { pacote: 'com.google.android.youtube', app: 'YouTube', de: 'Canal', texto: '', em: 9 }];
    const card = await createMessagesCard({ count: async () => '2 0', toPhone: async () => `@avisos ${JSON.stringify(list)}` })();
    expect(card).toEqual({ whatsapp: 2, discord: 0, celular: true, pessoas: [{ app: 'whatsapp', de: 'Marisa', em: 3 }, { app: 'discord', de: 'Yvo', em: 2 }] });
    expect(senders(null)).toEqual([]);
  });
});

test('traduzir: código e link não vão, e texto já em português é avisado', async () => {
  expect(cleanForTranslation('Your verification code is 482913. https://x.com/abc')).toBe('Your verification code is [código]. [link]');
  expect(await translateMail('Olá', { ask: async () => 'JA_EM_PORTUGUES' })).toBeNull();
});

test('script comprido não passa do limite da linha de comando do Windows', () => {
  const long = 'x'.repeat(50000);
  const { command, parts } = packScript(long);
  expect(command.length).toBeLessThan(300);
  expect(Object.values(parts).join('')).toBe(long);
  expect(packScript('curto')).toEqual({ command: 'curto', parts: {} });
});
