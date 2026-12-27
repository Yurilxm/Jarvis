import { askProviders, listProviders } from './assistant-providers.js';
import { sanitizeText } from '../contexto/sanitize.js';
import { SIMPLE_INTENTS, ARG_INTENTS, PR_INTENTS } from './intents.js';
import { normalize } from './intentMatcher.js';
import { drop, peek, put } from './context.js';
import { contextHints } from './context-hints.js';
import { checkCalls, describeTools, geminiCalls } from './tools.js';

/**
 * Interpretação por IA quando nenhuma frase pronta serve.
 *
 * Privacidade: vai para a IA só o texto falado, com o catálogo fixo de
 * comandos. Para entender "e por quê?", vão também as últimas trocas dos
 * minutos recentes: frases que já tinham ido para a IA e o que ela respondeu.
 * Do último pedido vão só os campos de `contextHints`: termo pesquisado, programa,
 * aparelho e nome do projeto, sem nada que pareça senha. Não vão áudio, e-mails,
 * pessoas nem resultados de comandos.
 *
 * Segurança: a IA escolhe um item do catálogo ou uma ferramenta de `tools.js`,
 * nunca monta um comando. Os argumentos são validados, e só o que está em
 * READ_ONLY roda sem perguntar.
 */

const MAX_TEXT = 500;
const MAX_ANSWER = 900;
const MEMORY_TURNS = 3;
const MEMORY_MS = 5 * 60 * 1000;

/** O que a IA pode executar direto. Item novo no catálogo pede confirmação até entrar aqui. */
const READ_ONLY = new Set([
  'today', 'checkup', 'auditoria', 'workspace', 'painel', 'status', 'history', 'branch-list', 'scan', 'profile-show', 'voice-status', 'help', 'presence',
  'jira-list', 'jira-list-mine', 'jira-list-done', 'jira-list-all', 'jira-list-of', 'jira-resumo', 'jira-view',
  'pr-list', 'pr-view', 'pr-diff', 'email-clean', 'email-list', 'email-find', 'email-read', 'email-quarantine-status', 'project-readme', 'project-info', 'web-search', 'pause', 'cancel', 'quiet',
  'thunderbird-open', 'painel-close', 'ai-start', 'extension-status', 'extension-files', 'pc-open', 'pc', 'web', 'local', 'explain',
  // Estes não rodam direto: a própria ação pergunta antes, dizendo quantos e quais
  'email-remove', 'email-delete', 'email-quarantine-all', 'email-delete-all', 'email-undo', 'email-agent',
]);

/** Alteram algo e não abrem janela: perguntam mesmo quando a frase é do catálogo. */
const ALWAYS_CONFIRM = new Set(['pull', 'history-sync', 'add-project']);

/** @param {{ intent: string, matchedBy?: string }} match */
export function needsConfirmation(match) {
  if (match.matchedBy !== 'ai') return ALWAYS_CONFIRM.has(match.intent);
  if (/^(fechar|cancelar)$/.test(match.request?.acao ?? match.local?.pedido.acao ?? '')) return true;
  // Pedido de e-mail entendido por mail.js: a própria ação diz quantos e quais antes
  return !READ_ONLY.has(match.intent) && !(match.argv?.[0] === '__mail__' && match.request);
}

const CATALOG = new Map([
  ...SIMPLE_INTENTS.map((i) => [i.id, { ...i, arg: null }]),
  ...ARG_INTENTS.map((i) => [i.id, { ...i, arg: 'tarefa' }]),
  ...PR_INTENTS.map((i) => [i.id, { ...i, argv: ['pr', i.sub], arg: 'pr' }]),
  ['email-find', { id: 'email-find', argv: ['__mail__', 'achar'], description: 'Acha um e-mail não lido por quem mandou, assunto ou projeto, e mostra no painel', arg: 'busca' }],
  ['pc-open', { id: 'pc-open', argv: ['__pc__', 'abrir'], description: 'Abre um programa, jogo ou site instalado neste computador', arg: 'programa' }],
  ['jira-list-of', { id: 'jira-list-of', argv: ['jira', 'list', 'of'], description: 'Tarefas de outra pessoa', arg: 'pessoa' }],
]);

