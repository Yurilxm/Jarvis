import { jest } from '@jest/globals';
import { EventEmitter } from 'node:events';
import { senders } from '../src/painel/messages.js';
import { VoiceLink } from '../src/painel/voice.js';
import { launchApp } from '../src/pc/apps.js';
import { chatRequest, forgetChat, runChat } from '../src/pc/chat.js';
import { notepadRequest } from '../src/pc/notepad.js';
import { pcRequest, rememberOpen } from '../src/pc/requests.js';
import { showProgram } from '../src/pc/show.js';
import { goToTab } from '../src/pc/tabs.js';
import { webAction } from '../src/pc/web.js';
import { windowsRequest } from '../src/pc/windows.js';
import { promisesAction } from '../src/voice/assistant.js';
import { splitSteps } from '../src/voice/local.js';
import { essence } from '../src/voice/mail.js';
import { pcAction } from '../src/voice/pc.js';

beforeEach(() => { forgetChat(); rememberOpen(undefined, 0); });

describe('Bloco de Notas, conversa de 26/12', () => {
  test.each([
    ['Abre o bloco de notas e abre uma aba nova pra mim e escreve teste do jarvis, por favor.', true, 'Teste do jarvis'],
    ['Você não escreveu. Escreve no bloco de notas pra mim, por favor, o teste do jarvis.', false, 'O teste do jarvis.'],
  ])('%s', (s, nova, texto) => {
    expect(notepadRequest(s)).toEqual({ acao: 'escrever', nova, texto });
    expect(splitSteps(s, {})).toEqual([]);
  });
  test('continua no bloco aberto, e não rouba mensagem nem redação', () => {
    rememberOpen('bloco de notas');
    expect(notepadRequest('Sim, escreve e teste dos jarvis, por favor.')).toEqual({ acao: 'escrever', nova: false, texto: 'Teste dos jarvis' });
    for (const s of ['escreve uma mensagem pra Ana', 'escreve um poema sobre o mar', 'não escreve nada']) expect(notepadRequest(s)).toBeNull();
  });
  test('a IA não pode dizer que vai fazer', () => {
    for (const s of ['Entendido. Vou escrever e testar o conteúdo solicitado.', 'Claro, vou escrever o teste do Jarvis no Bloco de Notas para você.']) expect(promisesAction(s)).toBe(true);
    for (const s of ['Vou explicar: o céu é azul por causa da luz.', 'Claro! Vou te contar uma piada.', 'O sol nasce no leste.']) expect(promisesAction(s)).toBe(false);
  });
});

describe('o que já está aberto', () => {
  test('"fecha ele" é o que acabou de abrir, e "coloca na minha tela" também', () => {
    rememberOpen('hades 2');
    expect(pcRequest('Agora fecha ele')).toMatchObject({ acao: 'fechar', alvo: 'hades 2' });
    expect(windowsRequest('Agora coloca na minha tela, por favor.')).toEqual({ acao: 'organizar', janelas: [{ alvo: 'hades 2', lugar: 'frente' }] });
  });
  test('programa aberto não ganha outra janela, a não ser que a pessoa peça', async () => {
    const said = []; const launch = jest.fn(async (_a, o) => (o?.novo ? true : 'aberto'));
    const deps = { speak: async (t) => said.push(t), pc: { windows: true, listApps: async () => [{ nome: 'Bloco de Notas', appId: 'n' }], launchApp: launch, findFolder: () => null } };
    await pcAction(pcRequest('abre o bloco de notas'), deps);
    await pcAction(pcRequest('abre outro bloco de notas'), deps);
    expect(said).toEqual(['O Bloco de Notas já estava aberto. Coloquei na sua frente.', 'Abrindo Bloco de Notas.']);
  });
  test('o nome vai ao ajudante, que procura a janela antes de abrir', async () => {
    const send = jest.fn(async () => 'aberto');
    const run = (nomes) => showProgram('explorer.exe', ['x'], { nome: 'Brave', nomes }, { send, windows: true });
    expect(await run(['Brave'])).toBe('aberto');
    expect(JSON.parse(Buffer.from(send.mock.calls[0][0], 'base64')).nomes).toEqual(['Brave']);
    const calls = []; await launchApp({ nome: 'X', appId: 'x' }, { run: async (...a) => { calls.push(a); return true; } });
    expect(calls).toHaveLength(1);
  });
  test('site já em uma aba: vai até ela; pesquisa abre normalmente', async () => {
    const open = jest.fn(async () => true); const goTo = jest.fn(async () => true); const find = () => 'x';
    expect((await webAction({ acao: 'abrir', site: 'youtube' }, { open, goTo, find })).speech).toBe('O YouTube já estava aberto. Fui até a aba.');
    expect(open).not.toHaveBeenCalled();
    await webAction({ acao: 'pesquisar', site: 'youtube', termo: 'gatos' }, { open, goTo, find });
    expect(open).toHaveBeenCalledTimes(1);
  });
  test('acha a aba pelo nome do site no título', async () => {
    let re; const drive = async (o) => { re = new RegExp(o.padrao); return { estado: 'ok' }; };
    expect(await goToTab('YouTube', 'brave', { drive, windows: true })).toBe(true);
    expect(['YouTube', '(3) YouTube', 'Gatos - YouTube', 'Gatos - YouTube - Uso de memória: 90 MB', 'Como baixar do YouTube grátis'].map((t) => re.test(t))).toEqual([true, true, true, true, false]);
  });
});

