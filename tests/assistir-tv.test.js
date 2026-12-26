import { jest } from '@jest/globals';
import { listChannels, saveChannels } from '../src/tv/channels.js';
import { forgetPhone, phoneAction, phoneRequest } from '../src/phone/requests.js';
import { runTv, tvRequest } from '../src/tv/requests.js';
import { createTvScreen } from '../src/tv/screen.js';
import { device, drawUi, fullscreen, parseUi } from '../src/tv/ui.js';
import { favoriteChannel, runWatch, sameTitle } from '../src/tv/watch.js';

const node = (id, texto, x, y, w, h, extra = {}) => ({ id, texto, x, y, w, h, foco: false, marcado: false, clica: true, ...extra });
const BAR = node('mLvTab', '', 0, 90, 120, 356);
const FAVORITOS = ['Animal Planet HD', 'GLOBO RJ HD', 'GLOBO RJ HD+', 'GNT HD', 'Rede TV! HD'];
const BR = 'com.interactive.brasiliptv/';

/** Uma TV Box de mentira, com as telas do Brasil TV que importam. */
function fakeBox({ at = 'inicio', som = true, canais = ['SBT HD', 'SBT UHD'] } = {}) {
  const s = { at, som, canal: '007', digitado: '', feito: [], ep: 35, cursor: 0, filme: false, pulos: 0 };
  const screens = {
    inicio: () => [node('mImgRecords', '', 1291, 40, 65, 65), node('mIvSearch', '', 1101, 40, 65, 65), node('mFlMainLive', '', 657, 281, 1173, 660), ...['TV', 'FILMES', ''].flatMap((t, i) => [node('mRlTabItem', '', 90 + i * 200, 161, 190, 68), ...(t ? [node('mTextTitle', t, 100 + i * 200, 161, 90, 65)] : [])])],
    canal: () => [node('mImgRecords', '', 1291, 40, 65, 65), node('mFlMainLive', '', 0, 0, 1920, 1080), node('mPlayFrameLayout', '', 0, 0, 1920, 1080)],
    painel: () => [...screens.canal(), BAR],
    favoritos: () => [...screens.painel(), node('mFlChildContent', '', 120, 0, 680, 1080), node('mTvColumnTitle', 'Favorito', 156, 0, 644, 90), node('mLvChannelList', '', 120, 92, 680, 876), ...FAVORITOS.map((c, i) => node('mTvChannelName', c, 305, 107 + i * 112, 300, 38)), node('mLvChannelList', '', 101, 60, 500, 600), node('mTvChannelName', 'Globo errada', 274, 172, 270, 38)],
    lupa: () => [...screens.painel(), node('mEditSearch', s.digitado, 165, 74, 530, 68), ...(s.digitado ? canais.map((c, i) => node('mTextChannel', c, 872, 92 + i * 83, 348, 83)) : [])],
    info: () => [...screens.canal(), node('mChannelName', s.canal, 426, 871, 231, 48)],
    lista: () => [node('mRbHistory', '', 0, 200, 300, 60), ...[['Black Clover Temp.1', 35], ['Os Originais Temp.2', 13]].flatMap(([n, e], i) => [node('tvUpdateNum', `Assistiu até o episódio ${e}`, 439 + i * 274, 446, 218, 100), node('tvVideoName', n, 441 + i * 274, 549, 214, 72)])],
    pergunta: () => [node('mBtnContinue', 'Continuar', 988, 657, 320, 68)],
    titulo: () => [node('mPlayerWindow', '', 1075, 50, 765, 430), node('mLayoutFullscreen', '', 80, 540, 276, 68), node('mTextTitle', '1-20', 398, 657, 150, 50), node('mTextTitle', '21-40', 558, 657, 150, 50), ...[35, 36, 37].map((n, i) => node('mTextTitle', String(n), 80 + i * 160, 759, 150, 72))],
    cheia: () => [node('mPlayerWindow', '', 0, 0, 1920, 1080), node('mTvSubtitle', 'legenda', 600, 918, 700, 100)],
  };
  const focus = { inicio: 'HomeActivity', canal: 'HomeActivity', painel: 'HomeActivity', favoritos: 'HomeActivity', lupa: 'HomeActivity', info: 'HomeActivity', lista: 'MyRecordActivity', faixa: 'VodDetailsActivity', pergunta: 'VodDetailsActivity', titulo: 'VodDetailsActivity', cheia: 'VodDetailsActivity' };
  const d = {
    wait: async (ms) => { if (ms >= 7000 && ['painel', 'favoritos', 'lupa', 'info'].includes(s.at)) s.at = 'canal'; },
    focus: async () => (s.at.startsWith('youtube') ? 'com.google.android.youtube.tv/x.MainActivity' : `${BR}com.x.${focus[s.at]}`),
    read: async (before = []) => {
      const cmd = before.join(';');
      if (/keyevent 23/.test(cmd)) s.at = /tap 60 313/.test(cmd) ? 'favoritos' : /tap 60 135/.test(cmd) ? 'lupa' : 'painel';
      if (/keyevent 82/.test(cmd)) s.at = 'info';
      return screens[s.at]?.() ?? [];
    },
    /** O desenho interno: sem textos, com o que está visível e em foco. */
    top: async () => {
      const raiz = { id: '', x: 0, y: 0, w: 1920, h: 1080, visivel: true, foco: false, pai: null, filhos: [] };
      const seen = (screens[s.at === 'faixa' ? 'cheia' : s.at]?.() ?? []).map((n) => ({ ...n, visivel: true, foco: false, pai: raiz, filhos: [] }));
      const add = (id, pai, extra = {}) => { const n = { id, x: 0, y: 0, w: 100, h: 50, visivel: true, foco: false, pai, filhos: [], ...extra }; pai.filhos.push(n); seen.push(n); return n; };
      if (['cheia', 'faixa'].includes(s.at) && !s.som) add('mIvPlayStatus', raiz);
      if (s.at === 'cheia' && s.barra) add('mSeekBar', seen.find((n) => n.id === 'mPlayerWindow'), { foco: s.barra === 'foco' });
      if (s.at === 'faixa') {
        const settings = add('mPlaySettingView', raiz);
        if (!s.filme) { const row = add('', add('mSelectionView', settings)); [35, 36, 37].forEach((n, i) => add('mImgPlaying', add('', row, { x: i * 160, foco: i === s.cursor }), { visivel: n === s.ep })); }
      }
      return seen.length ? [raiz, ...seen] : [];
    },
    seeks: async () => s.pulos,
    press: async (...codes) => { for (const code of codes) await d.key(code); },
    key: async (code, times = 1) => { s.feito.push(`tecla ${code}x${times}`); if (s.at === 'cheia' && (code === 21 || code === 22) && !s.barra) s.barra = 'foco'; if (s.at === 'cheia' && code === 20) { s.at = 'faixa'; s.cursor = 0; return; } if (s.at === 'faixa') { if (code === 22) s.cursor = Math.min(2, s.cursor + 1); if (code === 21) s.cursor = Math.max(0, s.cursor - 1); if (code === 23) s.ep = 35 + s.cursor; if (code === 23 || code === 4) s.at = 'cheia'; return; } if (code === 85 && s.at !== 'titulo') s.som = !s.som; if (code === 4) s.at = s.at === 'cheia' ? 'titulo' : s.at === 'canal' ? 'inicio' : 'inicio'; if (s.at === 'youtube' && code !== 23) s.som = code === 126; },
    tap: async (n) => {
      s.feito.push(`toque ${n.texto || n.id}`);
      s.at = { mImgRecords: 'lista', mFlMainLive: 'canal', tvVideoName: 'pergunta', mBtnContinue: 'titulo', mLayoutFullscreen: 'cheia' }[n.id] ?? s.at;
      if (n.id === 'mTvChannelName' || n.id === 'mTextChannel') { s.canal = n.texto; s.at = 'canal'; }
    },
    type: async (t) => { s.digitado = t; },
    shell: async (...a) => { s.feito.push(a.join(' ')); if (a[0] === 'am') s.at = 'youtube'; return 'Events injected: 1'; },
    playing: async () => s.som,
  };
  return { s, d };
}

