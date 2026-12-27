import fs from 'node:fs';
import { beforeEach, afterEach, describe, expect, jest, test } from '@jest/globals';
import { createDraft, draftCommand, draftRequest, readDraft, rewriteText } from '../src/pc/draft.js';
import { dictating, dictationLeft, dictationRequest, forgetDraft, runDictation, stopDictation, takingNotes, unwritten } from '../src/pc/dictation.js';
import { getVoiceConfigPath } from '../src/voice/config.js';
import { looksSecret } from '../src/voice/context-hints.js';
import { handleText } from '../src/voice/handlers.js';

const writes = async (said) => [{ op: 'escrever', texto: said }];
const ai = (acoes) => ({ ask: async () => JSON.stringify({ acoes }) });
const down = { ask: async () => { throw new Error('fora do ar'); } };

/** Uma tela falsa: a janela da frente e o que foi digitado em cada uma. */
function screen(front = 'A') {
  const s = { front, typed: {}, open: new Set(['A', 'B']), cut: Infinity };
  s.type = jest.fn(async (t = '', { alvo, frente } = {}) => {
    const janela = () => `Texto - Programa ${s.front}`;
    if (alvo && !s.open.has(alvo)) return { ok: false, motivo: 'fechada', n: 0, janela: janela() };
    if (alvo && frente) s.front = alvo;
    if (alvo && alvo !== s.front) return { ok: false, motivo: 'outra', n: 0, janela: janela() };
    if (!s.front) return { ok: false, motivo: 'lugar', n: 0, janela: '' };
    const out = t.slice(0, s.cut);
    s.typed[s.front] = (s.typed[s.front] ?? '') + out;
    return { ok: out === t, motivo: out === t ? '' : 'outra', n: out.length, janela: janela(), alvo: s.front };
  });
  return s;
}

let log;
beforeEach(() => { log = jest.spyOn(console, 'log').mockImplementation(() => {}); forgetDraft(); });
afterEach(() => { log.mockRestore(); fs.rmSync(getVoiceConfigPath(), { force: true }); });

describe('ditado rápido', () => {
  const say = (texto, s) => runDictation({ acao: 'digitar', texto, continuo: true }, { type: s.type, windows: true });
  const begin = (s) => runDictation({ acao: 'comecar' }, { type: s.type, windows: true });

  test('espera 90 s pela próxima fala, ou o tempo escolhido no voice.json', async () => {
    const s = screen();
    await begin(s);
    expect(dictationLeft()).toBeGreaterThan(89000);
    stopDictation();
    fs.writeFileSync(getVoiceConfigPath(), '{"dictationIdleMs":30000}');
    await begin(s);
    expect(dictationLeft()).toBeLessThanOrEqual(30000);
    expect(dictationLeft()).toBeGreaterThan(29000);
    stopDictation();
    fs.writeFileSync(getVoiceConfigPath(), '{"dictationIdleMs":5}'); // absurdo: vale o padrão
    await begin(s);
    expect(dictationLeft()).toBeGreaterThan(89000);
  });

  test('com outra janela na frente não digita nela; guarda, avisa uma vez e escreve na volta', async () => {
    const s = screen();
    await begin(s);
    await say('primeira', s);
    s.front = 'B';
    expect((await say('segunda', s)).fala).toMatch(/quando você voltar para Programa A/);
    expect(await say('terceira', s)).toEqual({});
    s.front = 'A';
    await say('quarta', s);
    expect(s.typed).toEqual({ A: 'primeira segunda terceira quarta ' });
  });

  test('a janela muda no meio da frase: continua da letra em que parou', async () => {
    const s = screen();
    await begin(s);
    s.cut = 4;
    await say('primeira', s);
    s.cut = Infinity;
    await say('segunda', s);
    expect(s.typed.A).toBe('primeira segunda ');
  });

  test('acabou sem voltar para a janela: o trecho não se perde', async () => {
    const s = screen();
    await begin(s);
    s.front = 'B';
    await say('importante', s);
    expect(unwritten()).toMatch(/cola o rascunho/);
    expect((await runDictation({ acao: 'parar' }, { type: s.type, windows: true })).fala).toMatch(/encerrado.*não foi escrito/i);
    expect(dictating()).toBe(false);
    await runDictation(dictationRequest('cola o rascunho'), { type: s.type, windows: true });
    expect(s.typed).toEqual({ A: '', B: 'importante' });
  });

  test('janela fechada encerra e guarda', async () => {
    const s = screen();
    await begin(s);
    s.open.delete('A');
    expect((await say('importante', s)).fala).toMatch(/foi fechada.*cola o rascunho/);
    expect(dictating()).toBe(false);
  });

  test('uma ordem de rascunho dita no ditado rápido é texto, e nada vai à IA', async () => {
    const s = screen();
    const interpret = jest.fn();
    const opts = { execute: true, hasTerminal: false, projects: [], focus: async () => null, speak: async () => {}, interpret, local: { ditado: { type: s.type, windows: true } } };
    await handleText('modo ditado', opts);
    await handleText('apaga a última frase', opts);
    await handleText('modo rascunho', opts);
    expect(s.typed.A).toBe('apaga a última frase modo rascunho ');
    expect(interpret).not.toHaveBeenCalled();
  });
});

