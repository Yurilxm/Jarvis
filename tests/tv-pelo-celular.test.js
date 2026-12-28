import fs from 'node:fs';
import path from 'node:path';
import { about, MARK, parseNotifications, sayNotifications } from '../src/phone/notifications.js';
import { phoneAction } from '../src/phone/requests.js';
import { parseKeypad } from '../src/tv/remote.js';
import { tvRequest } from '../src/tv/requests.js';
import { episodeRow, has, parseTop, videoOnly } from '../src/tv/tree.js';

describe('série, temporada, episódio e minuto em um pedido só', () => {
  test.each([
    ['coloca Percy Jackson e os Olimpianos temporada 1 episódio 3 no minuto 10 na TV', { temporada: 1, episodio: 3, segundos: 600 }],
    ['coloca Naruto temporada 2 episódio 5 na TV', { temporada: 2, episodio: 5 }],
    ['coloca o filme Creed 2 no minuto 30 na TV', { filme: true, segundos: 1800 }],
  ])('%s', (frase, quer) => {
    const r = tvRequest(frase);
    expect(r?.pedido).toMatchObject({ acao: 'titulo', ...quer });
    if (!quer.segundos) expect(r.pedido.segundos ?? null).toBeNull(); // sem minuto, é do início
  });
  test('o número do filme faz parte do nome', () => expect(tvRequest('coloca o filme Creed 2 no minuto 30 na TV').pedido.nome).toMatch(/creed 2$/));
  test.each(['me lembra do episódio 5 amanhã', 'que horas passa o filme na TV?'])('não coloca nada: %s', (f) => expect(tvRequest(f)?.pedido?.acao).not.toBe('titulo'));
});

describe('o desenho interno da tela da TV', () => {
  const line = (n, id, box, flags = 'V.E......') => `${' '.repeat(n)}android.view.View{1a2b ${flags} ........ ${box}${id ? ` #7f0b app:id/${id}` : ''}}`;
  const video = [line(4, '', '0,0-1920,1080'), line(6, 'mPlayerWindow', '0,0-1920,1080')];
  const lista = [line(6, 'mPlaySettingView', '0,600-1920,1080'), line(8, 'mSelectionView', '0,0-1920,200'), line(10, '', '0,0-1920,100'),
    line(12, '', '0,0-150,72'), line(14, 'mImgPlaying', '0,0-40,40'), line(12, '', '160,0-310,72').replace('........ 160', '.F...... 160'), line(14, 'mImgPlaying', '0,0-40,40', 'G.E......')];
  test('soma as posições e sabe o que está visível', () => {
    const nodes = parseTop([...video, ...lista].join('\n'));
    expect(nodes.find((n) => n.id === 'mSelectionView')).toMatchObject({ x: 0, y: 600 });
    expect(has(nodes, 'mPlaySettingView')).toBe(true);
    expect(episodeRow(nodes)).toEqual([{ foco: false, tocando: true }, { foco: true, tocando: false }]);
  });
  test('vídeo sozinho só quando não há nada por cima', () => {
    expect(videoOnly(parseTop(video.join('\n')))).toBe(true);
    expect(videoOnly(parseTop([...video, ...lista].join('\n')))).toBe(false);
    expect(parseTop('texto qualquer')).toEqual([]);
  });
});

test('sem um controle que tenha as teclas, não escolhe entrada nenhuma', () => expect(parseKeypad('add device 1: /dev/input/event3\n  name:     "mouse"\n')).toBeNull());