beforeEach(() => saveChannels({ canais: [], barra: BAR }));

describe('o que a pessoa pede', () => {
  test.each([
    ['continua Black Clover na TV', { acao: 'continuar', nome: 'black clover', retomar: true }], ['solta o episódio que eu tava assistindo na TV', { acao: 'continuar', retomar: true }], ['abre o Brasil TV', { acao: 'inicio-app' }],
    ['abre o histórico no Brasil TV', { acao: 'lista', lista: 'historico' }], ['abre filmes no Brasil TV', { acao: 'aba', aba: 'filmes' }], ['pesquisa Sakamoto Days no Brasil TV', { acao: 'pesquisar', termo: 'sakamoto days' }],
    ['próximo episódio', { acao: 'episodio', passo: 1 }], ['coloca o episódio 12 de Black Clover na TV', { acao: 'titulo', nome: 'black clover', episodio: 12 }],
    ['pausa a TV', { acao: 'pausar' }], ['despausa a TV', { acao: 'tocar' }], ['pesquisa lofi hip hop no YouTube da TV', { acao: 'youtube', termo: 'lofi hip hop' }], ['abre o primeiro na TV', { acao: 'escolher', numero: 1 }],
    ['coloca na Globo na TV', { acao: 'canal', nome: 'globo' }], ['salva meus canais favoritos', { acao: 'salvar-canais' }],
  ])('%s', (frase, pedido) => expect(tvRequest(frase)).toEqual({ acao: 'assistir', pedido }));

  test('com os favoritos salvos, basta o nome do canal', () => {
    expect(tvRequest('abre a Globo')).toBeNull();
    saveChannels({ canais: FAVORITOS });
    expect(tvRequest('abre a Globo')).toEqual({ acao: 'assistir', pedido: { acao: 'canal', nome: 'globo' } });
    expect(tvRequest('Jarvis, coloca no GNT')?.pedido.nome).toBe('gnt');
    expect(['globo', 'globo hd mais', 'globo rj hd', 'gnt', 'sbt'].map((n) => favoriteChannel(n))).toEqual(['GLOBO RJ HD', 'GLOBO RJ HD+', 'GLOBO RJ HD', 'GNT HD', null]);
    for (const f of ['abre a rede', 'abre o site da Globo', 'vi na Globo que vai chover', 'abre o projeto Globo']) expect([f, tvRequest(f)]).toEqual([f, null]);
  });
  test('continua valendo o que já existia', () => {
    expect(tvRequest('coloca o volume da TV em 40')).toEqual({ acao: 'volume', valor: 40 });
    expect(tvRequest('abre a Netflix na TV')).toEqual({ acao: 'abrir', app: 'netflix' });
    for (const f of ['pausa a música', 'pesquisa o preço de TV no Google', 'vi na TV que vai chover', 'abre o projeto TV', 'a TV do vizinho está alta']) expect([f, tvRequest(f)]).toEqual([f, null]);
  });
  test('o nome falado cabe no título', () => {
    expect(sameTitle('black cover', 'Black Clover Temp.1')).toBe(true);
    expect(sameTitle('black clover temporada 2', 'Black Clover Temp.1')).toBe(false);
    expect(sameTitle('naruto', 'Black Clover Temp.1')).toBe(false);
    expect(['Creed III', 'Creed II', 'Creed: Nascido para Lutar'].map((t) => sameTitle('creed 2', t))).toEqual([false, true, false]);
  });
});

