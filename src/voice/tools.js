import { normalize } from './intentMatcher.js';
import { recall } from './context.js';
import { SITES } from '../pc/web.js';
import { SETTINGS } from '../pc/system.js';
import { APPS, KEYS } from '../tv/control.js';
import { slug } from '../workspace/new-project.js';
import { SIMPLE_INTENTS } from './intents.js';

/**
 * O que a IA pode pedir: ferramentas com nome e argumentos, `{ tool, args }`.
 * Os argumentos são conferidos aqui e viram direto o pedido do executor; nenhuma
 * frase volta para as regras de voz. Quem pergunta antes de agir continua sendo
 * o executor: uma ferramenta nova que altera algo precisa perguntar também.
 */
const str = (descricao, extra = {}) => ({ type: 'string', descricao, max: 200, ...extra });
const int = (descricao, minimum, maximum) => ({ type: 'integer', descricao, minimum, maximum });
const one = (...values) => ({ type: 'string', enum: values });
const DAY = str('AAAA-MM-DD', { pattern: /^20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/ });
const HOUR = str('HH:MM', { pattern: /^([01]\d|2[0-3]):[0-5]\d$/ });
const BROWSER = one('brave', 'chrome', 'edge', 'opera', 'firefox');
const CHAT = one('whatsapp', 'discord');
const keys = (o) => Object.keys(o);
const SEARCHABLE = keys(SITES).filter((s) => SITES[s].busca);
const CHANNELS = keys(SITES).filter((s) => SITES[s].canais || s === 'youtube');

const pc = (request, description) => ({ intent: 'pc', argv: ['__pc__', request.acao], request, description });
const web = (request) => ({ intent: 'web', argv: ['__web__', request.acao], request, description: 'Abre ou pesquisa em um site' });
const local = (tipo, pedido, descricao) => ({ intent: 'local', argv: ['__local__', tipo], local: { tipo, pedido, descricao }, description: descricao });

const PRONOUN = /^(ele|ela|dele|dela|eles|elas|essa pessoa|o mesmo|a mesma)$/;
const TV_SAID = /\b(tv|teve|televisao|televisor)\b/;
const PHONE_SAID = /\b(celular|telefone|smartphone|aparelho|android)\b/;
const words = (s) => normalize(s).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** A IA só repete o que foi dito: nome inteiro, e a maior parte do recado. */
const heard = (part, said, share) => { const all = new Set(words(said)); const mine = words(part); return mine.filter((w) => all.has(w)).length >= mine.length * share; };

const date = (day, hour = '00:00') => new Date(`${day}T${hour}:00`);
/** "31 de fevereiro" passa no formato, mas não existe. */
const exists = (day) => { const d = date(day); return !Number.isNaN(d.getTime()) && d.getDate() === Number(day.slice(8)); };
const tomorrow = (ms) => { const d = new Date(ms); d.setDate(d.getDate() + 1); return d.getTime(); };
const label = (from, now) => {
  const today = new Date(now).setHours(0, 0, 0, 0);
  if (from === today) return 'Hoje';
  if (from === tomorrow(today)) return 'Amanhã';
  return new Date(from).toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' }).replace(/^./, (c) => c.toUpperCase());
};
const span = (day) => (day ? { de: date(day).getTime(), ate: tomorrow(date(day).getTime()) } : {});
const fail = (why) => { throw new Error(why); };
const need = (value, name) => value ?? fail(`falta "${name}"`);

function person({ pessoa, app }, said) {
  // "Manda pra ela": quem é "ela" o Jarvis sabe; a IA, não
  const known = !pessoa || PRONOUN.test(normalize(pessoa)) ? recall('pessoa') : null;
  if (known) return { nome: known.nome, app: app ?? known.app ?? 'whatsapp' };
  if (!pessoa || PRONOUN.test(normalize(pessoa))) return { app: app ?? 'whatsapp' };
  if (!heard(pessoa, said, 1)) fail('o nome da pessoa não foi dito');
  return { nome: pessoa, app: app ?? 'whatsapp', ...(app ? {} : { livre: true }) };
}