const ARG_HINT = { tarefa: ' [argumento: número da tarefa]', pr: ' [argumento: número da PR]', pessoa: ' [argumento: nome da pessoa]', programa: ' [argumento: só o nome do programa ou jogo]', busca: ' [argumento: quem mandou e palavras do assunto]' };

const SCHEMA = {
  type: 'OBJECT',
  properties: {
    tipo: { type: 'STRING', enum: ['comando', 'ferramentas', 'pesquisa', 'resposta', 'nada'] },
    comando: { type: 'STRING' },
    argumento: { type: 'STRING' },
    texto: { type: 'STRING' },
    ferramentas: geminiCalls(),
    assunto: { type: 'STRING' },
  },
  required: ['tipo'],
  propertyOrdering: ['tipo', 'comando', 'argumento', 'ferramentas', 'texto', 'assunto'],
};

// ─── Memória curta ────────────────────────────────────────────────────

/** Guarda uma troca, só na memória. */
export function rememberTurn(turn, now = Date.now()) {
  put('turnos', { lista: [...(peek('turnos').lista ?? []), { ...turn, at: now }].slice(-MEMORY_TURNS) }, now);
}

/** @returns {{ voce?: string, jarvis: string }[]} */
export function recentTurns(now = Date.now()) {
  return (peek('turnos').lista ?? []).filter((t) => now - t.at < MEMORY_MS).map(({ voce, jarvis }) => ({ ...(voce ? { voce } : {}), jarvis }));
}

export const forgetTurns = () => drop('turnos');

// ─── Pedido ───────────────────────────────────────────────────────────

/** "Por que...", "como assim", "me explica": quer ouvir a resposta. */
const EXPLAIN = /\b(por ?que|o porque|porque sera|como assim|explic\w*|o que (e|sao|significa)|qual (e )?a diferenca|como funciona|me (conta|ensina))\b/;
const WANTS_WEB = /\b(google|internet|pesquis\w*|busca\w*|procur\w*|noticias?|cotacao|preco|clima|temperatura|placar|agora|hoje)\b/;

/** @param {string} text @returns {boolean} */
export function wantsExplanation(text) {
  const t = normalize(text);
  return EXPLAIN.test(t) && !WANTS_WEB.test(t);
}

/**
 * Frases que valem como passo. A IA não as recebe mais: ela pede ferramentas
 * (tools.js). Continuam aceitas em `passos`, usado quando ela inventa um número
 * do computador e o Jarvis lê o valor de verdade.
 */