describe('Brasil TV', () => {
  test('continua de onde parou, em tela cheia', async () => {
    const { s, d } = fakeBox();
    expect(await runWatch({ acao: 'continuar', nome: 'black cover', retomar: true }, d)).toBe('Abri Black Clover, temporada 1, episódio 35, de onde você parou.');
    expect(s.at).toBe('cheia');
  });
  test('próximo episódio parte do histórico', async () => {
    const { s, d } = fakeBox();
    expect(await runWatch({ acao: 'episodio', passo: 1 }, d)).toBe('Coloquei o episódio 36 de Black Clover, temporada 1.');
    expect(s.feito).toContain('toque 36');
  });
  test('com o vídeo aberto, próximo e anterior trocam sem sair dele', async () => {
    const { s, d } = fakeBox({ at: 'cheia' });
    expect(await runWatch({ acao: 'episodio', passo: 1 }, d)).toBe('Coloquei o próximo episódio.');
    expect([s.at, s.ep]).toEqual(['cheia', 36]);
    expect(await runWatch({ acao: 'episodio', passo: -1 }, d)).toBe('Voltei para o episódio anterior.');
    expect(s.ep).toBe(35);
    expect(s.feito.some((f) => f.startsWith('toque'))).toBe(false);
  });
  test('filme não tem próximo episódio', async () => {
    const { s, d } = fakeBox({ at: 'cheia' });
    s.filme = true;
    expect(await runWatch({ acao: 'episodio', passo: 1 }, d)).toBe('Isso não tem lista de episódios. Deve ser um filme.');
    expect(s.at).toBe('cheia');
  });
  test('a tecla só alterna: confere o som antes, e não faz o contrário', async () => {
    const { s, d } = fakeBox({ at: 'cheia', som: false });
    expect(await runWatch({ acao: 'pausar' }, d)).toBe('Pausei a TV.');
    expect(s.feito).toEqual([]);
    expect(await runWatch({ acao: 'tocar' }, d)).toBe('Voltou a tocar na TV.');
    expect(s.som).toBe(true);
  });
  test('na janela pequena a pausa não vale: vai para a tela cheia', async () => {
    const { s, d } = fakeBox({ at: 'titulo' });
    expect(await runWatch({ acao: 'pausar' }, d)).toBe('Pausei a TV.');
    expect([s.at, s.som]).toEqual(['cheia', false]);
  });
  test('canal: favorito salvo vai direto; fora dele, vai para a lupa', async () => {
    const { s, d } = fakeBox();
    expect(await runWatch({ acao: 'salvar-canais' }, d)).toMatch(/^Salvei 5 canais favoritos/);
    expect(listChannels()).toEqual(FAVORITOS);
    expect(await runWatch({ acao: 'canal', nome: 'globo' }, d)).toBe('Coloquei em GLOBO RJ HD.');
    expect(s.digitado).toBe('');
    expect(await runWatch({ acao: 'canal', nome: 'sbt' }, d)).toBe('Coloquei em SBT HD. Também tem SBT UHD.');
    expect(await runWatch({ acao: 'canal', nome: 'espn' }, d)).toMatch(/^Não achei o canal espn/);
  });
  test('TV que para de responder vira aviso, não erro', async () => {
    const { d } = fakeBox();
    d.focus = async () => { throw new Error('offline'); };
    expect(await runWatch({ acao: 'continuar' }, d)).toMatch(/parou de responder/);
    expect((await runTv({ acao: 'assistir', pedido: { acao: 'pausar' } }, { tvs: () => [{ nome: 'TV Box', ip: '192.168.0.9', tipo: 'adb' }], connect: async () => 'sem-resposta' })).fala).toMatch(/não respondeu/);
  });
});