const PROJECT = { detalhes: 'project-info', readme: 'project-readme', status: 'status', auditoria: 'auditoria', verificacao: 'check', analise: 'analyze', historico: 'history' };
const COMPUTER = {
  bloquear: () => pc({ acao: 'bloquear' }, 'Bloqueia o computador'),
  desligar: () => pc({ acao: 'desligar' }, 'Desliga o computador'),
  reiniciar: () => pc({ acao: 'reiniciar' }, 'Reinicia o computador'),
  ...Object.fromEntries(Object.entries({
    dormir: { acao: 'suspender' }, apagar_tela: { acao: 'apagar-tela' }, acender_tela: { acao: 'acender-tela' }, modo_escuro: { acao: 'tema', valor: 'escuro' }, modo_claro: { acao: 'tema', valor: 'claro' },
    tirar_print: { acao: 'print' }, print_no_whatsapp: { acao: 'print-whatsapp', valor: 'novo' }, esvaziar_lixeira: { acao: 'esvaziar-lixeira' }, gerenciador_de_tarefas: { acao: 'ferramenta', valor: 'Taskmgr.exe', assunto: 'Gerenciador de Tarefas' },
  }).map(([k, p]) => [k, () => local('sistema', p, 'Informações e ajustes do computador')])),
};
const PLACES = { esquerda: 'esquerda', direita: 'direita', maximizar: 'cheia', minimizar: 'minimizada', frente: 'frente', outro_monitor: 'outro' };
const SCREEN = { rolar_baixo: { acao: 'rolar', para: 'baixo' }, rolar_cima: { acao: 'rolar', para: 'cima' }, voltar: { acao: 'voltar' }, enter: { acao: 'tecla', tecla: 'enter' }, esc: { acao: 'tecla', tecla: 'esc' } };
const PHONE = { tocar: ['tocar'], bateria: ['bateria'], lanterna_ligar: ['lanterna', 'ligar'], lanterna_desligar: ['lanterna', 'desligar'], volume_mais: ['volume', 'mais'], volume_menos: ['volume', 'menos'], notificacoes: ['notificacoes'], mensagens_whatsapp: ['notificacoes', 'whatsapp'], acender_tela: ['acender'] };