describe('o que é pedido sobre o rascunho', () => {
  test.each([
    ['modo rascunho', { fazer: 'comecar' }], ['Jarvis, começa um rascunho', { fazer: 'comecar' }], ['quero fazer um rascunho', { fazer: 'comecar' }],
    ['novo rascunho', { fazer: 'comecar', novo: true }], ['Modo rascunho: oi Ana, tudo bem?', { fazer: 'comecar', texto: 'oi Ana, tudo bem?' }],
    ['cola o rascunho', { fazer: 'colar' }], ['pode colar o rascunho aqui', { fazer: 'colar' }], ['lê o meu rascunho pra mim', { fazer: 'ler' }], ['como ficou o rascunho?', { fazer: 'ler' }],
    ['mostra o rascunho', { fazer: 'mostrar' }], ['continua o rascunho', { fazer: 'continuar' }], ['descarta o rascunho', { fazer: 'descartar' }], ['joga o rascunho fora', { fazer: 'descartar' }],
  ])('%s', (f, want) => expect(draftRequest(f)).toEqual({ acao: 'rascunho', ...want }));
  test.each(['escreve um rascunho de e-mail para o cliente', 'manda o rascunho pra Ana', 'o que é um rascunho?', 'tem um rascunho na minha caixa de entrada', 'cola isso', 'apaga os rascunhos do Gmail', 'modo ditado'])('não é: %s', (f) => expect(draftRequest(f)).toBeNull());
  test.each([['pronto, pode colar', { fazer: 'colar' }], ['cola aqui', { fazer: 'colar', aqui: true }], ['como ficou?', { fazer: 'ler' }], ['desfaz isso', { fazer: 'desfazer' }], ['apaga tudo', { fazer: 'descartar' }], ['mostra na tela', { fazer: 'mostrar' }]])('no modo: %s', (f, want) => expect(draftCommand(f)).toEqual(want));
  test.each(['a cola acabou ontem', 'mostra para o cliente que funciona', 'ele leu tudo', 'apaga tudo que for do cliente antigo', 'isso ficou como a gente queria'])('no modo, é texto: %s', (f) => expect(draftCommand(f)).toBeNull());
});