describe('YouTube na TV', () => {
  test('o que se pesquisa nunca vira comando no terminal da TV', async () => {
    const { s, d } = fakeBox();
    await runWatch({ acao: 'youtube', termo: "bolo'; reboot $(id) `x` & (a) !*~" }, d);
    const url = s.feito.find((c) => c.startsWith('am start')).match(/search_query=(\S+)/)[1];
    expect(url).toMatch(/^[A-Za-z0-9%._-]+$/);
  });
  test('abre o segundo da lista e pausa', async () => {
    const { s, d } = fakeBox({ at: 'youtube' });
    await runWatch({ acao: 'escolher', numero: 2 }, d);
    expect(s.feito).toEqual(['tecla 22x1', 'tecla 23x1']);
    expect(await runWatch({ acao: 'pausar' }, d)).toBe('Pausei a TV.');
  });
});

describe('tela da TV no celular, quando o aplicativo não deixa fotografar', () => {
  const XML = '<node index="0" text="A&amp;E &lt;b&gt;" resource-id="com.x:id/mTvChannelName" clickable="true" focused="true" selected="false" bounds="[274,453][544,491]" /><node text="" bounds="[0,0][1920,1080]" /><node text="x" bounds="[5,5][5,5]" />';
  test('lê os textos e desenha nos mesmos lugares, sem deixar passar código', () => {
    const nodes = parseUi(XML);
    expect(nodes).toHaveLength(2);
    expect(nodes[0]).toMatchObject({ texto: 'A&E <b>', id: 'mTvChannelName', x: 274, y: 453, w: 270, h: 38, foco: true });
    const svg = drawUi(nodes, { w: 1920, h: 1080 });
    expect(svg).toMatch(/^<svg /);
    expect(svg).not.toContain('<b>');
    expect(svg).toContain('x="274" y="453"');
  });
  test('vídeo em tela cheia esconde o que está por baixo', () => {
    const nodes = [node('mPlayerWindow', '', 0, 0, 1920, 1080), node('mTextTitle', 'Por baixo', 80, 50, 300, 60)];
    expect(fullscreen(nodes)).toBe(true);
    expect(drawUi(nodes, { w: 1920, h: 1080 })).not.toContain('Por baixo');
  });
  test('foto vazia vira desenho, e o toque cai no lugar certo', async () => {
    const run = jest.fn(async () => '');
    const tv = createTvScreen({ tvs: () => [{ nome: 'TV Box', ip: '192.168.0.9', tipo: 'adb' }], connect: async () => 'pronta', shot: async () => Buffer.alloc(0), run, open: () => ({ read: async () => parseUi(XML) }) });
    expect((await tv.ver()).toString()).toMatch(/^<svg /);
    await tv.tocar({ x: 0.5, y: 0.5 });
    expect(run).toHaveBeenLastCalledWith(['-s', '192.168.0.9:5555', 'shell', 'input', 'tap', '960', '540']);
  });
  test('uma leitura por vez: se falhar, espera e tenta de novo', async () => {
    let n = 0;
    const d = device('192.168.0.9', { wait: async () => {}, run: async () => { n += 1; if (n === 1) throw new Error('Killed'); return n === 2 ? '' : XML; } });
    expect(await d.read()).toHaveLength(2);
    expect(n).toBe(3);
  });
});