/** nome → { para que serve, argumentos, obrigatórios, e como vira o pedido do executor }. */
const TOOLS = {
  enviar_mensagem: {
    descricao: 'Manda mensagem no WhatsApp ou Discord. O Jarvis confirma antes. "pessoa" e "texto" só com palavras que a pessoa falou; se ela disse "ele" ou "ela", deixe "pessoa" de fora',
    args: { pessoa: str('nome como foi dito'), texto: str('o recado', { max: 500 }), app: CHAT },
    build: ({ texto, ...a }, { said }) => {
      if (texto && !heard(texto, said, 0.6)) fail('o recado tem palavras que não foram ditas');
      return local('conversa', { acao: 'enviar', ...person(a, said), ...(texto ? { texto } : {}), duvida: true, dito: said }, 'Conversa no WhatsApp ou Discord');
    },
  },
  ligar_para: {
    descricao: 'Chamada de voz ou vídeo pelo WhatsApp ou Discord. O Jarvis confirma antes',
    args: { pessoa: str('nome como foi dito'), app: CHAT, video: { type: 'boolean' } },
    build: ({ video, ...a }, { said }) => local('conversa', { acao: 'ligar', ...person(a, said), ...(video ? { video } : {}), duvida: true, dito: said }, 'Conversa no WhatsApp ou Discord'),
  },
  abrir_programa: {
    descricao: 'Abre um programa ou jogo deste computador. Descrito, vira o nome: "aquele jogo de tiro da Riot" é Valorant',
    args: { nome: str('só o nome', { max: 60 }) }, required: ['nome'],
    build: ({ nome }) => pc({ acao: 'abrir', alvo: normalize(nome) }, `Abre ${nome}`),
  },
  fechar_programa: {
    descricao: 'Fecha um programa deste computador',
    args: { nome: str('só o nome', { max: 60 }) }, required: ['nome'],
    build: ({ nome }) => pc({ acao: 'fechar', alvo: normalize(nome) }, `Fecha ${nome}`),
  },
  abrir_site: {
    descricao: 'Abre um site conhecido, sem pesquisar',
    args: { site: one(...keys(SITES)), navegador: BROWSER }, required: ['site'],
    build: (a) => web({ acao: 'abrir', ...a }),
  },
  pesquisar: {
    descricao: 'Abre uma pesquisa em um site. Em "agora com React", junte ao termo do contexto',
    args: { termo: str('o que pesquisar, completo'), site: one(...SEARCHABLE), navegador: BROWSER }, required: ['termo'],
    build: ({ site = 'google', ...a }) => web({ acao: 'pesquisar', site, ...a }),
  },
  abrir_canal: {
    descricao: 'Abre o canal de alguém no navegador',
    args: { termo: str('nome do canal'), site: one(...CHANNELS), navegador: BROWSER }, required: ['termo', 'site'],
    build: (a) => web({ acao: 'canal', ...a }),
  },
  volume: {
    descricao: 'Volume deste computador. Pergunta usa "consultar"',
    args: { acao: one('definir', 'aumentar', 'abaixar', 'mudo', 'tirar_mudo', 'consultar'), valor: int('0 a 100: o volume, ou quanto somar ou tirar', 0, 100) }, required: ['acao'],
    build: ({ acao, valor }) => pc({
      definir: () => ({ acao: 'volume', valor: need(valor, 'valor') }), aumentar: () => ({ acao: 'mais', valor }), abaixar: () => ({ acao: 'menos', valor }),
      mudo: () => ({ acao: 'mudo', valor: true }), tirar_mudo: () => ({ acao: 'mudo', valor: false }), consultar: () => ({ acao: 'volume-atual' }),
    }[acao](), 'Volume do computador'),
  },
  musica: {
    descricao: 'Controla o que está tocando neste computador',
    args: { acao: one('tocar_ou_pausar', 'proxima', 'anterior') }, required: ['acao'],
    build: ({ acao }) => pc({ acao: acao === 'tocar_ou_pausar' ? 'tocar' : acao }, 'Controla a música'),
  },
  janela: {
    descricao: 'Organiza as janelas. "nome" é o programa; "minimizar_tudo" e "fechar_atual" não usam nome',
    args: { acao: one(...keys(PLACES), 'minimizar_tudo', 'fechar_atual'), nome: str('programa', { max: 60 }) }, required: ['acao'],
    build: ({ acao, nome }) => {
      if (acao === 'minimizar_tudo') return pc({ acao: 'minimizar' }, 'Minimiza tudo');
      if (acao === 'fechar_atual') return pc({ acao: 'fechar-frente' }, 'Fecha a janela da frente');
      return local('janelas', { acao: 'organizar', janelas: [{ alvo: normalize(nome ?? recall('programa')?.alvo ?? need(undefined, 'nome')), lugar: PLACES[acao] }] }, 'Organiza as janelas');
    },
  },
  tela: {
    descricao: 'Mexe na janela aberta: clica no que tem "alvo" escrito, ou escreve "texto" no campo "alvo"',
    args: { acao: one('clicar', 'escrever', ...keys(SCREEN)), alvo: str('como está escrito na tela', { max: 80 }), texto: str('o que escrever', { max: 500 }) }, required: ['acao'],
    build: ({ acao, alvo, texto }) => local('tela', acao === 'clicar' ? { acao: 'clicar', alvo: need(alvo, 'alvo') } : acao === 'escrever' ? { acao: 'preencher', texto: need(texto, 'texto'), alvo: alvo ?? '' } : { ...SCREEN[acao] }, 'Mexe na janela que está na frente'),
  },
  arquivo: {
    descricao: 'Acha ou abre arquivo e pasta deste computador. Procurar arquivo não é procurar tarefa',
    args: { acao: one('achar', 'abrir', 'abrir_pasta', 'abrir_ultimo_download'), nome: str('palavras do nome', { max: 80 }) }, required: ['acao'],
    build: ({ acao, nome }) => {
      if (acao === 'abrir_ultimo_download') return local('arquivo', { acao: 'abrir', palavras: [], tipo: 'download', ultimo: true }, 'Procura um arquivo');
      const palavras = words(need(nome, 'nome'));
      if (!palavras.length) fail('falta "nome"');
      return acao === 'abrir_pasta' ? pc({ acao: 'abrir', alvo: normalize(nome), tipo: 'pasta' }, `Abre a pasta ${nome}`) : local('arquivo', { acao, palavras }, 'Procura um arquivo');
    },
  },
  computador: {
    descricao: 'Ajustes deste computador. "desligar" e "reiniciar" só se a pessoa falou computador, PC ou máquina',
    args: { acao: one(...keys(COMPUTER)) }, required: ['acao'],
    build: ({ acao }) => COMPUTER[acao](),
  },
  informacao: {
    descricao: 'Lê o valor de verdade deste computador. "pesados" são os programas que mais gastam; "maiores_pastas" é o que ocupa o disco',
    args: { assunto: one('hora', 'data', 'disco', 'memoria', 'processador', 'pesados', 'abertos', 'rede', 'bateria', 'ligado', 'pecas', 'maiores_pastas') }, required: ['assunto'],
    build: ({ assunto }) => (assunto === 'maiores_pastas' ? local('disco', { acao: 'info' }, 'Mostra o que mais ocupa o disco') : local('sistema', { acao: 'info', assunto }, 'Informações e ajustes do computador')),
  },
  configuracoes: {
    descricao: 'Abre uma tela das Configurações do Windows',
    args: { tela: one(...keys(SETTINGS)) }, required: ['tela'],
    build: ({ tela }) => local('sistema', { acao: 'configuracoes', valor: SETTINGS[tela], assunto: tela }, 'Informações e ajustes do computador'),
  },
  tv: {
    descricao: 'Controle da TV, só se a pessoa falou da TV. "volume" usa "valor"; "abrir" usa "app"',
    args: { acao: one(...keys(KEYS), 'volume', 'abrir'), valor: int('0 a 100', 0, 100), app: one(...keys(APPS)), vezes: int('quantas vezes apertar', 1, 20) }, required: ['acao'],
    onTv: true,
    build: ({ acao, valor, app, vezes }, { said }) => (acao === 'desligar' && !TV_SAID.test(normalize(said)) ? fail('a pessoa não falou da TV') : local('tv', acao === 'volume' ? { acao: 'volume', valor: need(valor, 'valor') } : acao === 'abrir' ? { acao: 'abrir', app: need(app, 'app') } : { acao: 'tecla', tecla: acao, ...(vezes ? { vezes } : {}) }, 'Controla a TV')),
  },
  assistir_na_tv: {
    descricao: 'Põe algo para passar na TV: filme ou série ("titulo"), canal ao vivo, vídeo do YouTube ou o próximo episódio',
    args: { tipo: one('titulo', 'canal', 'youtube', 'proximo_episodio', 'episodio_anterior'), nome: str('título, canal ou vídeo', { max: 100 }), temporada: int('', 1, 99), episodio: int('', 1, 3000), minuto: int('', 0, 600) }, required: ['tipo'],
    onTv: true,
    build: ({ tipo, nome, temporada, episodio, minuto }) => {
      const detail = { ...(temporada ? { temporada } : {}), ...(episodio ? { episodio } : {}), ...(minuto === undefined ? {} : { segundos: minuto * 60 }) };
      const pedido = tipo === 'canal' ? { acao: 'canal', nome: normalize(need(nome, 'nome')) }
        : tipo === 'youtube' ? { acao: 'youtube', termo: need(nome, 'nome'), tocar: true }
          : tipo === 'titulo' ? { acao: 'titulo', nome: normalize(need(nome, 'nome')), ...detail }
            : { acao: 'episodio', passo: tipo === 'proximo_episodio' ? 1 : -1, ...(nome ? { nome: normalize(nome) } : {}) };
      return local('tv', { acao: 'assistir', pedido }, 'Controla a TV');
    },
  },
  agenda: {
    descricao: 'Google Agenda. "ver" usa "data" (e "ate" para vários dias); "criar" usa titulo, data e hora; "apagar" e "remarcar" usam as palavras do titulo e a data, se dita',
    args: { acao: one('ver', 'criar', 'apagar', 'remarcar', 'abrir'), titulo: str('nome do compromisso', { max: 120 }), data: DAY, ate: DAY, hora: HOUR, nova_data: DAY, nova_hora: HOUR }, required: ['acao'],
    build: ({ acao, titulo, data, ate, hora, nova_data: novaData, nova_hora: novaHora }, { now }) => {
      const make = (pedido) => local('agenda', pedido, 'Google Agenda');
      if (acao === 'abrir') return make({ acao: 'agenda' });
      if (acao === 'criar') {
        if (!titulo || !data) return make({ acao: 'agendar-falta', ...(titulo ? { titulo } : {}) }); // pergunta o que falta
        return make({ acao: 'agendar', titulo: titulo.replace(/^./u, (c) => c.toUpperCase()), inicio: date(data, hora).getTime(), diaTodo: !hora });
      }
      if (acao === 'ver') {
        const day = data ? date(data).getTime() : new Date(now).setHours(0, 0, 0, 0);
        const end = ate ? tomorrow(date(ate).getTime()) : tomorrow(day);
        if (end <= day) fail('"ate" vem antes de "data"');
        return make({ acao: 'ler', de: day, ate: end, quando: ate && ate !== data ? 'Nesses dias' : label(day, now) });
      }
      const palavras = words(titulo ?? '');
      if (acao === 'apagar') return make({ acao: 'apagar', palavras, ...span(data) });
      if (!novaData && !novaHora) fail('falta "nova_data" ou "nova_hora"');
      const [h, m] = (novaHora ?? '').split(':').map(Number);
      return make({ acao: 'remarcar', palavras, ...span(data), novo: { ...(novaData ? { dia: date(novaData).getTime() } : {}), ...(novaHora ? { hora: h, minuto: m } : {}) } });
    },
  },
  notion: {
    descricao: 'Tarefas no Notion, só se a pessoa falou do Notion ou ele é o assunto. "texto" é o nome da tarefa',
    args: { acao: one('listar', 'listar_concluidas', 'criar', 'concluir', 'reabrir', 'apagar', 'abrir'), texto: str('a tarefa', { max: 300 }), prazo: DAY, prioridade: one('alta', 'media', 'baixa') }, required: ['acao'],
    build: ({ acao, texto, prazo, prioridade }) => local('notion', acao === 'listar_concluidas' ? { acao: 'listar', feitas: true } : { acao, ...(texto ? { texto } : {}), ...(acao === 'criar' && prazo ? { prazo } : {}), ...(acao === 'criar' && prioridade ? { prioridade } : {}) }, 'Tarefas no Notion'),
  },
  lembrete: {
    descricao: 'Lembrete do Jarvis, só se a pessoa pediu para lembrar ou avisar. "criar" usa "minutos" (daqui a) ou "data" e "hora"',
    args: { acao: one('criar', 'listar', 'cancelar'), texto: str('de quê'), minutos: int('daqui a quantos minutos', 1, 60 * 24 * 30), data: DAY, hora: HOUR }, required: ['acao'],
    build: ({ acao, texto, minutos, data, hora }, { now }) => {
      const make = (pedido) => local('lembrete', pedido, 'Lembrete');
      if (acao !== 'criar') return make({ acao });
      if (!minutos && !data && !hora) return make({ acao: 'quando' });
      let em = minutos ? now + minutos * 60000 : data ? date(data, hora ?? '09:00').getTime() : 0;
      if (!em) { const [h, m] = hora.split(':').map(Number); em = new Date(now).setHours(h, m, 0, 0); if (em <= now) em = tomorrow(em); }
      if (em <= now) fail('esse horário já passou');
      if (em - now > 366 * 864e5) fail('longe demais');
      return make({ acao: 'criar', em, ...(texto ? { texto } : {}) });
    },
  },
  celular: {
    descricao: 'Faz algo no celular, só se a pessoa falou celular ou telefone. "abrir" usa "app"',
    args: { acao: one('abrir', ...keys(PHONE)), app: str('aplicativo', { max: 60 }) }, required: ['acao'],
    build: ({ acao, app }, { said, fromPhone }) => {
      const mine = fromPhone || PHONE_SAID.test(normalize(said)) || Boolean(recall('celular'));
      // "Abre o WhatsApp" sem falar do celular é aqui: a IA às vezes acrescenta
      if (!mine && acao === 'abrir') return pc({ acao: 'abrir', alvo: normalize(need(app, 'app')) }, `Abre ${app}`);
      if (!mine) fail('a pessoa não falou do celular');
      const [what, alvo] = PHONE[acao] ?? ['abrir', normalize(need(app, 'app'))];
      return local('celular', { acao: what, ...(alvo ? { alvo } : {}) }, 'Faz algo no celular');
    },
  },
  projeto: {
    descricao: 'Consulta um projeto de código da pessoa, pelo nome. Sem "nome", é o projeto do contexto ou o atual',
    args: { acao: one(...keys(PROJECT)), nome: str('nome do projeto', { max: 80 }) }, required: ['acao'],
    build: ({ acao, nome }, { projects, findProject }) => {
      const project = nome ? findProject(nome, projects) ?? fail('não existe projeto com esse nome') : recall('projeto')?.project;
      const { id, argv, description } = SIMPLE_INTENTS.find((i) => i.id === PROJECT[acao]);
      return { intent: id, argv: [...argv], description, ...(project ? { emProjeto: project } : {}) };
    },
  },
  criar_projeto: {
    descricao: 'Cria a pasta de um projeto novo e abre o agente de código. O Jarvis confirma antes',
    args: { objetivo: str('o que ele deve fazer, em uma frase', { max: 450 }), nome: str('só se a pessoa deu um nome', { max: 60 }) }, required: ['objetivo'],
    build: ({ objetivo, nome }) => local('projeto-novo', { acao: 'criar', nome: slug(nome ?? objetivo.split(' ').slice(0, 4).join(' ')) || 'projeto-novo', objetivo }, 'Cria um projeto e abre o agente'),
  },
  base_de_contexto: {
    descricao: 'A base de contexto pessoal, só se a pessoa falou dela',
    args: { acao: one('anotar', 'listar', 'abrir'), texto: str('o que anotar', { max: 500 }) }, required: ['acao'],
    build: ({ acao, texto }) => local('base', acao === 'anotar' ? { acao, texto: need(texto, 'texto') } : { acao }, 'Sua base de contexto'),
  },
};

