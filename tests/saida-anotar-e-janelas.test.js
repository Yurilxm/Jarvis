import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { EventEmitter } from 'node:events';
import { captureCommandPhrase } from '../src/voice/capture.js';
import { chatRequest, forgetChat, noteChatPerson, runChat } from '../src/pc/chat.js';
import { rememberNick } from '../src/pc/contacts.js';
import { dictating, dictationRequest, runDictation, stopDictation } from '../src/pc/dictation.js';
import { finishUpdate, openRiot, playButton } from '../src/pc/games.js';
import { forgetLeaving, leavingRequest, runLeaving } from '../src/pc/leaving.js';
import { createNotes, endsNotes, notesRequest, readNote } from '../src/pc/notes.js';
import { forgetPlay, playRequest, readAccounts, runPlay, saveAccount } from '../src/pc/play.js';
import { rememberOpen } from '../src/pc/requests.js';
import { runWindows, windowsRequest } from '../src/pc/windows.js';
import { handleText } from '../src/voice/handlers.js';

describe('saindo de casa', () => {
  beforeEach(() => forgetLeaving());
  const make = () => ({ tv: jest.fn(async () => { throw new Error('dormindo'); }), lock: jest.fn(async () => true), screen: jest.fn(async () => {}), turn: jest.fn(async () => true), windows: true });
  test('pergunta antes; a TV dormindo não atrapalha', async () => {
    const d = make();
    expect((await runLeaving({ acao: 'saindo' }, d)).fala).toMatch(/Desligo ou suspendo o computador\?/);
    expect(d.lock).not.toHaveBeenCalled();
    expect(d.turn).not.toHaveBeenCalled();
  });
  test.each([['desliga', 'desligar'], ['pode desligar, vou demorar', 'desligar'], ['só bloqueia', 'qual'], ['não vou demorar', 'qual'], ['não desliga, só bloqueia', 'qual'], ['vou ali e já volto', 'qual'], ['não, deixa', 'nada']])('%s → %s', async (f, acao) => {
    await runLeaving({ acao: 'saindo' }, make());
    expect(leavingRequest(f)).toEqual({ acao });
  });
  test('sem a pergunta aberta, "desliga" não é com ele, e conversa não dispara', () => {
    for (const f of ['desliga', 'vou ali e já volto', 'tô saindo do grupo', 'ele tá saindo de casa agora', 'tô saindo']) expect(leavingRequest(f)).toBeNull();
    expect(leavingRequest('tô saindo de casa rapidinho')).toEqual({ acao: 'saindo' });
  });
  test('sem resposta, não faz nada', async () => {
    jest.useFakeTimers();
    const d = make();
    await runLeaving({ acao: 'saindo' }, d);
    await jest.advanceTimersByTimeAsync(41000);
    jest.useRealTimers();
    expect(d.lock).not.toHaveBeenCalled();
    expect(d.turn).not.toHaveBeenCalled();
  });
  test('na conversa, "desliga" responde à pergunta em vez de encerrar', async () => {
    const d = make();
    const said = [];
    const opts = { execute: true, projects: [], focus: async () => null, interpret: async () => ({ answer: 'IA' }), speak: async (t) => { said.push(t); }, local: { saindo: d } };
    await handleText('tô saindo de casa', opts);
    await handleText('Desliga.', opts);
    expect(d.turn).toHaveBeenCalledTimes(1);
    expect((await handleText('Desliga.', opts)).action).toBe('cancel');
  });
});

