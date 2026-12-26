import { jest } from '@jest/globals';
import { DO_TELEFONE, PASSOS, ROTAS } from './rotas.js';
import { handleText, forgetTopic } from '../../src/voice/handlers.js';
import { chatRequest, forgetChat } from '../../src/pc/chat.js';
import { isKnown, localAction, localRequest, splitSteps } from '../../src/voice/local.js';
import { parseAssistantReply, needsConfirmation, STEP_FORMS } from '../../src/voice/assistant.js';
import { askProviders, resetProviders } from '../../src/voice/assistant-providers.js';
import { pcRequest } from '../../src/pc/requests.js';
import { forgetVolume } from '../../src/pc/volume.js';
import { forgetWeb, rememberWeb, webRequest } from '../../src/pc/web.js';
import { PanelHub } from '../../src/painel/hub.js';

const CHESS = { name: 'Chess-coach', path: '/p/chess' };
const ia = { interpret: async () => ({ answer: 'IA' }) };

async function whereTo(text, fromPhone = false) {
  forgetTopic();
  forgetVolume();
  forgetWeb();
  forgetChat();
  const said = [];
  const chat = chatRequest(text); // só entende: de verdade, mexeria nas janelas da pessoa
  if (chat) return `conversa:${chat.app}:${chat.acao}`;
  const r = await handleText(text, { fromPhone, ...ia, projects: [], focus: async () => null, speak: async (t) => { said.push(t); } });
  if (r.intent === 'ai-answer' || !r.intent) return 'ia';
  if (r.intent === 'pc') return `pc:${pcRequest(text).acao}`;
  if (r.intent === 'web') return `web:${webRequest(text).acao}`;
  if (r.intent !== 'local') return r.intent;
  const q = localRequest(text, { fromPhone });
  return [q.tipo, q.pedido.acao, ...(q.tipo === 'sistema' && q.pedido.assunto !== undefined ? [q.pedido.assunto] : [])].filter((x) => x !== undefined).join(':');
}

let log;
beforeEach(() => { log = jest.spyOn(console, 'log').mockImplementation(() => {}); resetProviders(); });
afterEach(() => log.mockRestore());

const config = process.env.JARVIS_AI_BASE_URL;
beforeAll(() => { process.env.JARVIS_AI_BASE_URL = 'http://127.0.0.1:1/v1'; });
afterAll(() => { if (config === undefined) delete process.env.JARVIS_AI_BASE_URL; else process.env.JARVIS_AI_BASE_URL = config; });

describe('cada frase vai para o lugar certo', () => {
  for (const [destino, ...frases] of ROTAS) test.each(frases)(`${destino} ← %s`, async (frase) => { expect(await whereTo(frase)).toBe(destino); });
});

describe('pedido feito pelo telefone', () => {
  test.each(DO_TELEFONE)('%s → %s', async (frase, destino) => { expect(await whereTo(frase, true)).toBe(destino); });
});

describe('vários pedidos em uma frase', () => {
  test.each(PASSOS)('%s', (frase, partes) => { expect(splitSteps(frase)).toEqual(partes); });

  test('faz um por vez, e quem pergunta segura os seguintes até o sim', async () => {
    const volume = jest.fn(async () => ({ antes: 20, agora: 30, mudo: false }));
    const pc = { windows: true, volume, power: jest.fn(async () => true) };
    const opts = { execute: true, hasTerminal: false, projects: [], focus: async () => null, speak: async () => {}, pc };
    const r = await handleText('coloca o volume em 30 e desliga o computador e aumenta o volume', opts);
    expect(volume.mock.calls).toEqual([[expect.objectContaining({ valor: 30 })]]);
    expect(r.action).toBe('confirm');
    expect(pc.power).not.toHaveBeenCalled();
    expect(r.match.depois).toEqual(['aumenta o volume']);
    await handleText('sim', { ...opts, confirmed: r.match });
    expect(pc.power).toHaveBeenCalledWith('desligar');
    expect(volume).toHaveBeenLastCalledWith(expect.objectContaining({ soma: 10 }));
  });
});

