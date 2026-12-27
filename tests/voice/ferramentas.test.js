import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { checkCall, checkCalls, describeTools, geminiCalls, toolMatch, toolSchemas, TOOL_NAMES } from '../../src/voice/tools.js';
import { buildAssistantPrompt, forgetTurns, interpretWithAI, parseAssistantReply } from '../../src/voice/assistant.js';
import { resetProviders } from '../../src/voice/assistant-providers.js';
import { contextHints } from '../../src/voice/context-hints.js';
import { dropAll, put } from '../../src/voice/context.js';
import { handleText } from '../../src/voice/handlers.js';

const NOW = new Date('2026-12-27T15:00:00').getTime();
const at = (s) => new Date(s).getTime();
const LOJA = { name: 'loja', path: '/p/loja' };
const reply = (...ferramentas) => JSON.stringify({ tipo: 'ferramentas', ferramentas });
const match = (tool, args = {}, said = 'na tv no celular', extra = {}) => toolMatch(checkCall({ tool, args }, NOW), { said, now: NOW, projects: [LOJA], findProject: (n, l) => l.find((p) => p.name === n) ?? null, ...extra });
const order = (...a) => { const m = match(...a); return m.local ? [m.local.tipo, m.local.pedido] : [m.intent, m.request]; };

let log;
const url = process.env.JARVIS_AI_BASE_URL;
beforeEach(() => { log = jest.spyOn(console, 'log').mockImplementation(() => {}); process.env.JARVIS_AI_BASE_URL = 'http://127.0.0.1:1/v1'; dropAll(); forgetTurns(); resetProviders(); });
afterEach(() => { log.mockRestore(); if (url === undefined) delete process.env.JARVIS_AI_BASE_URL; else process.env.JARVIS_AI_BASE_URL = url; });

describe('o catálogo', () => {
  test('cada ferramenta tem um esquema fechado', () => {
    for (const { name, description, parameters } of toolSchemas()) {
      expect(description.length).toBeGreaterThan(10);
      expect(parameters).toMatchObject({ type: 'object', additionalProperties: false });
      for (const r of parameters.required) expect([name, Object.keys(parameters.properties)]).toEqual([name, expect.arrayContaining([r])]);
      for (const p of Object.values(parameters.properties)) expect(['string', 'integer', 'boolean']).toContain(p.type);
    }
  });
  test('cobre as ações principais', () => {
    expect(TOOL_NAMES).toEqual(expect.arrayContaining(['enviar_mensagem', 'abrir_programa', 'pesquisar', 'tv', 'assistir_na_tv', 'agenda', 'notion', 'projeto', 'criar_projeto', 'lembrete', 'celular']));
  });
  test('o pedido à IA leva todas, e o Gemini só pode escolher uma delas', () => {
    const prompt = buildAssistantPrompt('oi');
    for (const name of TOOL_NAMES) expect(prompt).toContain(`- ${name} {`);
    expect(prompt).toContain(describeTools());
    expect(prompt).not.toMatch(/passos/);
    expect(geminiCalls().items.properties.tool.enum).toEqual(TOOL_NAMES);
  });
  test('os exemplos dados à IA passam na conferência', () => {
    const lines = buildAssistantPrompt('oi').split('\n').filter((l) => /^Frase: .+ → /.test(l));
    expect(lines.length).toBeGreaterThan(5);
    for (const l of lines) expect([l, parseAssistantReply(l.split(' → ')[1])]).toEqual([l, { tools: expect.any(Array) }]);
  });
  test('os dias da semana vão com a data certa, até na virada do ano', () => {
    const prompt = buildAssistantPrompt('oi', { now: new Date(NOW) });
    expect(prompt).toContain('Agora: domingo, 2026-12-27, 15:00');
    expect(prompt).toContain('sexta-feira 2027-01-01');
  });
});

