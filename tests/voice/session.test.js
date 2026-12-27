import { describe, test, expect, jest, beforeAll, afterEach } from '@jest/globals';
import { EventEmitter } from 'node:events';

let VoiceSession;
let parseYesNo;
beforeAll(async () => {
  ({ VoiceSession, parseYesNo } = await import('../../src/voice/session.js'));
});

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
async function until(check, ms = 3000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error('condição não aconteceu a tempo');
    await tick();
  }
}

const aborted = () => Object.assign(new Error('cancelado'), { code: 'aborted' });

/** Sessão completa com microfone, reconhecedor, Whisper e TTS falsos. */
function setup({ phrases = [], handle, speak, capture, transcribe, config = {}, deps = {} } = {}) {
  const mic = Object.assign(new EventEmitter(), { start: jest.fn(), stop: jest.fn() });
  const recognizer = Object.assign(new EventEmitter(), {
    start: jest.fn(), stop: jest.fn(), write: jest.fn(), setMode: jest.fn(),
  });
  const spoken = [];
  const statuses = [];
  const queue = [...phrases];
  const pause = { paused: false, until: null };
  let control = null;

  const session = new VoiceSession({
    mic,
    recognizer,
    capture: capture ?? (async () => (queue.length
      ? { hadVoice: true, path: 'inexistente.wav' }
      : { hadVoice: false, path: null })),
    transcribe: transcribe ?? (async () => queue.shift()),
    handle: handle ?? (async (_text, { speak: say }) => { await say('feito'); return { action: 'done' }; }),
    speak: speak ?? ((text) => { spoken.push(text); return { promise: Promise.resolve(true), cancel() {} }; }),
    greeting: () => 'oi',
    readConfig: () => ({ wakeFarewell: 'tchau', ...config }),
    state: {
      read: () => ({ ...pause }),
      pause: jest.fn((o) => { pause.paused = true; pause.until = o.until; return { ok: true }; }),
      resume: jest.fn(() => { pause.paused = false; return { ok: true }; }),
      setActivity: (s) => statuses.push(s),
      touch() {},
      takeControl: () => { const c = control; control = null; return c; },
    },
    pollMs: 5,
    tailMs: 0,
    ...deps,
  });
  return { session, mic, recognizer, spoken, statuses, pause, send: (c) => { control = c; } };
}

let running;
function start(ctx) {
  running = { ctx, done: ctx.session.run() };
  return running.done;
}
async function wake(ctx) {
  await until(() => ctx.statuses.at(-1) === 'aguardando');
  await tick(10);
  ctx.recognizer.emit('wake');
}
afterEach(async () => {
  if (running) {
    running.ctx.session.stop('test');
    await running.done;
    running = null;
  }
});