describe('o texto das notificações do celular', () => {
  const answer = (l) => MARK + JSON.stringify(l);
  const wa = { app: 'WhatsApp', pacote: 'com.whatsapp', de: 'Carlos', texto: 'Oba', em: 1 };
  const yt = { app: 'YouTube', pacote: 'com.google.android.youtube', de: 'Canal Exemplo', texto: 'Vídeo novo https://exemplo.com/x', em: 2 };
  test('diz quem escreveu e o quê; links não são lidos', () => {
    const fala = sayNotifications(parseNotifications(answer([wa, yt])), { detalhe: true });
    expect(fala).toMatch(/No WhatsApp, Carlos escreveu: Oba\./);
    expect(fala).toMatch(/YouTube: Canal Exemplo: Vídeo novo um link\./);
  });
  test('a pergunta escolhe a notificação', () => expect(about(parseNotifications(answer([wa, yt])), 'essa mensagem de Carlos é o quê?').map((n) => n.de)).toEqual(['Carlos']));
  test('resposta estranha não vira notificação', () => { for (const s of ['', 'oi', `${MARK}{`, null]) expect(parseNotifications(s)).toBeNull(); });
  test('na segunda tentativa também vira fala e cartões, nunca a lista crua', async () => {
    let n = 0;
    let cards = null;
    const fala = await phoneAction({ acao: 'notificacoes' }, { send: async () => (n++ ? answer([wa]) : null), devices: async () => [{ serial: 'x', estado: 'device' }], show: async () => {}, connected: async () => 1, waitMs: 50, cards: (l) => { cards = l; } });
    expect(fala).toBe('Uma mensagem no WhatsApp, de Carlos.');
    expect(cards).toHaveLength(1);
  });
  test('os cartões recebem as mesmas que foram faladas', async () => {
    let cards = null;
    const fala = await phoneAction({ acao: 'detalhe', sobre: 'essa do Carlos' }, { send: async () => answer([wa, yt]), cards: (l) => { cards = l; } });
    expect(fala).toContain('Oba');
    expect(cards.map((n) => n.de)).toEqual(['Carlos']);
  });
});

describe('a TV sem o computador, dentro do aplicativo', () => {
  const root = path.resolve('.');
  const own = path.join(root, 'android/app/src/main/assets/tv-celular');
  const node = { 'node:fs': 'no/fs.js', 'node:path': 'no/path.js', 'node:child_process': 'no/child_process.js' };
  /** O arquivo do aplicativo, ou o do computador que é copiado para lá na hora de gerar. */
  const find = (rel) => {
    if (fs.existsSync(path.join(own, rel))) return path.join(own, rel);
    const copied = /^src\/(tv\/(?!discover)[\w-]+|voice\/intentMatcher|voice\/intents|voice\/self-correct|voice\/vosk\/wakewords)\.js$/.test(rel);
    return copied && fs.existsSync(path.join(root, rel)) ? path.join(root, rel) : null;
  };
  test('tudo o que as regras importam existe no celular, com os mesmos nomes', () => {
    const seen = new Set();
    const visit = (rel) => {
      if (seen.has(rel)) return;
      seen.add(rel);
      const text = fs.readFileSync(find(rel), 'utf-8');
      for (const [, names, from] of text.matchAll(/(?:import|export|const) (\{[^}]+\}|\w+)(?: from| = await import\() ?'([^']+)'/g)) {
        const target = from.startsWith('node:') ? node[from] : path.posix.join(path.posix.dirname(rel), from);
        expect([rel, from, Boolean(target && find(target))]).toEqual([rel, from, true]);
        const code = fs.readFileSync(find(target), 'utf-8');
        for (const name of names.startsWith('{') ? names.slice(1, -1).split(',').map((n) => n.trim().split(' as ')[0]) : ['default']) expect([target, name, new RegExp(`export (?:default|(?:async )?(?:const|let|class|function\\*?) ${name}\\b)`).test(code)]).toEqual([target, name, true]);
        visit(target);
      }
    };
    visit('app.js');
    expect(seen.has('src/tv/watch.js')).toBe(true);
  });
  test('procura a TV só no Wi-Fi, nunca na rede da operadora ou na VPN, e só quando a pessoa pede', () => {
    const kt = fs.readFileSync(path.join(root, 'android/app/src/main/java/com/jarvis/celular/TvPorRede.kt'), 'utf-8');
    expect(kt).toContain('TRANSPORT_WIFI) && !it.hasTransport(NetworkCapabilities.TRANSPORT_VPN)');
    expect(kt).not.toContain('NetworkInterface');
    expect(kt).toMatch(/fun ligar\(ip: String\): String \{\s+if \(!vizinho\(ip\)\) return SEM_RESPOSTA/);
    expect(fs.readFileSync(path.join(own, 'app.js'), 'utf-8')).toContain("estado === 'sem-resposta' && procurar");
  });
});