describe('hora de jogar', () => {
  beforeEach(() => { forgetPlay(); rememberOpen('x', 0); });
  const make = (o = {}) => ({ apps: async () => [{ nome: 'WhatsApp' }, { nome: 'Steam' }, { nome: 'Discord' }, { nome: 'VALORANT' }], launch: jest.fn(async () => true), account: async () => ({ estado: 'ok', conta: 'dele' }), leave: jest.fn(async () => ({ estado: 'ok' })), volume: jest.fn(async () => {}), steam: jest.fn(async () => ({ estado: 'aberta' })), riot: jest.fn(async () => ({ estado: 'jogando' })), windows: true, ...o });
  test('volume em 70, guarda a conta da pessoa e abre o Valorant apertando o Play', async () => {
    const d = make();
    await runPlay({ acao: 'jogar' }, d);
    expect(d.volume).toHaveBeenCalledWith({ valor: 70 });
    await runPlay(playRequest('Não, é do meu irmão. A minha é Euzinho'), d);
    expect(readAccounts()).toEqual({ minhas: ['euzinho'], outras: ['dele'] });
    expect((await runPlay(playRequest('Valorant'), d)).fala).toMatch(/Abrindo VALORANT/);
    expect(d.riot).toHaveBeenCalledTimes(1);
  });
  test('monitor em FPS; sem ter aprendido qual é, diz como ensinar', async () => {
    const mode = jest.fn(async () => ({ estado: 'ok' }));
    expect((await runPlay({ acao: 'jogar' }, make({ mode }))).fala).not.toMatch(/FPS/);
    expect(mode).toHaveBeenCalledWith('fps');
    forgetPlay();
    expect((await runPlay({ acao: 'jogar' }, make())).fala).toMatch(/Falta me ensinar o modo FPS/);
  });
  test('"essa conta não é minha": só com o Discord em assunto, e nunca sai da conta da pessoa', async () => {
    const f = 'Essa conta não é minha. Tem como você sair? Essa daí é do meu irmão.';
    expect(playRequest(f)).toBeNull();
    rememberOpen('discord');
    expect(playRequest(f)).toEqual({ acao: 'conta-errada' });
    const d = make();
    expect((await runPlay({ acao: 'conta-errada' }, d)).fala).toMatch(/Saí dela/);
    saveAccount('dele', true);
    await runPlay({ acao: 'conta-errada' }, d);
    expect(d.leave).toHaveBeenCalledTimes(1);
  });
  test('Riot Client: acha o Play grande, não o de vídeo, e confere se o jogo abriu', async () => {
    const words = [{ n: 'Play', f: 1, l: 900, t: 300, w: 40, a: 12 }, { n: 'Play', f: 2, l: 210, t: 740, w: 64, a: 30 }];
    expect(playButton(words)).toEqual({ x: 242, y: 755 });
    let clicks = 0;
    const vision = async (o) => { if (o.op === 'clicar') { expect(o.processo).toBe('^Riot Client$'); clicks++; return { estado: 'ok' }; } return { estado: 'ok', palavras: words }; };
    const deps = { launch: async () => true, wait: async () => {}, vision };
    expect(await openRiot({ nome: 'VALORANT' }, { ...deps, runs: async () => clicks > 0 })).toEqual({ estado: 'jogando' });
    expect(clicks).toBe(1);
    expect(await openRiot({ nome: 'VALORANT' }, { ...deps, runs: async () => false, vision: async () => ({ estado: 'ok', palavras: [] }) })).toEqual({ estado: 'sem-botao' });
  });
  test('com atualização: clica em Atualizar, espera em silêncio e só depois aperta Jogar', async () => {
    const button = (n) => [{ n, f: 1, l: 210, t: 740, w: 64, a: 30 }];
    const screens = [button('Atualizar'), [{ n: 'Atualizando', f: 1, l: 210, t: 740, w: 64, a: 14 }], [{ n: '80%', f: 1, l: 210, t: 740, w: 64, a: 14 }], button('Jogar')];
    const log = []; let game = false;
    const vision = async (o) => {
      if (o.op === 'clicar') { log.push(screens[0][0].n); if (screens.length > 1) screens.shift(); else game = true; return { estado: 'ok' }; }
      log.push(o.calado ? 'olha' : 'lê');
      const palavras = screens[0];
      if (o.calado && screens.length > 1) screens.shift();
      return { estado: 'ok', palavras };
    };
    expect(await openRiot({ nome: 'VALORANT' }, { launch: async () => true, wait: async () => {}, vision, runs: async () => game })).toEqual({ estado: 'atualizando' });
    await finishUpdate({}, {});
    expect(log).toEqual(['lê', 'Atualizar', 'lê', 'olha', 'olha', 'olha', 'Jogar']);
    expect(game).toBe(true);
  });
});