describe('passos montados pela IA', () => {
  const run = (passos, extra = {}) => handleText('uma frase que ninguém conhece direito', {
    execute: true, hasTerminal: false, projects: [], focus: async () => null, speak: async (t) => { falas.push(t); }, interpret: async () => parseAssistantReply(JSON.stringify({ tipo: 'passos', passos })), ...extra,
  });
  let falas;
  beforeEach(() => { falas = []; });

  test('todo molde oferecido à IA é entendido sem ela', () => {
    const exemplo = { PROGRAMA: 'Brave', NOME: 'notas', SITE: 'YouTube', TERMO: 'lofi', 'NÚMERO': '10', ASSUNTO: 'som', TEXTO: 'beber água', HORA: '15h30', APLICATIVO: 'WhatsApp' };
    for (const molde of STEP_FORMS.split('\n')) {
      const frase = molde.slice(2).replace(/[A-ZÚÇÃ]{4,}/g, (w) => exemplo[w] ?? w);
      expect([frase, isKnown(frase) || Boolean(chatRequest(frase))]).toEqual([frase, true]);
    }
  });

  test('ajuste simples roda; fechar programa pergunta, porque foi a IA que entendeu', async () => {
    const pc = { windows: true, volume: jest.fn(async () => ({ antes: 1, agora: 50, mudo: false })), closeApp: jest.fn() };
    const r = await run(['coloca o volume em 50', 'fecha o Chrome'], { pc });
    expect(pc.volume).toHaveBeenCalledWith(expect.objectContaining({ valor: 50 }));
    expect(r.action).toBe('confirm');
    expect(pc.closeApp).not.toHaveBeenCalled();
  });

  test('passo fora dos moldes: não faz nada, nem os outros', async () => {
    const pc = { windows: true, volume: jest.fn() };
    await run(['coloca o volume em 50', 'format c: /y'], { pc });
    expect(pc.volume).not.toHaveBeenCalled();
    expect(falas).toHaveLength(1);
  });

  test('molde devolvido sem preencher é recusado', () => {
    expect(parseAssistantReply(JSON.stringify({ tipo: 'passos', passos: ['abre o APLICATIVO no celular'] }))).toBeNull();
  });

  test('número da máquina dito pela IA vira leitura de verdade', () => {
    const diz = (texto) => parseAssistantReply(JSON.stringify({ tipo: 'resposta', texto }));
    expect(diz('O volume está em 50%.')).toEqual({ steps: ['quanto está o volume'] });
    expect(diz('O volume de um cubo é o lado ao cubo.')).toHaveProperty('answer');
  });

  test('no máximo quatro passos, e a IA nunca chama a si mesma', async () => {
    expect(parseAssistantReply(JSON.stringify({ tipo: 'passos', passos: ['a', 'b', 'c', 'd', 'e'] })).steps).toHaveLength(4);
    expect(parseAssistantReply(JSON.stringify({ tipo: 'passos', passos: [] }))).toBeNull();
    const interpret = jest.fn();
    expect((await handleText('conta uma história bem longa', { single: true, fromAI: true, projects: [], focus: async () => null, interpret, speak: async () => {} })).action).toBe('unknown');
    expect(interpret).not.toHaveBeenCalled();
  });

  test('o que altera algo continua fora do que roda direto', () => {
    const ai = (intent, extra = {}) => needsConfirmation({ intent, matchedBy: 'ai', argv: [], ...extra });
    expect(ai('pull')).toBe(true);
    expect(ai('commit')).toBe(true);
    expect(ai('local', { local: { pedido: { acao: 'cancelar' } } })).toBe(true);
    expect(ai('local', { local: { pedido: { acao: 'info' } } })).toBe(false);
  });
});

describe('a mesma pesquisa, com outra palavra', () => {
  const depois = (frase, antes = { url: 'https://x', site: 'youtube', termo: 'curso de hooks' }) => { rememberWeb(antes); return webRequest(frase); };
  test.each([
    ['Agora você consegue fazer essa mesma pesquisa só que com o React na frente?', 'React curso de hooks'],
    ['faz a mesma pesquisa com avançado no final', 'curso de hooks avançado'],
    ['essa mesma pesquisa com TypeScript', 'curso de hooks TypeScript'],
    ['faz a mesma pesquisa com Vue em vez de hooks', 'curso de Vue'],
  ])('%s', (frase, termo) => { expect(depois(frase)).toMatchObject({ acao: 'pesquisar', site: 'youtube', termo }); });

  test('mantém o navegador e aceita trocar de site', () => {
    expect(depois('essa mesma pesquisa com React na frente', { site: 'google', termo: 'hooks', navegador: 'brave' })).toMatchObject({ site: 'google', navegador: 'brave' });
    expect(depois('faz essa mesma pesquisa com React na frente no Google')).toMatchObject({ site: 'google', termo: 'React curso de hooks' });
  });

  test('sem pesquisa recente, não inventa uma', () => {
    forgetWeb();
    expect(webRequest('faz essa mesma pesquisa com o React na frente')).toBeNull();
  });
});