export const STEP_FORMS = [
  'abre o PROGRAMA', 'fecha o PROGRAMA', 'abre a pasta NOME', 'abre o arquivo NOME', 'acha o arquivo NOME', 'abre o último download', 'entra no SITE', 'pesquisa TERMO no SITE', 'pesquisa TERMO no Google',
  'coloca o volume em NÚMERO', 'aumenta o volume', 'abaixa o volume', 'aumenta o volume em NÚMERO', 'quanto está o volume', 'tira um print e manda no WhatsApp', 'abre o calendário', 'coloca TEXTO no calendário no dia NÚMERO', 'anota na minha base de contexto que TEXTO', 'cria um projeto que TEXTO', 'abre o canal NOME na Kick', 'abre o canal NOME na Twitch', 'o que eu tenho amanhã', 'coloca o PROGRAMA na esquerda', 'coloca o PROGRAMA na direita', 'maximiza o PROGRAMA', 'o que está ocupando mais espaço no disco', 'tira o som', 'pausa a música', 'próxima música', 'minimiza tudo', 'tira um print', 'bloqueia o computador', 'desliga o computador', 'reinicia o computador', 'coloca o computador para dormir', 'apaga a tela', 'esvazia a lixeira do Windows',
  'liga o modo escuro', 'liga o modo claro', 'abre as configurações de ASSUNTO', 'abre o gerenciador de tarefas', 'quanto espaço tem no disco', 'quanta memória está em uso', 'como está o processador', 'quais programas estão mais pesados', 'quais programas estão abertos', 'a internet está funcionando',
  'fecha essa janela', 'clica em NOME', 'escreve TEXTO no campo NOME', 'rola para baixo', 'fecha a aba', 'volta a página', 'abre o Notion', 'quais são minhas tarefas no Notion', 'coloca TEXTO no Notion', 'marca NOME como concluída no Notion', 'apaga NOME do Notion',
  'que horas são', 'que dia é hoje', 'me lembra em NÚMERO minutos de TEXTO', 'me lembra às HORA de TEXTO', 'quais são meus lembretes', 'abre o APLICATIVO no celular', 'toca o meu celular', 'bateria do celular', 'liga a lanterna do celular', 'verifica as notificações do celular', 'tem mensagem no WhatsApp do celular', 'deixa a tela do celular ligada por NÚMERO minutos', 'acende a tela do celular', 'manda mensagem para NOME', 'manda mensagem para NOME dizendo TEXTO', 'liga a TV', 'desliga a TV', 'abaixa o volume da TV', 'abre a Netflix na TV', 'abre o painel',
].map((f) => `- ${f}`).join('\n');

const example = (frase, ...calls) => `Frase: ${JSON.stringify(frase)} → ${JSON.stringify({ tipo: 'ferramentas', ferramentas: calls.map(([tool, args]) => ({ tool, args })) })}`;
const EXAMPLES = [
  example('bota o zap pra abrir ali no telefone', ['celular', { acao: 'abrir', app: 'WhatsApp' }]),
  example('será que dá pra você deixar o zap aberto aí', ['abrir_programa', { nome: 'WhatsApp' }]),
  example('tive uma ideia de um aplicativo para organizar receitas, me ajuda a começar', ['criar_projeto', { objetivo: 'Criar um aplicativo que organiza receitas' }]),
  example('tô indo almoçar, tranca tudo aí', ['computador', { acao: 'bloquear' }]),
  example('quero estudar ouvindo música clássica', ['pesquisar', { termo: 'música clássica', site: 'youtube' }]),
  example('deixa tudo escuro e o som bem baixinho', ['computador', { acao: 'modo_escuro' }], ['volume', { acao: 'definir', valor: 10 }]),
  example('o computador tá se arrastando', ['informacao', { assunto: 'pesados' }]),
  example('fala pra Ana que eu chego às nove', ['enviar_mensagem', { pessoa: 'Ana', texto: 'eu chego às nove' }]),
].join('\n');
/** Palavra do molde que a IA esqueceu de trocar. */
const UNFILLED = /\b(PROGRAMA|NOME|SITE|TERMO|NÚMERO|ASSUNTO|TEXTO|HORA|APLICATIVO)\b/;

const ymd = (d) => [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-');

const weekday = (d) => d.toLocaleDateString('pt-BR', { weekday: 'long' });
/** Sem a lista, o modelo erra a conta de "sexta", ainda mais na virada do ano. */
const nextDays = (now) => Array.from({ length: 7 }, (_, i) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + i + 1)).map((d) => `${weekday(d)} ${ymd(d)}`).join(', ');

/**
 * @param {string} text
 * @param {{ turns?: object[], answerOnly?: boolean, context?: object|null, problem?: string, now?: Date }} [opts] - `problem`: por que a resposta anterior foi recusada
 */