describe('a conferência dos argumentos', () => {
  test.each([
    ['ferramenta inventada', { tool: 'apagar_disco', args: {} }, /não existe a ferramenta/],
    ['nome herdado', { tool: 'constructor', args: {} }, /não existe a ferramenta/],
    ['argumento inventado', { tool: 'abrir_programa', args: { nome: 'x', caminho: 'C:/' } }, /"caminho" não existe/],
    ['falta o obrigatório', { tool: 'abrir_programa', args: {} }, /falta "nome"/],
    ['vazio não conta', { tool: 'abrir_programa', args: { nome: '' } }, /falta "nome"/],
    ['fora da lista', { tool: 'abrir_site', args: { site: 'exemplo.com' } }, /"site" só aceita/],
    ['número fora do limite', { tool: 'volume', args: { acao: 'definir', valor: 500 } }, /0 a 100/],
    ['número que não é', { tool: 'volume', args: { acao: 'definir', valor: 'alto' } }, /0 a 100/],
    ['texto que é objeto', { tool: 'abrir_programa', args: { nome: { a: 1 } } }, /precisa ser texto/],
    ['longo demais', { tool: 'abrir_programa', args: { nome: 'x'.repeat(61) } }, /60 letras/],
    ['data que não existe', { tool: 'agenda', args: { acao: 'ver', data: '2027-02-31' } }, /AAAA-MM-DD/],
    ['marcar no passado', { tool: 'agenda', args: { acao: 'criar', titulo: 'x', data: '2026-01-02' } }, /já passou/],
    ['args que não é objeto', { tool: 'volume', args: ['definir'] }, /objeto/],
    ['args com JSON quebrado', { tool: 'volume', args: '{"acao":' }, /objeto/],
    ['nada', null, /não existe a ferramenta/],
  ])('%s', (_n, call, why) => expect(() => checkCall(call, NOW)).toThrow(why));

  test('aceita o que os modelos costumam variar: número em texto, args em texto, campo nulo, maiúscula', () => {
    expect(checkCall({ tool: 'volume', args: { acao: 'Definir', valor: '30' } })).toEqual({ tool: 'volume', args: { acao: 'definir', valor: 30 } });
    expect(checkCall({ tool: 'abrir_programa', args: '{"nome":"Brave"}' }).args).toEqual({ nome: 'Brave' });
    expect(checkCall({ tool: 'volume', args: { acao: 'mudo', valor: null } }).args).toEqual({ acao: 'mudo' });
    expect(checkCall({ tool: 'configuracoes', args: { tela: 'notificacoes' } }).args).toEqual({ tela: 'notificações' });
  });
  test('uma errada recusa todas; mais de quatro também', () => {
    const ok = { tool: 'musica', args: { acao: 'proxima' } };
    expect(checkCalls([ok, { tool: 'x' }])).toHaveProperty('problem');
    expect(checkCalls(Array(5).fill(ok))).toHaveProperty('problem');
    expect(checkCalls([])).toHaveProperty('problem');
    expect(parseAssistantReply(reply(ok, { tool: 'x' }))).toBeNull();
  });
  test('só a ferramenta, sem o resto em volta, também vale', () => {
    expect(parseAssistantReply('{"tool":"musica","args":{"acao":"proxima"}}')).toEqual({ tools: [{ tool: 'musica', args: { acao: 'proxima' } }] });
  });
});