describe('Ana é a Ana Exemplo, e a avó está salva como Ana', () => {
  const open = async (frase) => {
    const drive = jest.fn(async (app, o) => (o.op === 'buscar' ? { estado: 'ok', nomes: ['Ana', 'Ana Exemplo'] } : { estado: 'ok' }));
    const opts = { drive, windows: true, read: async () => null };
    const r = await runChat({ ...chatRequest(frase), dito: frase }, opts);
    if (r.pergunta) await runChat(r.pedido, { ...opts, confirmed: true });
    return drive.mock.calls.findLast(([, o]) => o.op !== 'buscar')?.[1].nome;
  };
  beforeEach(() => { forgetChat(); rememberNick('Ana', 'Ana Exemplo'); rememberNick('avó', 'Ana'); });
  test.each([['abre a conversa com a Ana no WhatsApp', 'Ana Exemplo'], ['abre a conversa com a minha avó no WhatsApp', 'Ana'], ['abre a conversa com “Ana” no WhatsApp', 'Ana']])('%s → %s', async (f, nome) => expect(await open(f)).toBe(nome));
  test('"manda outra pra ela", depois da avó, continua com a avó', async () => {
    noteChatPerson('Ana');
    expect(await open('manda uma mensagem pra ela dizendo: já cheguei')).toBe('Ana');
  });
});

describe('mover janelas sem mudar o tamanho', () => {
  test.each([
    ['Agora você consegue arrastar essa janela que você abriu do bloco de notas para o meio da minha tela?', 'bloco de notas', 'meio'],
    ['coloca a calculadora em cima na direita', 'calculadora', 'cima-direita'],
    ['move o PowerShell pra esquerda', 'powershell', 'mover-esquerda'],
    ['coloca o Chrome na esquerda', 'chrome', 'esquerda'],
  ])('%s', (f, alvo, lugar) => expect(windowsRequest(f)).toEqual({ acao: 'organizar', janelas: [{ alvo, lugar }] }));
  test('"mais pra esquerda" continua na mesma janela', () => {
    windowsRequest('coloca a calculadora no meio');
    expect(windowsRequest('mais pra esquerda').janelas).toEqual([{ alvo: 'calculadora', lugar: 'passo-esquerda' }]);
  });
  test.each(['a reunião foi no meio', 'coloca a música no meio', 'volume mais pra cima'])('não é janela: %s', (f) => expect(windowsRequest(f)).toBeNull());
  test('diz onde pôs', async () => expect(await runWindows({ janelas: [{ alvo: 'calculadora', lugar: 'cima-direita' }] }, { run: async () => '[true]', apps: async () => [], windows: true })).toBe('Pronto: Calculadora em cima, na direita.'));
});