describe('pular no vídeo e trocar de episódio', () => {
  test.each([['volta 15 segundos', -15], ['avança um minuto na TV', 60], ['volta um pouco na TV', -15], ['pula 10 segundos pra frente', 10], ['volta o vídeo 10 segundos', -10]])('%s', (f, segundos) => expect(tvRequest(f)?.pedido).toEqual({ acao: 'pular', segundos }));
  test.each(['volta um pouco', 'volta em 10 minutos', 'me lembra em 10 minutos', 'volta', 'avança'])('não é com a TV: %s', (f) => expect(tvRequest(f)).toBeNull());
  test.each([['volta para o episódio anterior', -1], ['passa para o próximo episódio', 1], ['pula o episódio na TV', 1]])('%s', (f, passo) => expect(tvRequest(f)?.pedido).toEqual({ acao: 'episodio', passo }));
  test('cada toque são 5 segundos no Brasil TV, um por vez', async () => {
    const { s, d } = fakeBox({ at: 'cheia' });
    expect(await runWatch({ acao: 'pular', segundos: -15 }, d)).toBe('Voltei 15 segundos.');
    expect(s.feito.slice(-2)).toEqual(['tecla 21x1', 'tecla 21x3']); // a barra estava escondida: o primeiro toque só a mostra
    expect(await runWatch({ acao: 'pular', segundos: 9999 }, d)).toBe('Avancei 10 minutos.');
    s.barra = 'atras'; // o foco ficou na página de trás: não finge que pulou
    expect(await runWatch({ acao: 'pular', segundos: 5 }, d)).toMatch(/não aceitou o pulo/);
    s.at = 'canal';
    expect(await runWatch({ acao: 'pular', segundos: 5 }, d)).toBe('Canal ao vivo não avança nem volta.');
  });
});

test('"desliga a TV" desliga a TV Box, e diz como ligar de novo', async () => {
  const send = jest.fn(async () => 'ok');
  const { fala } = await runTv({ acao: 'tecla', tecla: 'desligar' }, { tvs: () => [{ nome: 'TV Box', ip: '192.168.0.9', tipo: 'adb' }], send });
  expect(send.mock.calls.map(([, w]) => w)).toEqual([{ tecla: 'desligar' }]);
  expect(fala).toMatch(/Para ligar de novo, use o controle dela/);
});

describe('depois de ouvir as notificações do celular', () => {
  beforeEach(async () => { forgetPhone(); await phoneAction({ acao: 'notificacoes' }, { send: async () => 'No WhatsApp do celular há mensagem de Carlos. Outras: Buser, 1, YouTube, 1.' }); });
  test.each(['Tá, agora você me mostra o que é esse buzzer, o que é esse YouTube, o que está aparecendo?', 'Essa mensagem de Carlos é o quê?', 'o que é esse Buser?'])('%s', async (f) => {
    expect(phoneRequest(f)).toEqual({ acao: 'detalhe', sobre: f });
    expect(await phoneAction({ acao: 'detalhe', sobre: f }, { send: async () => '1 aviso de Carlos.' })).toMatch(/precisa ser atualizado/);
  });
  test.each(['o que é jazz?', 'esse e-mail do Carlos é o quê?', 'manda uma mensagem pro Carlos falando oi'])('outro assunto: %s', (f) => expect(phoneRequest(f)).toBeNull());
  test('sem ter falado de notificações, não é com elas', () => { forgetPhone(); expect(phoneRequest('Essa mensagem de Carlos é o quê?')).toBeNull(); });
});