describe('cada ferramenta vira o pedido do executor', () => {
  const DIA = at('2027-01-01T00:00');
  test.each([
    ['abrir_programa', { nome: 'Brave' }, ['pc', { acao: 'abrir', alvo: 'brave' }]],
    ['fechar_programa', { nome: 'Brave' }, ['pc', { acao: 'fechar', alvo: 'brave' }]],
    ['pesquisar', { termo: 'React hooks', site: 'youtube' }, ['web', { acao: 'pesquisar', site: 'youtube', termo: 'React hooks' }]],
    ['pesquisar', { termo: 'React hooks', navegador: 'brave' }, ['web', { acao: 'pesquisar', site: 'google', termo: 'React hooks', navegador: 'brave' }]],
    ['abrir_site', { site: 'github' }, ['web', { acao: 'abrir', site: 'github' }]],
    ['abrir_canal', { termo: 'exemplo', site: 'kick' }, ['web', { acao: 'canal', site: 'kick', termo: 'exemplo' }]],
    ['volume', { acao: 'definir', valor: 30 }, ['pc', { acao: 'volume', valor: 30 }]],
    ['volume', { acao: 'consultar' }, ['pc', { acao: 'volume-atual' }]],
    ['volume', { acao: 'tirar_mudo' }, ['pc', { acao: 'mudo', valor: false }]],
    ['janela', { acao: 'direita', nome: 'Discord' }, ['janelas', { acao: 'organizar', janelas: [{ alvo: 'discord', lugar: 'direita' }] }]],
    ['tela', { acao: 'escrever', texto: 'oi', alvo: 'Busca' }, ['tela', { acao: 'preencher', texto: 'oi', alvo: 'Busca' }]],
    ['arquivo', { acao: 'achar', nome: 'Notas da Reunião' }, ['arquivo', { acao: 'achar', palavras: ['notas', 'da', 'reuniao'] }]],
    ['computador', { acao: 'modo_escuro' }, ['sistema', { acao: 'tema', valor: 'escuro' }]],
    ['informacao', { assunto: 'disco' }, ['sistema', { acao: 'info', assunto: 'disco' }]],
    ['configuracoes', { tela: 'bluetooth' }, ['sistema', { acao: 'configuracoes', valor: 'bluetooth', assunto: 'bluetooth' }]],
    ['tv', { acao: 'volume', valor: 10 }, ['tv', { acao: 'volume', valor: 10 }]],
    ['tv', { acao: 'baixo', vezes: 3 }, ['tv', { acao: 'tecla', tecla: 'baixo', vezes: 3 }]],
    ['tv', { acao: 'abrir', app: 'netflix' }, ['tv', { acao: 'abrir', app: 'netflix' }]],
    ['assistir_na_tv', { tipo: 'titulo', nome: 'Naruto', temporada: 2, episodio: 5, minuto: 10 }, ['tv', { acao: 'assistir', pedido: { acao: 'titulo', nome: 'naruto', temporada: 2, episodio: 5, segundos: 600 } }]],
    ['assistir_na_tv', { tipo: 'proximo_episodio' }, ['tv', { acao: 'assistir', pedido: { acao: 'episodio', passo: 1 } }]],
    ['agenda', { acao: 'criar', titulo: 'dentista', data: '2027-01-01', hora: '15:00' }, ['agenda', { acao: 'agendar', titulo: 'Dentista', inicio: at('2027-01-01T15:00'), diaTodo: false }]],
    ['agenda', { acao: 'criar', titulo: 'dentista' }, ['agenda', { acao: 'agendar-falta', titulo: 'dentista' }]],
    ['agenda', { acao: 'ver', data: '2026-12-28' }, ['agenda', { acao: 'ler', de: at('2026-12-28T00:00'), ate: at('2026-12-29T00:00'), quando: 'Amanhã' }]],
    ['agenda', { acao: 'apagar', titulo: 'Dentista', data: '2027-01-01' }, ['agenda', { acao: 'apagar', palavras: ['dentista'], de: DIA, ate: at('2027-01-02T00:00') }]],
    ['agenda', { acao: 'remarcar', titulo: 'dentista', nova_hora: '09:30' }, ['agenda', { acao: 'remarcar', palavras: ['dentista'], novo: { hora: 9, minuto: 30 } }]],
    ['notion', { acao: 'criar', texto: 'pagar a luz', prazo: '2026-12-30' }, ['notion', { acao: 'criar', texto: 'pagar a luz', prazo: '2026-12-30' }]],
    ['notion', { acao: 'listar_concluidas' }, ['notion', { acao: 'listar', feitas: true }]],
    ['lembrete', { acao: 'criar', texto: 'o bolo', minutos: 20 }, ['lembrete', { acao: 'criar', em: NOW + 20 * 60000, texto: 'o bolo' }]],
    ['lembrete', { acao: 'criar', hora: '09:00' }, ['lembrete', { acao: 'criar', em: at('2026-12-28T09:00') }]],
    ['lembrete', { acao: 'criar', texto: 'o bolo' }, ['lembrete', { acao: 'quando' }]],
    ['celular', { acao: 'abrir', app: 'Spotify' }, ['celular', { acao: 'abrir', alvo: 'spotify' }]],
    ['celular', { acao: 'lanterna_ligar' }, ['celular', { acao: 'lanterna', alvo: 'ligar' }]],
    ['criar_projeto', { objetivo: 'Criar um site de receitas', nome: 'Minhas Receitas' }, ['projeto-novo', { acao: 'criar', nome: 'minhas-receitas', objetivo: 'Criar um site de receitas' }]],
    ['base_de_contexto', { acao: 'anotar', texto: 'uso Node' }, ['base', { acao: 'anotar', texto: 'uso Node' }]],
  ])('%s %j', (tool, args, want) => expect(order(tool, args)).toEqual(want));

  test('projeto pelo nome, ou o do contexto; nome que não existe é recusado', () => {
    expect(match('projeto', { acao: 'status', nome: 'loja' })).toMatchObject({ intent: 'status', argv: ['status'], emProjeto: LOJA });
    put('projeto', { project: LOJA });
    expect(match('projeto', { acao: 'readme' }).emProjeto).toEqual(LOJA);
    expect(() => match('projeto', { acao: 'status', nome: 'outro' })).toThrow(/não existe projeto/);
  });
});

