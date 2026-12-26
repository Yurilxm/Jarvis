import { jest } from '@jest/globals';
import { mailRequest, searchMail } from '../src/email/requests.js';
import { forgetChat, chatRequest } from '../src/pc/chat.js';
import { rememberNick } from '../src/pc/contacts.js';
import { notepadRequest, runNotepad } from '../src/pc/notepad.js';
import { rememberOpen } from '../src/pc/requests.js';
import { forgetWeb, rememberTabs, rememberWeb, webRequest } from '../src/pc/web.js';
import { runWindows, windowsRequest } from '../src/pc/windows.js';
import { sayNotifications } from '../src/phone/notifications.js';
import { phoneAction, phoneRequest } from '../src/phone/requests.js';
import { NO_ACTION, parseAssistantReply } from '../src/voice/assistant.js';
import { endsTalk, forgetFollowup, noteRequest, noteTalk, searchTalk } from '../src/voice/followup.js';
import { handleText } from '../src/voice/handlers.js';
import { hearingRequest, setHearing } from '../src/voice/hearing.js';
import { extractWebSearch } from '../src/voice/intentMatcher.js';
import { forgetMail, mailAction, mailTopic } from '../src/voice/mail.js';

const talk = async (text, reply, opts = {}) => {
  const said = [];
  const result = await handleText(text, { execute: true, hasTerminal: false, projects: [], focus: async () => null, interpret: async () => reply, speak: async (t) => { said.push(t); }, ...opts });
  return { ...result, said };
};
beforeEach(() => { forgetFollowup(); forgetWeb(); forgetChat(); forgetMail(); });

describe('"isso" é o assunto da conversa', () => {
  const ASK = 'Tem como você abrir isso no Google pra mim? Pra eu ver?';
  test('pesquisa o que a IA respondeu, com o nome certo', async () => {
    await talk('Se o dublador do Scano acabou falecendo.', { answer: 'Não tenho certeza. Quer que eu pesquise?', assunto: 'dublador do Escanor' });
    expect(searchTalk(ASK)).toEqual({ termo: 'dublador do Escanor', site: 'google' });
  });
  test('"sim" aceita a pesquisa que ele ofereceu', () => {
    noteTalk({ pergunta: 'x', assunto: 'dublador do Escanor', resposta: 'Não tenho certeza. Quer que eu pesquise?' });
    expect(searchTalk('Sim, por favor.')).toEqual({ termo: 'dublador do Escanor', site: 'google' });
    noteTalk({ pergunta: 'x', assunto: 'céu azul', resposta: 'É o espalhamento da luz.' });
    expect(searchTalk('Sim')).toBeNull();
  });
  test('sem o assunto da IA, usa a pergunta', () => {
    noteTalk({ pergunta: 'Me fala qual é a capital da Austrália?' });
    expect(searchTalk('pesquisa isso no YouTube')).toEqual({ termo: 'qual é a capital da Austrália', site: 'youtube' });
  });
  test.each(['abre o Google', 'pesquisa receita de bolo no Google', 'abre o Brave'])('%s não é sobre o assunto', (s) => {
    noteTalk({ pergunta: 'Quem descobriu o Brasil?' });
    expect(searchTalk(s)).toBeNull();
  });
  test('outro pedido no meio encerra o assunto', () => {
    noteTalk({ pergunta: 'Quem descobriu o Brasil?' }, 1000);
    noteRequest({ texto: 'abre o Notion', intent: 'pc' }, 2000);
    expect(searchTalk(ASK, 3000)).toBeNull();
  });
});

describe('"desligar" encerra a conversa', () => {
  test.each(['Jarvis, desligar.', 'Desligar', 'Javes, desligar. Fala Javes, desligar. A televisão? Não. Javes, desligar. Javes, desligar.', 'Nossa, você pesquisou tudo errado. Mas ok, desligar.', 'Não, não é isso que eu quero. Só quero que... Jarvis, desligar.'])('%s', async (s) => expect((await talk(s, { steps: ['desliga o computador'] })).action).toBe('cancel'));
  test.each(['Desliga o computador', 'desligar a TV', 'Desliga a TV. Pode desligar.', 'Manda mensagem pra Ana. Fala. Desligar', 'como eu faço para desligar'])('%s não', (s) => expect(endsTalk(s)).toBe(false));
  test('a IA não desliga o computador sem a pessoa falar nele', async () => {
    const r = await talk('Chega disso tudo, pode ir desligando aí', { steps: ['desliga o computador'] });
    expect(r.action).not.toBe('confirm');
  });
});