describe('modo anotar', () => {
  const REAL = 'Eu quero que você escreva algumas coisas. Eu vou ditando e você vai escrevendo lá no bloco de notas. Por exemplo: Hora de jogar. Eu quero que tenha: abrir o WhatsApp, abrir o Discord';
  beforeEach(() => stopDictation());
  test('a frase inteira começa o modo e já é a primeira anotação', () => {
    expect(notesRequest(REAL)).toEqual({ acao: 'anotar', texto: expect.stringMatching(/^Hora de jogar.*Discord$/) });
    expect(notesRequest('eu tava escrevendo um texto')).toBeNull();
    expect(notesRequest('manda mensagem pra Ana que eu vou falando e você vai escrevendo')).toBeNull();
  });
  test.each([['pode parar', true], ['terminei', true], ['para de anotar', true], ['abrir a Steam e parar o jogo', false], ['desliga a TV', false]])('fim? %s → %s', (f, v) => expect(endsNotes(f)).toBe(v));
  const ai = (acoes) => ({ ask: async () => JSON.stringify({ acoes }) });
  test('a IA não põe o que não foi dito nem mexe em linha que não existe', async () => {
    expect(await readNote('abrir a Steam', [], ai([{ op: 'escrever', texto: 'Comprar pão e leite amanhã cedo' }]))).toEqual([{ op: 'escrever', texto: 'Abrir a Steam' }]);
    expect(await readNote('tira isso', ['um'], ai([{ op: 'apagar', linha: 7 }, { op: 'apagar', linha: 1 }]))).toEqual([expect.objectContaining({ op: 'apagar', linha: 1 })]);
    expect(await readNote('abrir a Steam', [], { ask: async () => { throw new Error('fora do ar'); } })).toEqual([{ op: 'escrever', texto: 'Abrir a Steam' }]);
  });
  test('"pensando bem, apaga isso" nunca vira texto, nem sem a IA', async () => {
    const f = 'Pô, pensando bem, apaga isso e no lugar disso coloca sair de casa';
    expect(await readNote(f, ['- Entrar em casa'], { ask: async () => { throw new Error('fora do ar'); } })).toBeNull();
    expect(await readNote(f, ['- Entrar em casa'], ai([{ op: 'apagar', linha: 1, texto: '' }, { op: 'trocar', linha: 1, texto: '- Sair de casa' }]))).toEqual([{ op: 'trocar', linha: 1, texto: '- Sair de casa' }]);
  });
  test('escreve, troca, apaga e confere a aba', async () => {
    const plans = [[{ op: 'escrever', texto: 'A' }, { op: 'escrever', texto: 'B' }], [{ op: 'trocar', linha: 2, texto: 'C' }, { op: 'apagar', linha: 1 }], []];
    const edit = jest.fn(async () => ({ estado: 'ok' }));
    const n = createNotes({ read: async () => plans.shift(), edit, open: async () => ({ estado: 'ok' }) });
    await n.add('x');
    await n.add('y');
    expect(edit).toHaveBeenLastCalledWith({ ancora: 'B', acoes: [{ op: 'trocar', texto: 'C', antes: 'B' }, { op: 'apagar', texto: undefined, antes: 'A' }] });
    expect(n.lines).toEqual(['C']);
    expect(await n.add('hmm')).toEqual({ estado: 'nada' });
    expect(edit).toHaveBeenCalledTimes(2);
  });
  test('trocou de aba: para de escrever; "pode parar" encerra', async () => {
    let estado = 'ok';
    const novas = () => createNotes({ read: async (s) => [{ op: 'escrever', texto: s }], edit: async () => ({ estado }), open: async () => ({ estado: 'ok' }) });
    const type = jest.fn();
    const d = { windows: true, novas, type };
    await runDictation({ acao: 'anotar' }, d);
    expect(await runDictation({ acao: 'digitar', texto: 'oi', continuo: true }, d)).toEqual({});
    expect(dictationRequest('pode parar')).toEqual({ acao: 'parar' });
    estado = 'outra-aba';
    expect((await runDictation({ acao: 'digitar', texto: 'oi', continuo: true }, d)).fala).toMatch(/parei de escrever/);
    expect(dictating()).toBe(false);
    expect(await runDictation({ acao: 'digitar', texto: 'oi', continuo: true }, d)).toEqual({});
    expect(type).not.toHaveBeenCalled();
  });
  test('o que a pessoa diz enquanto a frase anterior é escrita não se perde', async () => {
    const tone = (ms, v) => { const b = Buffer.alloc(16 * ms * 2); for (let i = 0; i < b.length / 2; i++) b.writeInt16LE(Math.round(Math.sin(i / 5) * v), i * 2); return b; };
    const r = await captureCommandPhrase(new EventEmitter(), 16000, { silenceMs: 800, preRoll: Buffer.concat([tone(1000, 9000), tone(900, 0), tone(1000, 9000)]) });
    expect(r.reason).toBe('silence');
    expect(r.rest.length).toBeGreaterThanOrEqual(10);
  });
});
