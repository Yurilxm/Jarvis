import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { PanelHub } from '../src/painel/hub.js';
import { openTogether, togetherSaid } from '../src/painel/together.js';
import { favoriteRequest, runFavorite } from '../src/pc/favorites.js';
import { forgetPlay, playRequest, runPlay } from '../src/pc/play.js';
import { enterSteam, readSteamAccount, steamScreen } from '../src/pc/steam.js';
import { handleText } from '../src/voice/handlers.js';
import { routineCards, saveRoutine } from '../src/voice/routines.js';
import { sendVoiceControl, takeVoiceControl } from '../src/voice/state.js';

describe('conta da Steam', () => {
  const wait = async () => {};
  const LOGIN = ['Iniciar a sessão no Steam'];
  test('reconhece a tela', () => {
    expect([steamScreen(LOGIN), steamScreen(['Sign in to Steam']), steamScreen(['Steam']), steamScreen([])]).toEqual(['entrada', 'entrada', 'aberta', 'nada']);
  });
  test('espera a tela, escolhe pelo nome e confere que entrou', async () => {
    const screens = [[], LOGIN, LOGIN, ['Steam']];
    const vision = jest.fn(async () => ({ estado: 'ok', em: 250 }));
    expect(await enterSteam({ conta: 'eu', look: async () => screens.shift(), vision, wait })).toEqual({ estado: 'entrou' });
    expect(vision).toHaveBeenCalledTimes(1);
    expect(vision).toHaveBeenCalledWith(expect.objectContaining({ op: 'escolher', nome: 'eu' }));
  });
  test('sem o nome guardado, ou já aberta, não mexe em nada; nome que não está na lista não é chutado', async () => {
    const vision = jest.fn(async () => ({ estado: 'nao-achei', vistos: 2 }));
    expect(await enterSteam({ conta: null, look: async () => LOGIN, vision, wait })).toEqual({ estado: 'sem-nome' });
    expect(await enterSteam({ conta: 'eu', look: async () => ['Steam'], vision, wait })).toEqual({ estado: 'aberta' });
    expect(vision).not.toHaveBeenCalled();
    expect(await enterSteam({ conta: 'eu', look: async () => LOGIN, vision, wait })).toEqual({ estado: 'nao-achei' });
    expect(vision).toHaveBeenCalledTimes(1);
  });
  test('"minha conta da Steam é…" guarda; "entra na minha conta da Steam" abre e escolhe', async () => {
    await runPlay(playRequest('Minha conta da Steam é fulano99'), { apps: async () => [], windows: true });
    expect(readSteamAccount()).toBe('fulano99');
    expect(playRequest('entra na minha conta da Steam')).toEqual({ acao: 'steam' });
    const steam = jest.fn(async () => ({ estado: 'entrou' }));
    expect((await runPlay({ acao: 'steam' }, { apps: async () => [{ nome: 'Steam' }], launch: async () => true, steam, windows: true })).fala).toMatch(/Entrei/);
  });
  test.each(['abre a Steam', 'a conta da Steam foi cara', 'fecha a Steam'])('não é a conta: %s', (f) => expect(playRequest(f)).toBeNull());
});

test('hora de jogar: pergunta curta, sem listar os jogos', async () => {
  forgetPlay();
  const d = { apps: async () => ['Spotify', 'WhatsApp', 'Steam', 'Discord'].map((nome) => ({ nome })).concat({ nome: 'Terraria', jogo: true }), launch: async () => true, steam: async () => ({ estado: 'entrou' }), account: async () => ({ estado: 'sem-login' }), volume: async () => {}, mode: async () => ({ estado: 'ok' }), windows: true };
  expect((await runPlay({ acao: 'jogar' }, d)).fala).toBe('Abri tudo da hora do jogo. O Discord está sem conta: é só entrar com a sua. Qual jogo você quer abrir?');
});

describe('lista no painel', () => {
  test('os prontos em cima; estudar e cheguei em casa embaixo', () => {
    saveRoutine('estudo', ['abre o Chrome'], () => true);
    const all = routineCards();
    expect(all[0].titulo).toBe('Hora de jogar');
    expect(all.filter((c) => c.pendente).map((c) => c.titulo).sort()).toEqual(['Cheguei em casa', 'Hora de estudar']);
    expect(all.slice(-2).every((c) => c.pendente)).toBe(true);
  });
  test('rotina fala no começo e no fim; no meio, só o que falhou ou foi perguntado', async () => {
    const said = [];
    const pc = { windows: true, volume: async () => ({ antes: 1, agora: 40, mudo: false }) };
    saveRoutine('teste', ['coloca o volume em 40', 'liga a TV', 'coloca o volume em 40'], () => true);
    await handleText('modo teste', { execute: true, hasTerminal: false, projects: [], focus: async () => null, speak: async (t) => { said.push(t); }, pc });
    expect(said).toEqual(['Modo teste! Já estou fazendo.', expect.stringMatching(/Ainda não tenho uma TV/), 'Pronto.']);
  });
});

describe('clique no painel', () => {
  beforeEach(() => { takeVoiceControl(); });
  test('a escuta recebe a frase', () => {
    sendVoiceControl('ask', { text: 'hora de jogar' });
    expect(takeVoiceControl()).toEqual({ ask: 'hora de jogar' });
    expect(takeVoiceControl()).toBeNull();
  });
  test('sem a escuta, o painel fala; pedido digitado continua calado', async () => {
    const aloud = jest.fn();
    const hub = new PanelHub({ aloud, handle: async (t, { speak }) => { await speak('Qual jogo?'); return { action: 'done' }; } });
    const free = () => new Promise((ok) => { hub.on('ocupado', (b) => { if (!b) ok(); }); });
    let end = free(); hub.say('hora de jogar', { aloud: true }); await end;
    expect(aloud).toHaveBeenCalledWith('Qual jogo?');
    end = free(); hub.say('hora de jogar'); await end;
    expect(aloud).toHaveBeenCalledTimes(1);
  });
});

describe('abre tudo', () => {
  test('conta o que já estava ligado em segundo plano', () => {
    const useAI = () => true;
    expect(togetherSaid([], { useAI })).toBe('O painel já estava aberto. Trouxe para a sua tela. O Thunderbird e o servidor de IA já estavam ligados, em segundo plano.');
    expect(togetherSaid(['painel', 'ia'], { useAI })).toBe('Abri o painel e o servidor de IA. O Thunderbird já estava ligado, em segundo plano.');
  });
  test('pedido pela pessoa traz a janela; o automático, não', async () => {
    const open = jest.fn(async () => ({ opened: true }));
    const d = { mail: () => true, useAI: () => false, panel: async () => ({}), windows: async () => 1, open };
    await openTogether(d);
    expect(open).not.toHaveBeenCalled();
    expect(await openTogether({ ...d, front: true })).toEqual([]);
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ front: true }));
  });
});

test('ChatGPT já aberto: vai até a aba, em vez de abrir outra; "um novo" abre', async () => {
  const show = jest.fn(async () => true);
  const d = { read: () => [], show, goTo: async () => true };
  expect((await runFavorite(favoriteRequest('abre o ChatGPT'), d)).fala).toMatch(/já estava aberto/);
  expect(show).not.toHaveBeenCalled();
  await runFavorite(favoriteRequest('abre outro ChatGPT'), d);
  expect(show).toHaveBeenCalledTimes(1);
});