export function buildAssistantPrompt(text, { turns = [], answerOnly = false, context = null, problem = '', now = new Date() } = {}) {
  const list = [...CATALOG.values()].map((i) => `- ${i.id}: ${i.description}${ARG_HINT[i.arg] ?? ''}`).join('\n');
  return `Você é o Jarvis, assistente pessoal de um desenvolvedor brasileiro. A frase abaixo foi falada em voz alta e transcrita automaticamente, então pode ter palavras trocadas.

Escolha UMA opção e responda em JSON:
- "comando": a pessoa pediu algo da lista. Preencha "comando" com o id exato e "argumento" se a lista pedir.
- "ferramentas": algo no computador, no navegador, no celular, na TV, mensagem, agenda, Notion, lembrete, projeto de código ou mais de uma ação. Preencha "ferramentas" com 1 a 4 itens {"tool", "args"}, na ordem, usando SÓ as ferramentas e os argumentos da lista. O Jarvis executa cada um.
- "pesquisa": a resposta muda com o tempo (clima, preço, notícia, horário) ou a pessoa pediu para pesquisar. "texto" é o que pesquisar no Google.
- "resposta": conversa, curiosidade, conhecimento geral de qualquer assunto, explicação ou pergunta sobre o que você faz. "texto" é a resposta em português falado, sem formatação, porque será lida em voz alta: uma ou duas frases para conversa, até cinco para explicar algo.
- "nada": frase sem sentido, conversa de outras pessoas captada pelo microfone ou que não foi dirigida a você. Exemplos: "não tá nem dentro, tá me chamando no telefone", "acho que ele não quer aumentar não", "você nunca viu esse projeto, deve ser bom". Na dúvida entre conversar e "nada", use "nada".

Regras:
- "Por que", "como assim", "me explica", "o que é": use "resposta" e explique você mesmo. Não mande pesquisar o que você sabe.
- Se a frase continuar a conversa recente ("e por quê?", "me fala mais"), responda sobre aquele assunto.
- Em "resposta", preencha também "assunto": de 2 a 8 palavras para pesquisar aquilo no Google, com os nomes escritos do jeito certo. Exemplo: "dublador do Escanor Nanatsu no Taizai".
- "Isso", "ele", "ela" em um pedido de pesquisa é o assunto da conversa recente: escreva o assunto, nunca a palavra "isso" nem a frase do pedido.
- Morte, data, elenco, número ou nome de que você não tem certeza: diga que não tem certeza e ofereça pesquisar. Não se contradiga nem chute.
- "Desligar" sozinho é encerrar a conversa: use o comando "cancel". Desligar o computador só se a pessoa disse computador, PC ou máquina.
- Lembrete só se a pessoa pediu para lembrar ou avisar. Nome de filme com minuto não é lembrete.
- O campo "tipo" vem primeiro no JSON. Campo que não se aplica fica de fora, também dentro de "args".
- Se a frase citar número de tarefa, número de PR ou nome de pessoa, copie para "argumento". Número em algarismos: "setenta e um" vira "71".
- Nunca diga que fez ou vai fazer algo que não esteja na lista. Se não der, diga isso em "resposta".
- A lista de comandos fica no painel do Jarvis, no botão "Comandos", onde dá para copiar e executar. Não leia a lista em voz alta.
- Pedido de ação que não está em nenhuma das duas listas: diga que não consegue. Nunca responda "vou gerar", "vou abrir" ou "entendido" para um pedido.
- Você só responde texto. Não diga que está lendo, abrindo, monitorando ou processando algo.
- Você, a IA, não vê arquivos, e-mails, tarefas nem resultados anteriores. Não invente dados. Mas o Jarvis vê: para e-mail, tarefa, projeto ou README, escolha o comando. Nunca diga que não tem acesso ao que um comando da lista mostra.
- O Jarvis faz tudo isto neste computador, quando a pessoa pede: manda mensagem, imagem da tela e liga pelo WhatsApp e pelo Discord; sai da conta do Discord; lê e coloca compromissos no Google Agenda e avisa antes; lê, cria, conclui e apaga tarefas no Notion; clica, escreve e rola na janela aberta; abre, fecha e divide janelas; lê e-mails. Nunca diga que não tem acesso ou que não consegue uma dessas coisas. Pedido de mensagem, dito de qualquer jeito, vira a ferramenta "enviar_mensagem", só com o nome e as palavras que a pessoa falou; se ela não disse o recado, sem "texto". O Jarvis confirma antes de enviar. Nunca mande a pessoa repetir uma frase pronta.
- Se perguntarem o que um comando faz, use só a descrição da lista. Não invente funções.
- Um pedido é uma ferramenta. Nunca acrescente o que a pessoa não disse.
- A ferramenta "celular" só vale se a pessoa falou celular ou telefone, e as da TV, se ela falou da TV. Sem isso, é no computador.
- Dia e hora falados ("amanhã", "sexta", "às três da tarde") viram data e hora a partir de "Agora".
- Frase curta que corrige ou continua ("agora com React", "não, no YouTube", "não, no celular"): complete com o "Último pedido" e devolva a ferramenta inteira. Se ele não ajuda a entender, não adivinhe.
- Pergunta ("quanto está", "qual é") nunca vira ajuste. Não invente números que a pessoa não disse.
- Procurar um arquivo não é procurar uma tarefa.
- Só escolha um comando que altera algo se a pessoa pediu isso claramente.

Comandos:
${list}

Ferramentas ("?" é opcional; "|" separa os únicos valores aceitos):
${describeTools()}

Exemplos:
${EXAMPLES}

Agora: ${weekday(now)}, ${ymd(now)}, ${now.toTimeString().slice(0, 5)}
Próximos dias: ${nextDays(now)}
${context ? `Último pedido, só para contexto: ${JSON.stringify(context)}\n` : ''}
${turns.length ? `Conversa recente, só para contexto:\n${turns.map((t) => JSON.stringify(t)).join('\n')}\n\n` : ''}${answerOnly ? 'Nesta frase a pessoa quer uma explicação: use obrigatoriamente "resposta".\n\n' : ''}${problem ? `Sua resposta anterior foi recusada: ${problem}. Responda de novo, só com o JSON corrigido.\n\n` : ''}Frase: ${JSON.stringify(text)}`;
}