describe('VoiceSession', () => {
  test('conjunto clicado no painel: faz sem o chamado, fala a pergunta e ouve a resposta', async () => {
    const got = [];
    const ctx = setup({ phrases: ['valorant'], handle: async (t, { speak }) => { got.push(t); await speak(got.length === 1 ? 'Qual jogo você quer abrir?' : 'Abrindo.'); return { action: 'done' }; } });
    start(ctx);
    await until(() => ctx.statuses.at(-1) === 'aguardando');
    ctx.send({ ask: 'hora de jogar' });
    await until(() => got.length === 2);
    expect(got).toEqual(['hora de jogar', 'valorant']);
    expect(ctx.spoken[0]).toBe('Qual jogo você quer abrir?');
  });

  test('atende, executa, responde e volta a aguardar', async () => {
    const ctx = setup({ phrases: ['status'] });
    start(ctx);
    await wake(ctx);
    await until(() => ctx.spoken.includes('tchau'));
    expect(ctx.spoken).toEqual(['oi', 'feito', 'tchau']);
    for (const s of ['aguardando', 'falando', 'escutando', 'transcrevendo', 'processando']) {
      expect(ctx.statuses).toContain(s);
    }
    await until(() => ctx.statuses.at(-1) === 'aguardando');
  });

  test('chamar durante a despedida abre outra conversa', async () => {
    let ctx;
    let byes = 0;
    const spoken = [];
    ctx = setup({ phrases: ['status'], speak: (text) => {
      spoken.push(text);
      if (text === 'tchau' && !byes++) setTimeout(() => ctx.recognizer.emit('wake'), 5);
      return { promise: tick(20).then(() => true), cancel() {} };
    } });
    start(ctx);
    await wake(ctx);
    await until(() => byes === 2);
    expect(spoken).toEqual(['oi', 'feito', 'tchau', 'oi', 'tchau']);
  });

  test('"não entendi" só uma vez seguida, e a sessão termina', async () => {
    const ctx = setup({ phrases: ['x y', 'x y', 'x y', 'x y'], handle: async () => ({ action: 'unknown' }) });
    start(ctx);
    await wake(ctx);
    await until(() => ctx.spoken.includes('tchau'));
    expect(ctx.spoken.filter((s) => s.startsWith('Não entendi'))).toHaveLength(1);
  });

  test('"sim" sem pergunta aqui responde à do painel; sem nenhuma, avisa', async () => {
    const handle = jest.fn(async () => ({ action: 'done' }));
    const ctx = setup({ phrases: ['Sim, pode fazer.', 'Sim, pode fazer.'], handle });
    const answers = [{ aceita: true }, null];
    ctx.session.deps.answerPanel = jest.fn(async () => answers.shift());
    start(ctx);
    await wake(ctx);
    await until(() => ctx.spoken.includes('tchau'));
    expect(ctx.spoken[1]).toMatch(/resultado aparece no painel/);
    expect(ctx.spoken[2]).toMatch(/nenhuma pergunta em aberto/);
    expect(handle).not.toHaveBeenCalled();
  });

  test('não emenda "Mais alguma coisa?" em uma pergunta', async () => {
    const ctx = setup({ phrases: ['manda mensagem'], config: { followUpEnabled: true }, handle: async (_t, { speak }) => { await speak('Para quem, no WhatsApp? Diga o nome.'); return { action: 'done' }; } });
    start(ctx);
    await wake(ctx);
    await until(() => ctx.spoken.includes('tchau'));
    expect(ctx.spoken).not.toContain('Mais alguma coisa?');
  });

  test('ruído sem fala reconhecível não prende a sessão', async () => {
    const ctx = setup({ capture: async () => ({ hadVoice: true, path: 'x.wav' }), transcribe: async () => '' });
    start(ctx);
    await wake(ctx);
    await until(() => ctx.spoken.includes('tchau'));
  });

  test('cancelar durante o comando aborta e avisa', async () => {
    const ctx = setup({
      phrases: ['relatorio'],
      handle: (_t, { signal }) => new Promise((resolve) =>
        signal.addEventListener('abort', () => resolve({ action: 'cancelled' }))),
    });
    start(ctx);
    await wake(ctx);
    await until(() => ctx.statuses.at(-1) === 'processando');
    ctx.recognizer.emit('cancel');
    await until(() => ctx.spoken.includes('Cancelado.'));
  });

  test('cancelar durante a fala interrompe o áudio', async () => {
    let cancelled = false;
    const ctx = setup({
      phrases: ['status'],
      speak: (text) => {
        if (text !== 'feito') return { promise: Promise.resolve(true), cancel() {} };
        let end;
        return { promise: new Promise((r) => { end = r; }), cancel() { cancelled = true; end(false); } };
      },
    });
    start(ctx);
    await wake(ctx);
    await until(() => ctx.statuses.includes('processando') && ctx.statuses.at(-1) === 'falando');
    ctx.send('cancel'); // jarvis voz --cancelar
    await until(() => cancelled);
    await until(() => ctx.statuses.at(-1) === 'aguardando');
  });

  test('pausa por voz com prazo e retoma com "Jarvis, volta"', async () => {
    const ctx = setup({ phrases: ['pausa por 30 minutos'], handle: async () => ({ action: 'pause' }) });
    start(ctx);
    await wake(ctx);
    await until(() => ctx.statuses.at(-1) === 'pausado');
    expect(ctx.pause.until).toBeGreaterThan(Date.now() + 29 * 60000);
    expect(ctx.recognizer.setMode).toHaveBeenLastCalledWith('resume');
    ctx.recognizer.emit('resume');
    await until(() => ctx.spoken.includes('Voltei, pode falar.'));
    await until(() => ctx.statuses.at(-1) === 'escutando' || ctx.spoken.includes('tchau'));
    await until(() => ctx.statuses.at(-1) === 'aguardando');
  });

  test('pausa pelo terminal enquanto aguarda', async () => {
    const ctx = setup();
    start(ctx);
    await until(() => ctx.statuses.at(-1) === 'aguardando');
    ctx.pause.paused = true;
    await until(() => ctx.statuses.at(-1) === 'pausado');
    ctx.pause.paused = false;
    await until(() => ctx.statuses.at(-1) === 'aguardando');
  });

  test('microfone cai no meio da escuta: avisa, mostra erro e se recupera', async () => {
    const ctx = setup({
      capture: (mic) => new Promise((_r, reject) =>
        mic.once('down', () => reject(Object.assign(new Error('caiu'), { code: 'closed' })))),
    });
    start(ctx);
    await wake(ctx);
    await until(() => ctx.statuses.at(-1) === 'escutando');
    ctx.mic.emit('down', new Error('caiu'), { delayMs: 1, attempt: 1 });
    await until(() => ctx.spoken.some((s) => s.startsWith('Perdi o microfone')));
    await until(() => ctx.statuses.at(-1) === 'erro');
    ctx.mic.emit('up');
    await until(() => ctx.statuses.at(-1) === 'aguardando');
  });

  test('Whisper com erro: avisa e continua', async () => {
    let n = 0;
    const ctx = setup({
      phrases: ['a', 'b'],
      transcribe: async () => { if (n++ === 0) throw new Error('whisper'); return 'status'; },
      handle: async () => { ctx.session.stop('test'); return { action: 'done' }; },
    });
    start(ctx);
    await wake(ctx);
    await until(() => !ctx.session.running);
    expect(ctx.spoken).toContain('Não consegui transcrever. Pode repetir?');
  });

  test('exceção no comando não derruba a escuta', async () => {
    const ctx = setup({ phrases: ['a'], handle: async () => { throw new Error('bug'); } });
    start(ctx);
    await wake(ctx);
    await until(() => ctx.spoken.includes('Aconteceu um erro ao executar o comando.'));
    await until(() => ctx.statuses.at(-1) === 'aguardando');
  });

  test('lista longa: pergunta e lê se a pessoa disser sim', async () => {
    const ctx = setup({
      phrases: ['minhas tarefas', 'sim'],
      handle: async () => ({ action: 'done', items: ['A-1: um', 'A-2: dois'] }),
    });
    start(ctx);
    await wake(ctx);
    await until(() => ctx.spoken.includes('A-1: um. A-2: dois.'));
    expect(ctx.spoken).toContain('Quer que eu liste tudo?');
  });

  test('--parar encerra durante a escuta e desliga tudo', async () => {
    const ctx = setup({
      capture: (_m, _r, { signal }) => new Promise((_res, reject) =>
        signal.addEventListener('abort', () => reject(aborted()))),
    });
    const done = start(ctx);
    await wake(ctx);
    await until(() => ctx.statuses.at(-1) === 'escutando');
    ctx.send('stop');
    await expect(done).resolves.toBe('stop');
    expect(ctx.mic.stop).toHaveBeenCalled();
    expect(ctx.recognizer.stop).toHaveBeenCalled();
  });

  test('reconhecedor que não volta encerra com motivo', async () => {
    const ctx = setup();
    const done = start(ctx);
    await until(() => ctx.statuses.at(-1) === 'aguardando');
    ctx.recognizer.emit('giveup', new Error('sem python'));
    await expect(done).resolves.toBe('recognizer');
  });

  test('falas nunca se sobrepõem', async () => {
    let active = 0;
    let max = 0;
    const ctx = setup({
      speak: () => ({
        promise: (async () => { active++; max = Math.max(max, active); await tick(10); active--; return true; })(),
        cancel() {},
      }),
    });
    await Promise.all([ctx.session.say('a'), ctx.session.say('b'), ctx.session.say('c')]);
    expect(max).toBe(1);
  });
});

