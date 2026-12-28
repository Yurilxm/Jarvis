import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { bookmarkRequest } from '../src/pc/bookmarks.js';
import { favoriteRequest, readFavorites, runFavorite } from '../src/pc/favorites.js';
import { forgetPlay, playRequest, readAccounts, runPlay, saveAccount } from '../src/pc/play.js';
import { rememberOpen } from '../src/pc/requests.js';
import { needsConfirmation } from '../src/voice/assistant.js';
import { handleText } from '../src/voice/handlers.js';
import { matchIntent } from '../src/voice/intentMatcher.js';
import { notePanel, opensPanel } from '../src/voice/local.js';
import { routineCards, routineRequest } from '../src/voice/routines.js';
import { openPanel } from '../src/painel/launch.js';

describe('barra de favoritos', () => {
  const alvo = (f) => { const r = favoriteRequest(f); return r && `${r.pasta}/${r.alvo ?? ''}`; };
  test.each([
    ['entra na minha faculdade', 'Faculdade/UVA'], ['abre o portal do aluno', 'Faculdade/UVA'], ['abre o Git', 'Trabalho/Gitea'], ['abre o Qualify', 'Trabalho/Coolify'], ['abre meu Drive', '/Drive'], ['abre o Google Docs pra mim', '/Docs'],
    ['abre o Copilot da faculdade', 'Faculdade/Copilot'], ['abre o copiloto', 'IA/Copilot'], ['abre o Arion', '/Arion 3.26.0'], ['abre o Figma', 'Ferramentas/Descubra modelos | Figma'], ['abre o envio de arquivos', 'Trabalho/Envio de Arquivos Grandes'], ['abre as ferramentas', 'Ferramentas/'],
  ])('%s → %s', (f, quer) => expect(alvo(f)).toBe(quer));
  test.each(['abre o YouTube', 'abre o Valorant', 'abre a lista', 'abre os arquivos', 'abre o GitHub do jarvis', 'abre o Drive no celular', 'abre meus e-mails do Yahoo', 'não abre o Jira', 'abre a tarefa 12 do Jira', 'abre a pasta Downloads', 'quero um copilot'])('%s é outro pedido', (f) => expect(favoriteRequest(f)).toBeNull());
  test('favorito novo funciona sem mudar nada', () => expect(bookmarkRequest('abre o Zebrafy', [{ nome: 'Zebrafy', url: 'https://z.exemplo/', pasta: 'X' }])).toMatchObject({ alvo: 'Zebrafy' }));
  test('abre no Chrome; já aberto, vai até a aba', async () => {
    const pedido = favoriteRequest('abre o Jira');
    const show = jest.fn(async () => true);
    expect((await runFavorite(pedido, { show, goTo: async () => false })).fala).toBe('Abri Jira.');
    expect(show).toHaveBeenCalledWith(readFavorites().find((f) => f.nome === 'Jira').url);
    show.mockClear();
    expect((await runFavorite(pedido, { show, goTo: async () => true })).fala).toMatch(/já estava aberto/);
    expect(show).not.toHaveBeenCalled();
  });
});