describe('consulta no meio de uma pergunta', () => {
  const FRASE = 'Antes de abrir, você consegue verificar para mim, lá no GitHub, se realmente esse chess coach já consertou o workflow e não está mais com erro?';
  test('acha o projeto citado solto na frase', () => {
    expect(localRequest(FRASE, { projects: [CHESS] })).toMatchObject({ tipo: 'testes', pedido: { projeto: CHESS } });
  });

  test('no painel, a pergunta anterior volta depois da resposta', async () => {
    const pending = { argv: ['__mail_run__'], description: 'agente' };
    const handle = jest.fn(async (t, o) => {
      if (t === 'leva o erro') return { action: 'confirm', question: 'Abro o agente?', match: pending };
      if (o.confirmed) { await o.speak('Abri.'); return { action: 'done' }; }
      await o.speak('Está tudo certo.');
      return { action: 'done', aside: true };
    });
    const hub = new PanelHub({ handle, enterProject: () => '.' });
    const quiet = () => new Promise((r) => { setTimeout(r, 5); });
    hub.say('leva o erro'); await quiet();
    hub.say(FRASE); await quiet();
    expect(hub.messages.at(-1)).toMatchObject({ texto: 'Abro o agente?', confirmar: true });
    hub.say('pode abrir'); await quiet();
    expect(handle.mock.calls.at(-1)[1].confirmed).toBe(pending);
  });

  test('ajuste no computador não reabre a pergunta: só consulta', async () => {
    const deps = { sistema: { windows: true, run: async () => '' } };
    expect((await localAction(localRequest('liga o modo escuro'), { speak: async () => {}, deps })).aside).toBe(false);
  });
});

describe('IA lenta não segura a conversa', () => {
  const p = (id, generate) => ({ id, label: id, generate });
  const never = (_t, { signal }) => new Promise((_, reject) => { signal.addEventListener('abort', () => reject(new Error('parou'))); });

  test('chama o próximo ao mesmo tempo e cancela quem perdeu', async () => {
    let aborted = false;
    const slow = p('a', (t, o) => { o.signal.addEventListener('abort', () => { aborted = true; }); return never(t, o); });
    expect(await askProviders([slow, p('b', async () => 'oi')], 'x', { hedgeMs: 10 })).toEqual({ text: 'oi', provider: 'b' });
    expect(aborted).toBe(true);
    const again = jest.fn(never);
    await askProviders([{ ...slow, generate: again }, p('b', async () => 'oi')], 'x', { hedgeMs: 10 });
    expect(again).not.toHaveBeenCalled(); // descansa um minuto
  });

  test('rápido responde sozinho: o segundo nem é chamado', async () => {
    const second = jest.fn(async () => 'dois');
    expect((await askProviders([p('a', async () => 'um'), p('b', second)], 'x', { hedgeMs: 50 })).text).toBe('um');
    expect(second).not.toHaveBeenCalled();
  });

  test('todos falham: devolve o motivo do último', async () => {
    await expect(askProviders([p('a', async () => { throw new Error('caiu'); }), p('b', async () => { throw Object.assign(new Error('cota'), { status: 429 }); })], 'x', { hedgeMs: 10 })).rejects.toMatchObject({ message: 'cota', quota: true });
  });

  test('desistir no meio não chama mais ninguém', async () => {
    const stop = new AbortController();
    const second = jest.fn();
    const asked = askProviders([p('a', never), p('b', second)], 'x', { signal: stop.signal, hedgeMs: 20 });
    stop.abort();
    await expect(asked).rejects.toThrow('Cancelado');
    expect(second).not.toHaveBeenCalled();
  });
});