describe('só o que a pessoa disse', () => {
  test('mensagem: nome e recado precisam ter sido falados', () => {
    const said = 'fala pro Carlos que o servidor caiu';
    expect(order('enviar_mensagem', { pessoa: 'Carlos', texto: 'o servidor caiu' }, said)).toEqual(['conversa', expect.objectContaining({ acao: 'enviar', nome: 'Carlos', texto: 'o servidor caiu', app: 'whatsapp', duvida: true })]);
    expect(() => match('enviar_mensagem', { pessoa: 'Bruno', texto: 'o servidor caiu' }, said)).toThrow(/não foi dito/);
    expect(() => match('enviar_mensagem', { pessoa: 'Carlos', texto: 'me empresta mil reais hoje' }, said)).toThrow(/não foram ditas/);
  });
  test('"manda pra ela": quem é ela vem da memória daqui, não da IA', () => {
    put('pessoa', { app: 'discord', nome: 'Ana Exemplo' });
    for (const args of [{ texto: 'tô chegando' }, { pessoa: 'ela', texto: 'tô chegando' }]) expect(order('enviar_mensagem', args, 'manda pra ela que tô chegando')[1]).toMatchObject({ nome: 'Ana Exemplo', app: 'discord' });
  });
  test('TV e celular só se a pessoa falou deles, ou eram o assunto', () => {
    expect(() => match('tv', { acao: 'mais' }, 'quero mais som')).toThrow(/TV/);
    put('tv', {});
    expect(order('tv', { acao: 'mais' }, 'quero mais som')[0]).toBe('tv');
    expect(() => match('tv', { acao: 'desligar' }, 'desliga tudo aí')).toThrow(/TV/);
    expect(order('celular', { acao: 'abrir', app: 'WhatsApp' }, 'deixa o zap aberto aí')).toEqual(['pc', { acao: 'abrir', alvo: 'whatsapp' }]);
    expect(() => match('celular', { acao: 'tocar' }, 'toca aí')).toThrow(/celular/);
    expect(order('celular', { acao: 'tocar' }, 'toca aí', { fromPhone: true })[0]).toBe('celular');
  });
});