describe('hora de jogar', () => {
  const list = ['Spotify', 'WhatsApp', 'Steam', 'Discord', 'VALORANT'].map((nome) => ({ nome, appId: nome })).concat({ nome: 'Terraria', jogo: true, uri: 'steam://rungameid/1' });
  const deps = (conta, estado = 'ok') => ({ windows: true, apps: async () => list, launch: jest.fn(async () => true), steam: async () => ({ estado: 'aberta' }), volume: async () => {}, riot: async () => ({ estado: 'jogando' }), account: async () => ({ estado, conta }), leave: jest.fn(async () => ({ estado: 'ok' })) });
  beforeEach(() => { forgetPlay(); });
  test('minha conta: abre os três, não sai e pergunta o jogo; o nome do jogo abre', async () => {
    saveAccount('eu', true);
    const d = deps('eu');
    expect((await runPlay(playRequest('Jarvis, hora de jogar'), d)).fala).toMatch(/Qual jogo você quer abrir\?$/);
    expect(d.launch.mock.calls.map(([a]) => a.nome)).toEqual(['Spotify', 'WhatsApp', 'Steam', 'Discord']);
    expect(d.leave).not.toHaveBeenCalled();
    expect(playRequest('que horas são')).toBeNull();
    expect((await runPlay(playRequest('valorant'), d)).fala).toMatch(/Abrindo VALORANT/);
  });
  test('conta desconhecida: pergunta; "é do meu irmão" sai, e da próxima vez sai sozinho', async () => {
    const d = deps('mano');
    expect((await runPlay(playRequest('hora de jogar'), d)).fala).toMatch(/conta mano\. Essa conta é a sua\?$/);
    expect(d.leave).not.toHaveBeenCalled();
    await runPlay(playRequest('não, é do meu irmão'), d);
    expect(d.leave).toHaveBeenCalledTimes(1);
    expect(readAccounts().outras).toEqual(['mano']);
    forgetPlay();
    expect((await runPlay(playRequest('bora jogar'), d)).fala).toMatch(/Saí dela/);
    expect(d.leave).toHaveBeenCalledTimes(2);
  });
  test.each(['sim', 'é a minha', 'é minha sim', 'isso', 'sim, é a minha conta'])('"%s" guarda a conta como minha e não sai', async (f) => {
    const d = deps(`nova-${f.length}`);
    await runPlay(playRequest('hora de jogar'), d);
    expect(playRequest(f)).toEqual({ acao: 'conta', minha: true });
    await runPlay(playRequest(f), d);
    expect(d.leave).not.toHaveBeenCalled();
  });
  test('sem conseguir ler a conta, não mexe nela', async () => { const d = deps(undefined, 'erro'); await runPlay(playRequest('hora de jogar'), d); expect(d.leave).not.toHaveBeenCalled(); });
  test('já disse o jogo: abre sem perguntar', async () => { saveAccount('eu', true); expect((await runPlay(playRequest('hora de jogar Terraria'), deps('eu'))).fala).toMatch(/Abrindo Terraria/); });
  test('"nenhum" encerra', async () => { saveAccount('eu', true); await runPlay(playRequest('hora de jogar'), deps('eu')); expect(playRequest('nenhum')).toEqual({ acao: 'sem-jogo' }); });
  test.each(['ontem eu fui jogar bola', 'não quero jogar', 'que horas é o jogo do Flamengo', 'sim', 'valorant'])('%s não começa nada', (f) => expect(playRequest(f)).toBeNull());
  test('pela conversa inteira, com "sim" e "não" chegando sem pergunta em aberto', async () => {
    const d = deps('irmao-2');
    const said = [];
    const opts = { execute: true, projects: [], focus: async () => null, interpret: async () => ({ answer: 'IA' }), speak: async (t) => { said.push(t); }, local: { jogar: d } };
    await handleText('hora de jogar', opts);
    await handleText('Não.', opts);
    await handleText('Terraria', opts);
    expect(d.leave).toHaveBeenCalledTimes(1);
    expect(said.at(-1)).toMatch(/Abrindo Terraria/);
  });
});

test('conjuntos do painel: cada um diz o que faz e roda pela frase que mostra', () => {
  const all = routineCards();
  expect(all.map((c) => c.titulo)).toEqual(expect.arrayContaining(['Hora de jogar', 'Hora de trabalhar', 'Hora de descansar', 'Hora do cinema', 'Cheguei em casa', 'Saindo de casa', 'Abre tudo']));
  for (const c of all) {
    expect(c.passos.length).toBeGreaterThan(0);
    if (!c.fixo) expect(routineRequest(c.frase)).toEqual({ acao: 'rodar', nome: c.nome });
  }
  expect(playRequest(all[0].frase)).toEqual({ acao: 'jogar' });
  expect(all.filter((c) => c.cuidado).map((c) => c.titulo)).toEqual(['Saindo de casa', 'Hora de dormir']);
});

describe('painel na tela', () => {
  test('"coloca na minha tela" é o painel, a menos que outro programa tenha sido aberto depois', () => {
    notePanel();
    expect(opensPanel('Coloca na minha tela agora, por favor')).toBe(true);
    rememberOpen('Discord', Date.now() + 1000);
    expect(opensPanel('Coloca na minha tela agora, por favor')).toBe(false);
    expect(opensPanel('Coloca o painel na minha tela')).toBe(true);
    rememberOpen('Discord', 0);
    expect(opensPanel('coloca o Chrome na minha tela')).toBe(false);
  });
  test('fechar o painel não pergunta, nem quando vem da IA', () => expect(needsConfirmation(matchIntent('fecha o painel'))).toBe(false));
  test('já aberto: traz a janela para a frente, sem abrir outra', async () => {
    const openWindow = jest.fn(async () => true);
    const raise = jest.fn(async () => true);
    const deps = { find: async () => ({ url: 'u' }), outdated: () => false, openWindow, raise, front: true };
    expect(await openPanel({ ...deps, count: async () => 1 })).toMatchObject({ raised: true });
    expect(raise).toHaveBeenCalledWith(expect.objectContaining({ front: true }));
    expect(openWindow).not.toHaveBeenCalled();
    await openPanel({ ...deps, count: async () => 0 });
    expect(openWindow).toHaveBeenCalledTimes(1);
  });
});
