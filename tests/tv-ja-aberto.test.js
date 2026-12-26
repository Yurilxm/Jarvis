import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { guessTitle } from '../src/ai/title-guess.js';
import { chatRequest, forgetChat, runChat } from '../src/pc/chat.js';
import { tabsRequest } from '../src/pc/tabs.js';
import { saveChannels } from '../src/tv/channels.js';
import { forgetTvTalk, runTv, tvRequest } from '../src/tv/requests.js';
import { saveTv } from '../src/tv/store.js';
import { durationOf, saveDuration } from '../src/tv/titles.js';
import { forgetTitle, runWatch } from '../src/tv/watch.js';
import { pcAction } from '../src/voice/pc.js';

const BR = 'com.interactive.brasiliptv/com.x.';
const node = (id, texto, x = 80, y = 50, w = 200, h = 60) => ({ id, texto, x, y, w, h, foco: false });
beforeEach(() => { forgetTvTalk(); forgetTitle(); forgetChat(); saveTv({ nome: 'TV Box', ip: '192.168.0.9', tipo: 'adb' }); saveChannels({ canais: ['GLOBO RJ HD', 'GNT HD', 'Warner HD'], barra: { x: 0, y: 90, w: 120, h: 356 } }); });

describe('falando da TV, o assunto continua nela', () => {
  const talk = () => runTv({ acao: 'situacao' }, { tvs: () => [] });
  test.each([
    ['aumenta o volume', { tecla: 'mais' }], ['aumenta mais', { tecla: 'mais' }], ['mais baixo', { tecla: 'menos' }], ['aumenta até o máximo', { acao: 'volume', valor: 100 }],
    ['volta pro SBT, por favor', { pedido: { acao: 'canal', nome: 'sbt' } }], ['a cabana pra mim no minuto 25', { pedido: { acao: 'titulo', nome: 'cabana', segundos: 1500 } }],
    ['Tá, coloca agora na temporada 2, episódio 16', { pedido: { acao: 'titulo', temporada: 2, episodio: 16 } }], ['coloca do início', { pedido: { acao: 'titulo', segundos: 0 } }],
  ])('%s', async (frase, quer) => {
    if (!/temporada/.test(frase)) expect(tvRequest(frase)).toBeNull();
    await talk();
    expect(tvRequest(frase)).toMatchObject(quer);
  });
  test.each(['me lembra em 5 minutos de tomar água', 'qual é a previsão do tempo', 'abre o Bloco de Notas', 'volta para a conversa', 'aumenta o volume do computador'])('%s não é da TV', async (f) => { await talk(); expect(tvRequest(f)).toBeNull(); });
  test('depois de falar do computador, ou de 5 minutos, "aumenta mais" não é da TV', async () => {
    await talk();
    expect(tvRequest('aumenta mais', Date.now() + 6 * 60 * 1000)).toBeNull();
    tvRequest('aumenta o volume do computador');
    expect(tvRequest('aumenta mais')).toBeNull();
  });
  test('"volta pra Globo" é o canal, com ou sem dizer TV', () => {
    for (const f of ['Volta pra Globo, por favor', 'Volta pra Globo na TV']) expect(tvRequest(f)).toMatchObject({ pedido: { acao: 'canal', nome: 'globo' } });
    expect(tvRequest('volta na TV')).toMatchObject({ tecla: 'voltar' });
  });
});