describe('da frase à ação', () => {
  const FRASE = 'uma frase que ninguém conhece direito';
  const run = async (ferramentas, { said = FRASE, ...extra } = {}) => {
    const falas = [];
    const r = await handleText(said, { execute: true, hasTerminal: false, projects: [LOJA], focus: async () => null, speak: async (t) => { falas.push(t); }, interpret: async () => parseAssistantReply(reply(...ferramentas)), ...extra });
    return { r, falas };
  };
  const pc = (extra = {}) => ({ windows: true, volume: jest.fn(async () => ({ antes: 1, agora: 30, mudo: false })), listApps: async () => [{ nome: 'Brave' }], launchApp: jest.fn(async () => 'aberto'), closeApp: jest.fn(async () => 1), power: jest.fn(async () => true), browserTabs: async () => 0, ...extra });

  test('vai direto ao executor, na ordem, sem virar frase', async () => {
    const d = pc();
    const { r, falas } = await run([{ tool: 'volume', args: { acao: 'definir', valor: 30 } }, { tool: 'abrir_programa', args: { nome: 'Brave' } }], { pc: d });
    expect(d.volume).toHaveBeenCalledWith(expect.objectContaining({ valor: 30 }));
    expect(d.launchApp).toHaveBeenCalledTimes(1);
    expect(r.action).toBe('done');
    expect(falas).toHaveLength(2);
  });
  test('o termo chega inteiro, mesmo com palavras que as regras entenderiam de outro jeito', async () => {
    const open = jest.fn(async () => true);
    const termo = 'como fechar o Chrome e desligar o computador no celular';
    await run([{ tool: 'pesquisar', args: { termo, site: 'youtube' } }], { web: { open, find: () => 'x' } });
    expect(open).toHaveBeenCalledTimes(1);
    expect(decodeURIComponent(open.mock.calls[0][0])).toContain(termo);
  });
  test('fechar programa pergunta; com o "sim", faz e segue com o resto', async () => {
    const d = pc();
    const { r } = await run([{ tool: 'fechar_programa', args: { nome: 'Brave' } }, { tool: 'volume', args: { acao: 'definir', valor: 30 } }], { pc: d });
    expect(r.action).toBe('confirm');
    expect(d.closeApp).not.toHaveBeenCalled();
    expect(d.volume).not.toHaveBeenCalled();
    await handleText('sim', { execute: true, hasTerminal: false, projects: [], focus: async () => null, speak: async () => {}, pc: d, confirmed: r.match });
    expect(d.closeApp).toHaveBeenCalledTimes(1);
    expect(d.volume).toHaveBeenCalledTimes(1);
  });
  test('mensagem montada pela IA sempre pergunta antes', async () => {
    const drive = jest.fn(async () => ({ estado: 'ok', nomes: ['Carlos'] }));
    const { r } = await run([{ tool: 'enviar_mensagem', args: { pessoa: 'Carlos', texto: 'o servidor caiu' } }], { said: 'o Carlos precisa saber que o servidor caiu', local: { conversa: { drive, windows: true } } });
    expect(r.action).toBe('confirm');
    expect(r.question).toContain('Carlos');
    expect(drive.mock.calls.map(([, o]) => o.op)).toEqual(['buscar']);
  });
  test('desligar o computador só se a pessoa falou nele, e ainda pergunta', async () => {
    const d = pc();
    const off = [{ tool: 'computador', args: { acao: 'desligar' } }];
    expect((await run(off, { pc: d })).r.intent).toBe('ai-answer');
    expect((await run(off, { pc: d, said: 'acaba com o meu computador por hoje' })).r.action).toBe('confirm');
    expect(d.power).not.toHaveBeenCalled();
  });
  test('lembrete só se a pessoa pediu para lembrar ou avisar', async () => {
    const call = [{ tool: 'lembrete', args: { acao: 'criar', texto: 'o bolo', minutos: 20 } }];
    expect((await run(call)).r.intent).toBe('ai-answer');
    expect((await run(call, { said: 'me dá um toque daqui vinte minutinhos pro bolo' })).r).toMatchObject({ action: 'done', tipo: 'lembrete' });
  });
  test('uma ferramenta recusada impede todas', async () => {
    const d = pc();
    const { r } = await run([{ tool: 'volume', args: { acao: 'definir', valor: 30 } }, { tool: 'tv', args: { acao: 'mais' } }], { pc: d });
    expect(d.volume).not.toHaveBeenCalled();
    expect(r.intent).toBe('ai-answer');
  });
  test('verificação de projeto roda no projeto certo, e pergunta antes', async () => {
    const { r } = await run([{ tool: 'projeto', args: { acao: 'verificacao', nome: 'loja' } }]);
    expect(r).toMatchObject({ action: 'confirm', match: { intent: 'check', project: LOJA } });
    expect(r.match.argv).toEqual(['check', '--no-sync', '--sem-ia']);
  });
});