export const TOOL_NAMES = keys(TOOLS);
export const MAX_CALLS = 4;

/** JSON Schema de cada ferramenta. */
export const toolSchemas = () => Object.entries(TOOLS).map(([name, { descricao, args, required = [] }]) => ({
  name, description: descricao,
  parameters: { type: 'object', additionalProperties: false, required, properties: Object.fromEntries(Object.entries(args).map(([k, { descricao: d, pattern, max, ...rest }]) => [k, { ...rest, ...(d ? { description: d } : {}), ...(pattern ? { pattern: pattern.source } : {}), ...(max && !rest.enum ? { maxLength: max } : {}) }])) },
}));

/** O mesmo catálogo escrito para o modelo ler: cabe no pedido e vale para qualquer servidor, com ou sem suporte a esquema. */
export const describeTools = () => Object.entries(TOOLS).map(([name, { descricao, args, required = [] }]) => {
  const list = Object.entries(args).map(([k, a]) => `"${k}"${required.includes(k) ? '' : '?'}: ${a.enum ? a.enum.join('|') : `${{ string: 'texto', integer: 'número', boolean: 'true|false' }[a.type]}${a.descricao ? ` (${a.descricao})` : ''}`}`);
  return `- ${name} {${list.join(', ')}} — ${descricao}.`;
}).join('\n');