describe('reagir a uma mensagem', () => {
  const phone = (estado = 'ok') => jest.fn(async (_a, o) => (o.op === 'buscar' ? { estado: 'ok', nomes: ['Bruno', 'Ana'] } : { estado }));
  const go = (s, drive) => runChat({ ...chatRequest(s), dito: s }, { drive, windows: true, person: async () => null });
  test('coraçãozinho na última mensagem', async () => {
    const drive = phone();
    expect((await go('Você consegue curtir a última mensagem do Bruno, colocar um coraçãozinho?', drive)).fala).toBe('Pronto, coloquei ❤️ na última mensagem de Bruno.');
    expect(drive.mock.calls.at(-1)[1]).toMatchObject({ op: 'reagir', nome: 'Bruno', emoji: '❤️' });
  });
  test('conta a verdade quando não deu', async () => {
    expect((await go('curte a mensagem do Bruno', phone('ja-reagiu'))).fala).toMatch(/já tem 👍/);
    expect((await go('curte a mensagem do Bruno', phone('nao-reagiu'))).fala).toMatch(/não consegui confirmar/);
  });
  test.each(['manda um coração pra Ana', 'manda pra Ana: curte a mensagem', 'curte esse vídeo no YouTube', 'não curte a mensagem do Bruno', 'você curte música?'])('%s não reage', (s) => expect(chatRequest(s)?.acao).not.toBe('reagir'));
});

test('cartão mostra a última mensagem de cada pessoa', () => {
  const n = (texto, em) => ({ marca: 'whatsapp', de: 'Bruno', texto, em });
  expect(senders([n('nova', 2), n('velha', 1)])).toEqual([{ app: 'whatsapp', de: 'Bruno', em: 2, texto: 'nova' }]);
});

test('tradução falada sem rodapé, botões nem campos vazios', () => {
  expect(essence('Loja\n\nSua assinatura terminará em 1 de janeiro.\nRevisar conta >>\nSim:\nNão:\nDeclaração de Privacidade:\nRua Um, 1.')).toBe('Sua assinatura terminará em 1 de janeiro.');
});

describe('escuta presa em "Carregando o modelo"', () => {
  const make = () => {
    let clock = 0; const kids = []; const kill = jest.fn();
    const voice = new VoiceLink({ kill, now: () => clock, retryMs: [10], start: () => { const c = new EventEmitter(); kids.push(c); return c; } });
    return { voice, kids, kill, tick: (ms) => { clock += ms; voice._refresh(); } };
  };
  test('desligar funciona mesmo enquanto carrega', async () => {
    const { voice, kids, kill } = make();
    expect(voice.command('ligar').voz).toBe('iniciando');
    expect(voice.command('desligar').voz).toBe('desligado');
    expect(kill).toHaveBeenCalledWith(kids[0]);
    voice.command('ligar');
    expect(kids).toHaveLength(2);
    await voice.close.call({ ...voice, child: null, timer: voice.timer });
  });
  test('passou do tempo: encerra e tenta de novo', async () => {
    const { voice, kids, kill, tick } = make();
    voice.command('ligar');
    tick(30000);
    expect(kill).not.toHaveBeenCalled();
    tick(31000);
    expect(kill).toHaveBeenCalledTimes(1);
    expect(voice.status()).toMatchObject({ voz: 'desligado', problema: expect.stringMatching(/voltar sozinha/) });
    await new Promise((r) => setTimeout(r, 40));
    expect(kids).toHaveLength(2);
    voice.command('desligar');
    clearInterval(voice.timer);
  });
});