test.each([
  ['Sim.', true], ['pode listar', true], ['Não.', false], ['agora não', false],
  ['status do projeto', null], ['lista as tarefas concluídas do projeto', null],
])('parseYesNo(%s) → %s', (text, expected) => {
  expect(parseYesNo(text)).toBe(expected);
});

test('consulta no meio de uma pergunta: responde e pergunta de novo; o sim ainda vale', async () => {
  const pending = { argv: ['x'], description: 'agente' };
  const accepted = [];
  const ctx = setup({
    phrases: ['leva o erro', 'antes vê se já consertaram no GitHub', 'sim', 'tchau'],
    handle: async (text, { speak: say, confirmed }) => {
      if (confirmed) { accepted.push(confirmed); await say('Abri.'); return { action: 'done' }; }
      if (text === 'leva o erro') return { action: 'confirm', question: 'Abro o agente?', match: pending };
      if (text === 'tchau') return { action: 'cancel' };
      await say('Está passando.');
      return { action: 'done', aside: true };
    },
  });
  start(ctx);
  await wake(ctx);
  await until(() => accepted.length === 1);
  expect(accepted[0]).toBe(pending);
  expect(ctx.spoken.filter((t) => t === 'Abro o agente?')).toHaveLength(2);
});

describe('ditado na escuta', () => {
  const dictate = (extra = {}) => {
    const waits = [];
    let left = 90000;
    let turn = 0;
    const ctx = setup({
      config: { sessionTimeoutMs: 30000 },
      capture: async (_m, _r, o) => { waits.push(o); turn++; if (turn <= 5) return { hadVoice: true, path: 'inexistente.wav', rest: turn === 1 ? [Buffer.from('ab')] : [] }; left = 0; return { hadVoice: false, path: null }; },
      transcribe: async () => (turn === 5 ? 'texto' : ''),
      handle: async () => ({ action: 'done', silent: true }),
      deps: { dictating: () => left > 0, dictationLeft: () => left, ...extra },
    });
    return { ctx, waits };
  };

  test('espera o prazo do ditado, e não os 20 s da pergunta; ruído não encerra e o áudio que sobrou não se perde', async () => {
    const { ctx, waits } = dictate();
    start(ctx);
    await wake(ctx);
    await until(() => ctx.spoken.includes('tchau'));
    expect(waits).toHaveLength(6); // quatro transcrições vazias seguidas não encerraram
    expect(waits.every((o) => o.startTimeoutMs === 90000)).toBe(true);
    expect(waits[1].preRoll).toEqual(Buffer.from('ab'));
  });

  test('acabou com texto por escrever: diz onde ele ficou em vez de só se despedir', async () => {
    const { ctx } = dictate({ unwritten: () => 'Guardei o rascunho.' });
    start(ctx);
    await wake(ctx);
    await until(() => ctx.spoken.includes('Guardei o rascunho.'));
    expect(ctx.spoken).not.toContain('tchau');
  });
});