/**
 * Para o Gemini, que não aceita um formato por ferramenta. `args` vai como texto
 * JSON: com um campo para cada argumento possível, ele levava 4 s em vez de 1 s.
 * Quem confere os argumentos é `checkCall`.
 */
export const geminiCalls = () => ({
  type: 'ARRAY',
  items: { type: 'OBJECT', properties: { tool: { type: 'STRING', enum: TOOL_NAMES }, args: { type: 'STRING', description: 'objeto JSON com os argumentos' } }, required: ['tool', 'args'], propertyOrdering: ['tool', 'args'] },
});

// eslint-disable-next-line no-control-regex
const clean = (s) => s.replace(/[\x00-\x1f\x7f-\x9f`]+/g, ' ').replace(/\s+/g, ' ').trim();

function checkArg(name, value, rule) {
  if (rule.type === 'boolean') return typeof value === 'boolean' ? value : fail(`"${name}" precisa ser true ou false`);
  if (rule.type === 'integer') {
    const n = typeof value === 'string' && /^\d{1,6}$/.test(value) ? Number(value) : value;
    return Number.isInteger(n) && n >= rule.minimum && n <= rule.maximum ? n : fail(`"${name}" precisa ser um número de ${rule.minimum} a ${rule.maximum}`);
  }
  if (typeof value !== 'string') fail(`"${name}" precisa ser texto`);
  const text = clean(value);
  if (rule.enum) return rule.enum.find((v) => normalize(v) === normalize(text)) ?? fail(`"${name}" só aceita: ${rule.enum.join(', ')}`);
  if (text.length > rule.max) fail(`"${name}" passou de ${rule.max} letras`);
  if (rule.pattern && (!rule.pattern.test(text) || (rule === DAY && !exists(text)))) fail(`"${name}" precisa ser ${rule.descricao}`);
  return text;
}

/** O Gemini manda os argumentos como texto. */
function readArgs(args) {
  if (typeof args !== 'string') return args;
  try { return JSON.parse(args.trim() || '{}'); } catch { return null; }
}

/** Confere nome e argumentos, sem fazer nada. Lança com o motivo. @returns {{ tool: string, args: object }} */
export function checkCall(call, now = Date.now()) {
  const { tool } = call ?? {};
  const args = readArgs(call?.args ?? {});
  if (typeof tool !== 'string' || !Object.hasOwn(TOOLS, tool)) fail(`não existe a ferramenta "${clean(String(tool)).slice(0, 40)}"`);
  if (!args || typeof args !== 'object' || Array.isArray(args)) fail(`${tool}: "args" precisa ser um objeto`);
  const { args: rules, required = [] } = TOOLS[tool];
  try {
    // Vazio é "não se aplica": é assim que muitos modelos deixam o campo de fora
    const given = Object.entries(args).filter(([, v]) => v !== null && v !== undefined && v !== '');
    const extra = given.find(([k]) => !Object.hasOwn(rules, k));
    if (extra) fail(`"${clean(extra[0]).slice(0, 40)}" não existe aqui`);
    const checked = Object.fromEntries(given.map(([k, v]) => [k, checkArg(k, v, rules[k])]));
    for (const k of required) need(checked[k], k);
    // Perto da virada do ano, o modelo troca o ano de "sexta": marcar no passado nunca é o pedido
    const past = tool === 'lembrete' || checked.acao === 'criar' ? checked.data ?? checked.prazo : checked.nova_data;
    if (past && date(past).getTime() < new Date(now).setHours(0, 0, 0, 0)) fail(`${past} já passou`);
    return { tool, args: checked };
  } catch (err) {
    throw new Error(`${tool}: ${err.message}`);
  }
}

/** @returns {{ calls: { tool: string, args: object }[] }|{ problem: string }} uma errada recusa todas: metade de um pedido é pior que nenhum */
export function checkCalls(list) {
  if (!Array.isArray(list) || !list.length) return { problem: '"ferramentas" precisa ter de 1 a 4 itens' };
  if (list.length > MAX_CALLS) return { problem: `"ferramentas" aceita no máximo ${MAX_CALLS} itens` };
  try { return { calls: list.map((call) => checkCall(call)) }; } catch (err) { return { problem: err.message }; }
}

/**
 * A ferramenta pedida vira a ação do executor. Lança se não combina com o que foi dito.
 * @param {{ tool: string, args: object }} call - já conferida por `checkCall`
 * @param {{ said: string, fromPhone?: boolean, projects?: object[], findProject?: Function, now?: number }} opts
 */
export function toolMatch({ tool, args }, { said, fromPhone = false, projects = [], findProject = () => null, now = Date.now() }) {
  const { build, onTv } = TOOLS[tool];
  if (onTv && !TV_SAID.test(normalize(said)) && !recall('tv')) fail('a pessoa não falou da TV');
  return { confidence: 'medium', matchedBy: 'ai', ...build(args, { said, fromPhone, projects, findProject, now }) };
}