describe('o rascunho', () => {
  const draft = async (...falas) => { const d = createDraft({ read: writes }); for (const f of falas) await d.add(f); return d; };

  test('junta as falas, com parágrafo e linha nova', async () => {
    expect((await draft('Oi, Ana.', 'Tudo bem?', 'Novo parágrafo. A reunião mudou.', 'nova linha', 'Até lá.')).text()).toBe('Oi, Ana. Tudo bem?\n\nA reunião mudou.\nAté lá.');
  });
  test.each([
    ['apaga a última frase', 'Um. Dois.'], ['pensando bem, tira a última frase', 'Um. Dois.'], ['apaga isso', 'Um.'], ['apaga o último trecho', 'Um.'], ['tira a última palavra', 'Um. Dois.'],
  ])('sem a IA: %s', async (f, want) => {
    const read = jest.fn(writes);
    const d = createDraft({ read });
    await d.add('Um.');
    await d.add('Dois. Três.');
    read.mockClear();
    expect((await d.add(f)).fala).toBe('Apaguei.');
    expect(d.text()).toBe(want);
    expect(read).not.toHaveBeenCalled();
    expect(d.undo()).toBe(true);
    expect(d.text()).toBe('Um. Dois. Três.');
  });
  test('"troca X por Y" acha a palavra sem ligar para acento, só inteira, e a última vez', async () => {
    const d = await draft('A reunião é na terça.', 'Terça é melhor. Terçado não.');
    expect((await d.add('não, troca terca por sexta')).fala).toBe('Troquei terca por sexta.');
    expect(d.text()).toBe('A reunião é na terça. Sexta é melhor. Terçado não.');
  });
  test('"troca X por Y" sem X no texto vai para a IA', async () => {
    const read = jest.fn(async () => [{ op: 'trocar', linha: 1, texto: 'Às dez.' }]);
    const d = createDraft({ read, texto: 'Às nove.' });
    expect((await d.add('troca o horário por dez')).fala).toBe('Corrigi.');
    expect(d.text()).toBe('Às dez.');
  });
  test('correção que a IA não entendeu não vira texto nem estraga o que havia', async () => {
    const d = createDraft({ read: (s, l) => readDraft(s, l, down), texto: 'Oi.' });
    expect((await d.add('tira aquela parte do cliente')).fala).toMatch(/Não entendi a correção/);
    expect(d.text()).toBe('Oi.');
    await d.add('a gente precisa trocar o servidor');
    expect(d.text()).toBe('Oi. A gente precisa trocar o servidor');
  });
  test('reescreve quando pedido, e dá para desfazer', async () => {
    const rewrite = jest.fn(async () => 'Prezada Ana,\n\nA reunião mudou.');
    const d = createDraft({ read: writes, rewrite, texto: 'oi ana a reunião mudou' });
    expect((await d.add('deixa isso mais formal')).fala).toMatch(/Reescrevi/);
    expect(rewrite).toHaveBeenCalledWith('deixa isso mais formal', 'oi ana a reunião mudou');
    expect(d.text()).toBe('Prezada Ana,\n\nA reunião mudou.');
    d.undo();
    expect(d.text()).toBe('oi ana a reunião mudou');
  });
  test('o pedido de reescrever também pode vir da IA; sem resposta, fica como estava', async () => {
    const d = createDraft({ read: async () => [{ op: 'reescrever', texto: 'com menos enrolação' }], rewrite: async () => null, texto: 'Oi.' });
    expect((await d.add('ficou com muita enrolação, dá um jeito')).fala).toMatch(/continua como estava/);
    expect(d.text()).toBe('Oi.');
  });
  test('passou do limite: a última parte fica de fora, e avisa', async () => {
    const d = createDraft({ read: writes, texto: 'a'.repeat(5990) });
    expect((await d.add('mais um pouco de texto')).fala).toMatch(/limite/);
    expect(d.text()).toHaveLength(5990);
  });
});

describe('o que a IA pode fazer com ele', () => {
  test('não inventa frase, não mexe em trecho que não existe', async () => {
    expect(await readDraft('abrir a loja cedo', [], ai([{ op: 'escrever', texto: 'Comprar pão e leite para todos' }]))).toEqual([{ op: 'escrever', texto: 'Abrir a loja cedo' }]);
    expect(await readDraft('tira isso daí', ['um'], ai([{ op: 'apagar', linha: 9 }]))).toEqual([]);
  });
  test('se some com metade da fala, vale o que foi dito', async () => {
    const said = 'a reunião de quinta vai ser no prédio novo e todo mundo precisa levar o crachá e o notebook';
    expect(await readDraft(said, [], ai([{ op: 'escrever', texto: 'A reunião de quinta.' }]))).toEqual([{ op: 'escrever', texto: expect.stringMatching(/crachá e o notebook$/) }]);
    expect((await readDraft(said, [], ai([])))[0].texto).toMatch(/^A reunião/);
  });
  test('reescrita com número novo, vazia ou longa demais é recusada', async () => {
    const say = (texto) => ({ ask: async () => JSON.stringify({ texto }) });
    expect(await rewriteText('mais formal', 'são 10 caixas', say('São 10 caixas.'))).toBe('São 10 caixas.');
    expect(await rewriteText('mais formal', 'às onze e meia, com vinte e duas pessoas, até as três da tarde', say('Às 11h30, com 22 pessoas, até as 15h.'))).not.toBeNull();
    expect(await rewriteText('mais formal', 'às onze', say('Às 13h.'))).toBeNull();
    for (const bad of ['São 12 caixas.', '', 'x'.repeat(900)]) expect(await rewriteText('mais formal', 'são 10 caixas', say(bad))).toBeNull();
    expect(await rewriteText('mais formal', 'oi', down)).toBeNull();
  });
  test('o que parece senha não vai: nem a fala, nem o trecho, nem a reescrita', async () => {
    const ask = jest.fn(async () => JSON.stringify({ acoes: [{ op: 'escrever', texto: 'até amanhã' }] }));
    expect(await readDraft('a senha é girassol', [], { ask })).toEqual([{ op: 'escrever', texto: 'A senha é girassol' }]);
    expect(ask).not.toHaveBeenCalled();
    const rewrite = jest.fn();
    const d = createDraft({ read: (s, l) => readDraft(s, l, { ask }), rewrite, texto: 'A senha é girassol' });
    await d.add('até amanhã');
    expect(ask.mock.calls[0][0]).toContain('(trecho reservado)');
    expect(ask.mock.calls[0][0]).not.toContain('girassol');
    expect((await d.add('deixa isso mais formal')).fala).toMatch(/não mando para a IA/);
    expect(rewrite).not.toHaveBeenCalled();
    expect(d.text()).toBe('A senha é girassol até amanhã');
  });
  test.each([['preciso trocar a senha amanhã', false], ['deixei a chave na portaria', false], ['o token: abc', true], ['meu cpf 123', true]])('segredo? %s → %s', (f, v) => expect(looksSecret(f)).toBe(v));
});