describe('antes de abrir, vê o que já está na TV', () => {
  /** Uma página de título aberta, com o vídeo em tela cheia. */
  const open = (nome = 'A Cabana') => {
    const s = { feito: [], pulos: 0 };
    const raiz = { id: '', x: 0, y: 0, w: 1920, h: 1080, visivel: true, foco: false, pai: null, filhos: [] };
    const shown = [raiz, ...[node('mPlayerWindow', '', 0, 0, 1920, 1080), node('mPreviewSeekBar', '', 180, 900, 1500, 30), node('tvTime', '', 80, 129, 338), node('mTextActor', '', 187, 335, 700), node('mTextDirector', '', 198, 284, 160), node('mTvGenre', '', 193, 228, 110)].map((n) => ({ ...n, visivel: true, pai: raiz, filhos: [] }))];
    const d = {
      focus: async () => `${BR}VodDetailsActivity`, wait: async () => {}, playing: async () => true, top: async () => shown, seeks: async () => s.pulos,
      read: jest.fn(async () => [node('mTextTitle', nome), node('mTextUpdate', 'S1 - E220', 80, 180)]), press: async (...c) => { s.feito.push(...c); }, key: async (c) => { s.feito.push(c); },
      tap: async (n) => { s.feito.push(n.id); s.x = n.x; s.pulos += 1; }, shell: async () => { throw new Error('não devia abrir nada'); }, type: async () => { throw new Error('não devia pesquisar'); },
    };
    return { s, d };
  };
  test('outro minuto do mesmo filme: só muda o tempo, e a segunda vez nem lê a tela', async () => {
    saveDuration('A Cabana', 6000);
    const { s, d } = open();
    expect(await runWatch({ acao: 'titulo', nome: 'cabana', segundos: 1500 }, d)).toBe('Coloquei A Cabana, em 25 minutos.');
    expect(s.x).toBeCloseTo(180 + 24 + (1500 - 48) * 0.25, 0);
    await runWatch({ acao: 'titulo', segundos: 3000 }, d);
    expect(s.x).toBeCloseTo(180 + 24 + (1500 - 48) * 0.5, 0);
    expect(d.read).toHaveBeenCalledTimes(1);
  });
  test('aberto pelo histórico: toca e guarda como reconhecer a página', async () => {
    const { s, d } = open('Creed II');
    let at = 'MyRecordActivity';
    const lista = [node('mRbHistory', 'Histórico', 0, 200), node('tvUpdateNum', 'Assistiu até o 00:20:18', 439, 446), node('tvVideoName', 'Creed II', 441, 549)];
    const { top, tap, read } = d;
    Object.assign(d, { focus: async () => BR + at, read: async () => (at === 'VodDetailsActivity' ? read() : lista), tap: async (n) => { if (n.id === 'mImgRecords') at = 'MyRecordActivity'; else if (n.id === 'tvVideoName') at = 'VodDetailsActivity'; else await tap(n); },
      key: async () => { at = 'HomeActivity'; }, top: async () => (at === 'VodDetailsActivity' ? await top() : at === 'HomeActivity' ? [node('mImgRecords', '', 1291, 40, 65, 65)] : lista).map((n) => ({ visivel: true, pai: null, filhos: [], ...n })) });
    saveDuration('Creed II', 7800);
    expect(await runWatch({ acao: 'titulo', nome: 'creed 2', filme: true, segundos: 1800 }, d)).toBe('Coloquei Creed II, em 30 minutos.');
    expect(s.pulos).toBeGreaterThan(0);
  });
  test('já está passando: só diz isso', async () => expect(await runWatch({ acao: 'continuar', nome: 'a cabana' }, open().d)).toMatch(/já está na TV/));
  test('"Creed" não é o "Creed II" aberto', async () => expect(await runWatch({ acao: 'titulo', nome: 'creed', segundos: 60 }, open('Creed II').d)).not.toMatch(/Creed II, em/));
  test('na Globo, pedir a Globo não abre a lateral', async () => {
    const raiz = { id: '', x: 0, y: 0, w: 1920, h: 1080, visivel: true, foco: false, pai: null, filhos: [] };
    const read = jest.fn(async () => [node('mChannelName', 'GLOBO RJ HD')]);
    const live = [raiz, ...['mPlayFrameLayout', 'mFlMainLive'].map((id) => ({ ...node(id, '', 0, 0, 1920, 1080), visivel: true, pai: raiz, filhos: [] }))];
    const tap = jest.fn();
    expect(await runWatch({ acao: 'canal', nome: 'globo' }, { focus: async () => `${BR}HomeActivity`, wait: async () => {}, top: async () => live, read, tap })).toBe('Já está em GLOBO RJ HD.');
    expect(tap).not.toHaveBeenCalled();
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe('em qual episódio eu parei', () => {
  test.each([
    ['Verifica na televisão, pesquisa lá Blackover e fala qual é o episódio que eu tô.', { nome: 'blackover' }], ['ah, lá em Black Clover eu parei em qual episódio e em qual minuto?', { nome: 'black clover' }],
    ['em qual episódio eu parei em Os Originais?', { nome: 'os originais' }], ['em que episódio eu tava em sobrenatural temporada 3?', { nome: 'sobrenatural', temporada: 3 }], ['onde eu parei em Creed 2 na TV?', { nome: 'creed 2' }],
  ])('%s', (f, quer) => expect(tvRequest(f)?.pedido).toEqual({ acao: 'onde', ...quer }));
  test.each(['onde eu parei no projeto?', 'em qual tarefa eu parei?', 'onde eu estou?'])('%s não é da TV', (f) => expect(tvRequest(f)?.pedido?.acao).not.toBe('onde'));
  test('"continua de onde parei" ainda põe para tocar', () => expect(tvRequest('coloca no episódio que eu parei de Naruto na TV').pedido).toMatchObject({ acao: 'continuar', nome: 'naruto' }));

  /** Histórico com um anime; abrir faz a pergunta "Continuar", com o minuto. */
  const box = (minuto) => {
    const s = { at: 'MyRecordActivity', feito: [] };
    const lista = [node('mRbHistory', 'Histórico', 0, 200), node('tvUpdateNum', 'Assistiu até o episódio 36', 439, 446), node('tvVideoName', 'Black Clover Temp.1', 441, 549)];
    const inicio = [node('mImgRecords', '', 1291, 40, 65, 65)];
    const d = {
      focus: async () => BR + s.at, wait: async () => {}, playing: async () => false, shell: async () => '',
      top: async () => (s.at === 'HomeActivity' ? inicio : lista).map((n) => ({ ...n, visivel: true, pai: null, filhos: [] })),
      read: async (before = []) => { if (/input tap/.test(before[0])) { s.at = 'VodDetailsActivity'; s.pergunta = true; return [node('mTvPlayPositon', `Começar a partir de : ${minuto}`)]; } return s.at === 'VodDetailsActivity' ? [node('mTvGenre', 'Anime')] : lista; },
      tap: async (n) => { s.feito.push(n.id); if (n.id === 'mImgRecords') s.at = 'MyRecordActivity'; }, press: async (c) => { s.feito.push(c); if (s.pergunta) { s.pergunta = false; return; } if (s.at !== 'HomeActivity') s.at = s.at === 'VodDetailsActivity' ? 'MyRecordActivity' : 'HomeActivity'; }, key: async (c) => d.press(c),
    };
    return { s, d };
  };
  test.each([['00:00:36', /episódio 36 de Black Clover.*36 segundos.*falta assistir esse/], ['00:22:39', /22 minutos.*próximo é o 37/], ['00:10:00', /10 minutos.*Falta terminar/]])('parado em %s', async (minuto, fala) => {
    const { s, d } = box(minuto);
    expect(await runWatch({ acao: 'onde', nome: 'blackover' }, d)).toMatch(fala);
    expect(s.feito).not.toContain('mBtnContinue'); // só olha: não põe para tocar
  });
});

test('duração guardada: só valores possíveis', () => {
  saveDuration('Filme', 5); saveDuration(null, 5000);
  expect(durationOf('Filme')).toBeNull();
  saveDuration('Filme', 5000.4);
  expect(durationOf('Filme')).toBe(5000);
});

test('palpite do título: só nomes curtos; resposta estranha não vale', async () => {
  expect(await guessTitle('aquele do boxeador', { ask: async () => '{"titulos":["Creed","Creed","Rocky"]}' })).toEqual(['Creed', 'Rocky']);
  for (const bad of ['oi', '{"titulos":"x"}', '{}']) expect(await guessTitle('x', { ask: async () => bad })).toEqual([]);
});

describe('no computador', () => {
  test.each([['Apaga a primeira aba do Brave.'], ['Agora vai lá no Brave e exclui a primeira aba, por favor.'], ['remove a primeira aba do Brave']])('%s', (f) => expect(tabsRequest(f)).toMatchObject({ acao: 'fechar', navegador: 'brave', quais: { ordem: [0] } }));
  test('site já aberto: vai até a aba em vez de abrir outra', async () => {
    const openUrl = jest.fn(async () => true); const said = [];
    await pcAction({ acao: 'abrir', tipo: 'site', alvo: 'youtube', url: 'https://www.youtube.com' }, { speak: async (t) => { said.push(t); }, pc: { windows: true, siteTab: async () => 'aqui', openUrl } });
    expect(openUrl).not.toHaveBeenCalled();
    expect(said.join()).toMatch(/já estava aberto/);
  });
  test.each([
    ['Curte a última mensagem que minha mãe tinha mandado', '👍', /m[ãa]e/], ['coloca um coraçãozinho na última mensagem da Ana', '❤️', /Ana/], ['reage com o riso na mensagem do Bruno', '😂', /Bruno/],
    ['bota a mãozinha na mensagem do Bruno', '👍', /Bruno/], ['coloca uma carinha rindo na última mensagem do Bruno', '😂', /Bruno/],
  ])('%s → %s', (f, emoji, nome) => expect(chatRequest(f)).toMatchObject({ acao: 'reagir', emoji, nome: expect.stringMatching(nome) }));
  test('"agora bota um coraçãozinho" vale para a mensagem que acabou de curtir', async () => {
    expect(chatRequest('agora bota um coraçãozinho')?.acao).not.toBe('reagir');
    await runChat({ acao: 'reagir', app: 'whatsapp', nome: 'Ana', emoji: '👍' }, { drive: async () => ({ estado: 'ok' }), windows: true, confirmed: true });
    expect(chatRequest('agora bota um coraçãozinho')).toMatchObject({ acao: 'reagir', nome: 'Ana', emoji: '❤️' });
    expect(chatRequest('manda um coração pra Bia')?.acao).not.toBe('reagir');
  });
});