describe('o que a IA inventou não roda', () => {
  test('filme com minuto não vira lembrete', async () => {
    const r = await talk('A cabana pra mim no minuto 25.', { steps: ['me lembra em 25 minutos de a cabana'] });
    expect(r.said.join(' ')).not.toMatch(/aviso/);
  });
  test('"coloca ele na minha tela" não abre o painel', async () => {
    const r = await talk('Agora coloca ele na minha tela, por favor.', { match: { intent: 'painel', argv: ['painel', '--abrir'], matchedBy: 'ai' } });
    expect(r.intent).not.toBe('painel');
  });
  test.each(['Entendido, vou ajustar a sensibilidade da escuta para evitar ruídos.', 'Entendido, vou manter o volume como está.'])('promessa: %s', (texto) => expect(parseAssistantReply(JSON.stringify({ tipo: 'resposta', texto }))).toEqual({ answer: NO_ACTION }));
});

describe('conversa de fundo', () => {
  test.each([['Você nunca viu esse projeto. Deve ser bom poder dar oração.', NO_ACTION], ['Não tá nem dentro, tá me chamando telefone.', 'Desculpe, não entendi. Pode repetir?']])('%s fica sem resposta', async (s, answer) => expect(await talk(s, { answer })).toMatchObject({ action: 'none', said: [] }));
  test('escrito no painel, sempre responde', async () => expect((await talk('banana azul de ontem', { answer: NO_ACTION }, { fromKeyboard: true })).said).toEqual([NO_ACTION]));
  test('voz de longe nem vai para a IA', async () => {
    const interpret = jest.fn();
    expect((await talk('acho que ele foi embora ontem', null, { far: true, interpret })).action).toBe('none');
    expect(interpret).not.toHaveBeenCalled();
  });
  test('"está captando muito" muda a escuta de verdade', () => {
    const save = jest.fn();
    expect(hearingRequest('Está captando muito, muito bagulho.')).toEqual({ acao: 'perto' });
    expect(hearingRequest('ouve mais longe')).toEqual({ acao: 'longe' });
    expect(hearingRequest('tem muito barulho na rua hoje')).toBeNull();
    expect(setHearing({ acao: 'perto' }, { save })).toMatch(/perto do microfone/);
    expect(save).toHaveBeenCalledWith({ vozDePerto: true });
  });
});

describe('Bloco de Notas', () => {
  test.each([
    ['Faz um favor, abre uma nova aba lá no bloco de nota e escreve "Teste do Jarvis".', { acao: 'escrever', nova: true, texto: 'Teste do Jarvis' }],
    ['escreve comprar pão no bloco de notas', { acao: 'escrever', nova: false, texto: 'Comprar pão' }],
    ['abre outra aba no bloco de notas', { acao: 'aba', nova: true }],
  ])('%s', (s, r) => expect(notepadRequest(s)).toEqual(r));
  test('só abrir continua sendo do programa', () => expect(notepadRequest('abre o bloco de notas')).toBeNull());
  test('conta o que aconteceu', async () => {
    expect((await runNotepad({ acao: 'escrever', nova: true, texto: 'Oi' }, { windows: true, drive: async () => ({ estado: 'ok' }) })).fala).toBe('Escrevi em uma aba nova do Bloco de Notas.');
    expect((await runNotepad({ acao: 'escrever', nova: true, texto: 'Oi' }, { windows: true, drive: async () => ({ estado: 'foco' }) })).fala).toMatch(/não me deixou/);
  });
  test('"coloca ele na minha tela" traz o que acabou de abrir', async () => {
    rememberOpen('bloco de nota');
    const r = windowsRequest('Agora coloca ele na minha tela, por favor.');
    expect(r).toEqual({ acao: 'organizar', janelas: [{ alvo: 'bloco de nota', lugar: 'frente' }] });
    expect(await runWindows(r, { windows: true, apps: async () => [{ nome: 'Bloco de notas' }], run: async () => '[true]' })).toBe('Pronto: Bloco de notas na sua frente.');
    expect(windowsRequest('coloca React na frente')).toBeNull();
  });
});

describe('pesquisa', () => {
  test('sem o resto da pontuação', () => expect(extractWebSearch('Agora na aba do Dark Blues, pesquisa... TCK pra mim, por favor, lá no Google.')).toBe('TCK'));
  test('na aba de que se falava, no navegador dela', () => {
    rememberTabs('brave');
    expect(webRequest('Agora na aba, a única que sobrou, que é a do Dark Blues, pesquisa... TCK pra mim, por favor, lá no Google.')).toMatchObject({ acao: 'pesquisar', site: 'google', termo: 'TCK', navegador: 'brave' });
    rememberTabs(null);
  });
  test('a reclamação refaz a pesquisa, não vira o termo', () => {
    rememberWeb({ site: 'google', termo: 'TCK' });
    expect(webRequest('Não, mas você pesquisou TCK, vírgula vírgula lá. Eu queria que você tivesse pesquisado no Brave, lá onde que tá o YouTube já aberto.')).toEqual({ acao: 'pesquisar', site: 'google', termo: 'TCK', navegador: 'brave' });
  });
});