describe('servidor que não obedece ao esquema', () => {
  const ask = (...answers) => { const generate = jest.fn(async () => answers.shift()); return { generate, providers: [{ id: 'local', label: 'local', generate }] }; };
  const good = reply({ tool: 'abrir_programa', args: { nome: 'Brave' } });

  test('o erro volta para o modelo, e a resposta consertada vale', async () => {
    const { generate, providers } = ask(reply({ tool: 'abrir_programa', args: { programa: 'Brave' } }), good);
    expect(await interpretWithAI('me traz o navegador laranja', { providers })).toMatchObject({ tools: [{ tool: 'abrir_programa', args: { nome: 'Brave' } }] });
    expect(generate.mock.calls[1][0]).toMatch(/recusada: abrir_programa: "programa" não existe/);
  });
  test('texto solto também tem uma segunda chance; depois disso é recusado', async () => {
    const twice = ask('claro!', 'claro!', good);
    expect(await interpretWithAI('me traz o navegador laranja', { providers: twice.providers })).toBeNull();
    expect(twice.generate).toHaveBeenCalledTimes(2);
  });
  test('resposta certa não gasta outra chamada', async () => {
    const { generate, providers } = ask(good);
    await interpretWithAI('me traz o navegador laranja', { providers });
    expect(generate).toHaveBeenCalledTimes(1);
  });
});

describe('o que a IA sabe do último pedido', () => {
  const prompt = async (cfg) => { const generate = jest.fn(async () => '{"tipo":"nada"}'); await interpretWithAI('agora com React', { cfg, providers: [{ id: 'x', label: 'x', generate }] }); return generate.mock.calls[0][0]; };

  test('termo, programa, aparelho e projeto', async () => {
    put('pesquisa', { url: 'https://x/?q=1', site: 'youtube', termo: 'curso de hooks', navegador: 'brave' });
    put('programa', { alvo: 'WhatsApp' });
    put('projeto', { project: LOJA });
    put('pedido', { texto: 'abre o zap no celular', intent: 'local', tipo: 'celular', resposta: 'Abri.' });
    expect(contextHints()).toEqual({ pesquisa: { termo: 'curso de hooks', site: 'youtube', navegador: 'brave' }, programa: 'WhatsApp', aparelho: 'celular', projeto: 'loja' });
    expect(await prompt({})).toContain('"termo":"curso de hooks"');
    expect(await prompt({ aiMemory: false })).not.toContain('curso de hooks');
  });
  test('pessoas, recados, e-mail, agenda, respostas e caminhos ficam aqui', async () => {
    put('pessoa', { app: 'whatsapp', nome: 'PESSOA-X' });
    put('envio', { pedido: { nome: 'PESSOA-X', texto: 'RECADO-X' }, enviado: true });
    put('email', { uid: 99, falha: { repo: 'EMAIL-X' } });
    put('assunto', { nome: 'agenda', dados: { titulo: 'AGENDA-X' } });
    put('tarefa', { texto: 'TAREFA-X' });
    put('celular', { acao: 'notificacoes', resposta: 'NOTIFICACAO-X' });
    put('projeto', { project: { name: 'loja', path: '/p/CAMINHO-X' } });
    put('pedido', { texto: 'PEDIDO-X', intent: 'local', resposta: 'RESPOSTA-X' });
    expect(await prompt({})).not.toMatch(/-X/);
  });
  test.each([
    'minha senha é abc123', 'token do github', `${'ghp_'}abcdefghijklmnopqrstuvwxyz0123456789`, 'a1b2c3d4e5f6g7h8i9', '4111 1111 1111 1111', `x ${'API_KEY'}=abcdefghijklmnop`,
  ])('não manda o que parece segredo: %s', (termo) => { put('pesquisa', { site: 'google', termo }); expect(contextHints()).toBeNull(); });
  test('vence em 5 minutos', () => { put('programa', { alvo: 'Brave' }, NOW); expect(contextHints(NOW + 4 * 60000)).not.toBeNull(); expect(contextHints(NOW + 6 * 60000)).toBeNull(); });

  test('"agora com React" chega à IA quando há um pedido recente, e vira a pesquisa certa', async () => {
    const open = jest.fn(async () => true);
    const interpret = jest.fn(async () => parseAssistantReply(reply({ tool: 'pesquisar', args: { termo: 'curso de React', site: 'youtube' } })));
    const opts = { execute: true, hasTerminal: false, projects: [], focus: async () => null, speak: async () => {}, interpret, web: { open, find: () => 'x' } };
    await handleText('agora com React', opts);
    expect(interpret).not.toHaveBeenCalled(); // sem contexto, é uma palavra solta
    put('pesquisa', { url: 'https://x', site: 'youtube', termo: 'curso de hooks' });
    await handleText('agora com React', opts);
    expect(open.mock.calls[0][0]).toContain(encodeURIComponent('curso de React'));
  });
});