describe('do começo ao fim, por voz', () => {
  const setup = (s, extra = {}) => {
    const falas = [];
    const saida = [];
    const opts = { execute: true, hasTerminal: false, projects: [], focus: async () => null, interpret: jest.fn(), speak: async (t) => { falas.push(t); }, onOutput: (t, l) => { saida.push([t, l]); }, local: { ditado: { type: s.type, windows: true, rascunho: (o) => createDraft({ read: writes, ...o }), ...extra } } };
    return { say: (t) => handleText(t, opts), falas, saida, opts };
  };

  test('nada é digitado até pedir; "pode colar" escreve na janela do começo, mesmo com outra na frente', async () => {
    const s = screen();
    const { say, falas, saida, opts } = setup(s);
    await say('modo rascunho');
    expect(falas.at(-1)).toMatch(/pode colar, e eu escrevo em Programa A/);
    expect(takingNotes()).toBe(true);
    expect(await say('desliga o computador e apaga tudo')).toMatchObject({ silent: true }); // é texto
    await say('Oi, Ana.');
    await say('mostra o rascunho');
    expect(saida).toEqual([['Rascunho', ['desliga o computador e apaga tudo Oi, Ana.']]]);
    await say('como ficou?');
    expect(falas.at(-1)).toBe('desliga o computador e apaga tudo Oi, Ana.');
    s.front = 'B';
    await say('pronto, pode colar');
    expect(s.typed).toEqual({ A: 'desliga o computador e apaga tudo Oi, Ana.' });
    expect(falas.at(-1)).toMatch(/escrevi em Programa A\. Confira/);
    expect(dictating()).toBe(false);
    expect(opts.interpret).not.toHaveBeenCalled();
  });
  test('"cola aqui" escreve na janela da frente; "terminei" também entrega', async () => {
    const s = screen();
    const { say } = setup(s);
    await say('modo rascunho: primeiro');
    s.front = 'B';
    await say('cola aqui');
    await say('modo rascunho: segundo');
    await say('terminei');
    expect(s.typed.B).toBe('primeirosegundo');
  });
  test('começou sem janela: não perde, e diz como colar depois', async () => {
    const s = screen('');
    const { say, falas } = setup(s);
    await say('modo rascunho: oi');
    await say('pode colar');
    expect(falas.at(-1)).toMatch(/guardado.*cola aqui/);
    s.front = 'B';
    await say('cola aqui');
    expect(s.typed.B).toBe('oi');
  });
  test('encerrou por silêncio: continua ou cola depois; começar outro não apaga sem avisar', async () => {
    const s = screen();
    const { say, falas } = setup(s);
    await say('modo rascunho: um');
    expect(unwritten()).toMatch(/meia hora/);
    stopDictation();
    await say('modo rascunho');
    expect(falas.at(-1)).toMatch(/ainda não foi usado/);
    expect(dictating()).toBe(false);
    await say('continua o rascunho');
    await say('dois');
    await say('descarta tudo');
    expect(dictating()).toBe(false);
    await say('cola o rascunho'); // foi engano
    expect(s.typed.A).toBe('um dois');
  });
  test('a janela mudou no meio: o resto fica guardado', async () => {
    const s = screen();
    const { say, falas } = setup(s);
    await say('modo rascunho: primeiro segundo');
    s.cut = 9;
    await say('pode colar');
    expect(falas.at(-1)).toMatch(/Parei no meio/);
    s.cut = Infinity;
    await say('cola o rascunho');
    expect(s.typed.A).toBe('primeiro segundo');
  });
  test('sem painel aberto, "mostra" lê em voz alta', async () => {
    const s = screen();
    const { say, falas } = setup(s, { mostrar: async () => null });
    await say('modo rascunho: oi');
    await say('mostra o rascunho');
    expect(falas.at(-1)).toBe('oi');
  });
  test('digitado no painel, explica que é por voz', async () => {
    expect((await runDictation(draftRequest('modo rascunho'), { fromKeyboard: true, windows: true })).fala).toMatch(/usar falando/);
  });
});