describe('mensagens e notificações', () => {
  const N = [{ app: 'Google', marca: 'google', de: 'Sol amanhã', texto: '33° / 26°' }, { app: 'WhatsApp', marca: 'whatsapp', de: 'Bruno Lima', texto: 'Feliz Natal' }, { app: 'WhatsApp', marca: 'whatsapp', de: 'Carlos', texto: 'Oba.' }, { app: 'YouTube', marca: 'youtube', de: 'Canal Tal', texto: 'Um vídeo enorme' }, { app: 'Gerenciamento de apps em segundo plano', marca: null, de: 'Sobre a restrição', texto: 'Toque' }];
  test('o recado não perde o "mano"', () => expect(chatRequest('Agora, o Bruno, ele me mandou mensagem, fala, manda mensagem pra ele falando Feliz Natal e tudo de bom pra sua família também, mano.')).toMatchObject({ nome: 'Bruno', texto: 'Feliz Natal e tudo de bom pra sua família também, mano.' }));
  test('as notificações são um resumo', () => {
    rememberNick('pai', 'Carlos');
    expect(sayNotifications(N)).toBe('Duas mensagens no WhatsApp, de Bruno Lima e do seu pai. Google: Sol amanhã. YouTube: Canal Tal. E mais um aviso.');
  });
  test.each(['O meu pai mandou mensagem, eu só quero que você visualize a mensagem, não precisa responder nada.', 'Visualiza a mensagem do meu pai lá no WhatsApp.', 'Vizualiza a mensagem do meu pai'])('%s', (s) => {
    expect(phoneRequest(s)).toBeNull();
    expect(chatRequest(s)).toMatchObject({ acao: 'ver', app: 'whatsapp', nome: 'pai' });
  });
  test.each(['Lê a mensagem do meu pai', 'mostra a mensagem do meu pai', 'o que o meu pai me mandou no WhatsApp?'])('%s é o texto da notificação', (s) => expect(phoneRequest(s)).toEqual({ acao: 'notificacoes', alvo: 'whatsapp', de: 'pai' }));
  test.each(['manda mensagem pro meu pai dizendo oi', 'mostra as mensagens do projeto', 'lê o e-mail do Bruno'])('%s não é notificação', (s) => expect(phoneRequest(s)).toBeNull());
  test('mostra só a dele, com o texto', async () => {
    rememberNick('pai', 'Carlos');
    const cards = jest.fn();
    const send = async () => `@avisos ${JSON.stringify(N.filter((n) => n.marca === 'whatsapp').map((n) => ({ ...n, pacote: 'com.whatsapp' })))}`;
    expect(await phoneAction({ acao: 'notificacoes', alvo: 'whatsapp', de: 'pai' }, { send, cards })).toBe('No WhatsApp, Carlos, seu pai, escreveu: Oba.');
    expect(cards.mock.calls[0][0]).toHaveLength(1);
    expect(await phoneAction({ acao: 'notificacoes', alvo: 'whatsapp', de: 'Ana' }, { send, cards })).toMatch(/^Não há mensagem de Ana/);
  });
});

describe('e-mail de que se está falando', () => {
  const items = [{ uid: 1, from: 'x@microsoft.com', fromName: 'Microsoft', subject: 'Your subscription', date: new Date(2026, 11, 25) }, { uid: 2, from: 'a@feira.com', fromName: 'Feira', subject: 'Vamos falar de prêmios', date: new Date(2026, 4, 30) }];
  test('"traduz" traduz, guarda qual é, e "lê o e-mail" lê o mesmo', async () => {
    const said = [];
    const opts = { speak: async (t) => { said.push(t); }, show: async () => true, focus: async () => null, onOutput: jest.fn(), mail: { load: () => items, body: (uid) => `texto ${uid}`, translate: async (t) => `traduzido ${t}` } };
    await mailAction(mailRequest('Tá vendo o último e-mail aí que eu recebi da Microsoft? Ele tá em inglês. Traduz ele pra mim, por favor.'), opts);
    expect(mailTopic()?.uid).toBe(1);
    expect(said[0]).toMatch(/Microsoft.*Vou traduzir/);
    expect(said[1]).toBe('traduzido texto 1');
    expect(opts.onOutput).toHaveBeenCalledWith('Tradução do e-mail', ['traduzido texto 1']);
    await mailAction(mailRequest('Então, você consegue ler o e-mail pra mim e me falar o que que é?', { recent: true }), opts);
    expect(said[2]).toMatch(/texto 1/);
    expect(searchMail(items, { palavras: ['microsoft'] })).toHaveLength(1);
  });
});