function buildArgument(kind, value, projectKey) {
  const arg = String(value ?? '').trim();
  if (kind === 'tarefa') {
    const m = arg.toUpperCase().match(/^(?:([A-Z][A-Z0-9]*)-)?(\d{1,7})$/);
    if (!m) return { ask: 'Qual é o número da tarefa?' };
    const key = m[1] ?? projectKey;
    return key ? { arg: `${key}-${m[2]}` } : { ask: 'Diga a tarefa com a sigla do projeto.' };
  }
  if (kind === 'pr') return /^#?\d{1,7}$/.test(arg) ? { arg: arg.replace('#', '') } : { ask: 'Qual é o número da PR?' };
  if (kind === 'busca') return arg ? { arg: plain(arg, 100) } : { ask: 'De quem é o e-mail?' };
  if (kind === 'programa') return arg ? { arg: plain(arg, 60) } : { ask: 'Qual programa?' };
  return /^\p{L}[\p{L}\s.'-]{0,59}$/u.test(arg) ? { arg } : { ask: 'De quem?' };
}

/** O Jarvis tem acesso; quem não tem é a IA. Dizer isso à pessoa só confunde. */
const DENIES = /\bmodelo de linguagem\b|\bnao (tenho|possuo|consigo ter) (nenhum )?(acesso|como (ver|acessar|ler))\b.*\b(emails?|arquivos?|tarefas?|projetos?|computador|caixa)\b/;
export const NOT_LINKED = 'Não liguei essa frase a nenhum comando meu. Diga de outro jeito. Para e-mail, por exemplo: qual é o meu último e-mail, ou: acha o e-mail do GitHub.';

export const NO_ACTION = 'Não entendi o que você quer que eu faça, então não fiz nada. Diga de outro jeito ou peça: mostra os comandos.';
const DOING = '(ger|abr|le|l|mostr|rod|execut|coloc|exib|envi|busc|verific|analis|cri|atualiz|prepar|carreg|process|monitor|fa[zç]|copi|salv|fech|deslig|lig|mov|ajust|mant|melhor|reduz|aument|diminu|configur|corrig|evit)';
const PROMISE = new RegExp(`\\b(vou|irei|ja vou|estou|to) (te |lhe |ja |agora |aqui )*${DOING}(ar|er|ir|ando|endo|indo)\\b|\\b(gerei|abri|mostrei|coloquei|executei|rodei|copiei|enviei|salvei|atualizei|criei|fechei|desliguei)\\b`);

/** "Entendido. Vou escrever…": a IA não faz nada sozinha. Só falar, explicar e ajudar ela pode prometer. */
const PROMISE_ANY = /(?:^|[.,;:!?] ?|\b(?:claro|entendido|certo|ok|pronto|sim) )(?:eu )?(?:ja )?(?:vou|irei) (?:(?:te|lhe|ja|agora|aqui|entao|isso) )*(?!(?:explic|fal|cont|diz|ajud|respond|resum|dar|ser|estar|ficar|tent|sugir|supor|imagin|brinc)\w*)\w+(?:ar|er|ir|or)\b|(?:^|[.!?] )(?:pronto,? )?(?:ja )?(?:escrevi|digitei|anotei|mandei|testei|curti|reagi|marquei|agendei|toquei|pausei)\b/;

/** Uma resposta só de texto não executa nada: "vou gerar o resumo" seria mentira. */
export const promisesAction = (answer) => PROMISE.test(normalize(answer)) || PROMISE_ANY.test(normalize(answer));

/** Número deste computador dito pela IA é chute: quem lê o valor de verdade é o Jarvis. */
const INVENTED = [
  [/\b(volume|som)( do (seu )?(computador|pc|sistema))?( atual)? (esta|ta|e)( atualmente)?( em| de| no)? ?\d/, 'quanto está o volume'],
  [/\bbateria( do (seu )?celular)? (esta|ta)( com| em)? ?\d/, 'bateria do celular'],
  [/\b(voce tem|ha|restam|sobram)\b.*\b\d+ ?(gb|gigas|gigabytes)\b.*\b(livres?|em uso)\b/, 'quanto espaço tem no disco'],
];

// eslint-disable-next-line no-control-regex
const plain = (s, max) => String(s ?? '').replace(/[\x00-\x1f\x7f-\x9f*_`#]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** @returns {object|null} */
function readReply(raw) {
  let data;
  try {
    // Modelos locais às vezes cercam o JSON com texto ou crases
    data = JSON.parse(raw.match(/\{[\s\S]*\}/)?.[0] ?? raw);
  } catch {
    return null;
  }
  // Só a ferramenta, sem o resto em volta: o sentido é claro
  return data && typeof data === 'object' && !data.tipo && typeof data.tool === 'string' ? { tipo: 'ferramentas', ferramentas: [data] } : data;
}

/** O que consertar na resposta, para pedir de novo uma vez. @returns {string|null} null se está certa ou se não vale a pena insistir */
export function replyProblem(raw) {
  const data = readReply(raw);
  if (!data || typeof data !== 'object') return 'não era um JSON válido';
  return data.tipo === 'ferramentas' ? checkCalls(data.ferramentas).problem ?? null : null;
}

/**
 * Confere a resposta da IA. Qualquer coisa fora do combinado é recusada.
 * @param {string} raw - JSON devolvido pela IA
 * @param {{ projectKey?: string }} [opts]
 * @returns {{ match: object }|{ answer: string }|{ steps: string[] }|{ tools: { tool: string, args: object }[] }|null}
 */
export function parseAssistantReply(raw, { projectKey } = {}) {
  const data = readReply(raw);
  if (!data) return null;
  const base = { confidence: 'medium', matchedBy: 'ai' };

  if (data?.tipo === 'resposta') {
    const answer = plain(data.texto, MAX_ANSWER);
    if (DENIES.test(normalize(answer))) return { answer: NOT_LINKED };
    const invented = INVENTED.find(([re]) => re.test(normalize(answer)));
    if (invented) return { steps: [invented[1]] };
    if (promisesAction(answer)) return { answer: NO_ACTION };
    const assunto = plain(data.assunto, 120);
    return answer ? { answer, ...(assunto ? { assunto } : {}) } : null;
  }
  if (data?.tipo === 'pesquisa') {
    const query = plain(data.texto, 200);
    return query ? { match: { ...base, intent: 'web-search', argv: ['__search__', query], arg: query, description: 'Pesquisa no Google' } } : null;
  }
  if (data?.tipo === 'ferramentas') {
    const { calls } = checkCalls(data.ferramentas);
    return calls ? { tools: calls } : null;
  }
  if (data?.tipo === 'passos') {
    const steps = (Array.isArray(data.passos) ? data.passos : []).map((s) => plain(s, 160)).filter(Boolean).slice(0, 4);
    return steps.length && !steps.some((s) => UNFILLED.test(s)) ? { steps } : null;
  }
  if (data?.tipo !== 'comando') return null;

  const item = CATALOG.get(data.comando);
  if (!item) return null;
  const match = { ...base, intent: item.id, argv: [...item.argv], description: item.description };
  if (item.arg) {
    const { arg, ask } = buildArgument(item.arg, data.argumento, projectKey);
    if (ask) return { answer: ask };
    match.argv.push(arg);
    match.arg = arg;
  }
  return { match };
}

export const isAssistantEnabled = (cfg) => cfg.aiFallback !== false && listProviders(cfg).length > 0;

/** @returns {string} para mostrar na tela, na ordem de uso */
export const describeProviders = (cfg) => (isAssistantEnabled(cfg) ? listProviders(cfg).map((p) => p.label).join(', depois ') : 'desligada');

/**
 * @param {string} text - frase transcrita
 * @param {{ projectKey?: string, signal?: AbortSignal, cfg?: object, providers?: object[] }} [opts]
 * @returns {Promise<({ match: object }|{ tools: object[] }|{ answer: string }|{ error: string }) & { provider?: string }|null>} null se a IA não ajudou
 */
export async function interpretWithAI(text, { projectKey, signal, cfg = {}, providers = listProviders(cfg) } = {}) {
  const safe = sanitizeText(String(text).slice(0, MAX_TEXT)).text;
  const turns = cfg.aiMemory === false ? [] : recentTurns();
  const context = cfg.aiMemory === false ? null : contextHints();
  const ask = async (answerOnly, problem) => {
    const { text: raw, provider } = await askProviders(providers, buildAssistantPrompt(safe, { turns, answerOnly, context, problem }), { schema: SCHEMA, signal });
    // Nem todo servidor obedece a um esquema: o erro volta para o modelo, uma vez só
    const wrong = problem || answerOnly ? null : replyProblem(raw);
    if (wrong) return ask(false, wrong);
    return { reply: parseAssistantReply(raw, { projectKey }), provider };
  };

  try {
    let { reply, provider } = await ask(false);
    // O modelo leve às vezes manda pesquisar o que ele mesmo sabe explicar.
    if (reply?.match?.intent === 'web-search' && wantsExplanation(safe)) {
      const again = await ask(true).catch(() => null);
      if (again?.reply?.answer) ({ reply, provider } = again);
    }
    if (!reply) return null;
    rememberTurn({ voce: safe, jarvis: reply.answer ?? (reply.tools ? JSON.stringify(reply.tools) : null) ?? (reply.steps ? `[${reply.steps.join('; ')}]` : null) ?? `[${reply.match.description}${reply.match.arg ? `: ${reply.match.arg}` : ''}]` });
    return { ...reply, provider };
  } catch (err) {
    if (signal?.aborted) return null;
    if (err.quota) return { answer: 'O limite de uso da IA acabou por enquanto. Os comandos prontos continuam funcionando.' };
    return { error: err.message };
  }
}
