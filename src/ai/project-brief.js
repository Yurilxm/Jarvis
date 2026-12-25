import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { buildExclusion, sanitizeText } from '../contexto/sanitize.js';
import { walk } from '../contexto/walk.js';

/**
 * O que a IA precisa saber de um projeto para avaliar bem: a stack, as regras
 * escritas pelo dono, o que costuma dar errado naquela stack e o código mais
 * importante. Só leitura. Arquivos sensíveis ficam de fora e o texto é limpo.
 */

const MAX_FILE_BYTES = 200 * 1024;
const GUIDELINE_CHARS = 9000;
const CODE = /\.(js|mjs|cjs|jsx|ts|tsx|py|kt|kts|java|go|rs|rb|php|cs|swift|dart|sql|sh|ps1)$/i;
const MARKUP = /\.(html|css|scss|vue|svelte)$/i;
const SETUP = /(^|\/)(package\.json|requirements[\w-]*\.txt|pyproject\.toml|app\.json|eas\.json|Dockerfile|docker-compose\.ya?ml|build\.gradle(\.kts)?|AndroidManifest\.xml|\.env\.example|manage\.py)$|^\.github\/workflows\/[^/]+\.ya?ml$/i;
const GENERATED = /(^|\/)(migrations|staticfiles|media|generated|fixtures|assets)\/|(^|\/)marcas\.js$|\.min\.(js|css)$|(^|\/)(package-lock|yarn\.lock|pnpm-lock)|\.d\.ts$/i;
const TEST = /(^|\/)(tests?|__tests__|e2e|\w+Test)\/|[._-](test|spec)\.|(^|\/)tests?\w*\.py$|Test\.kt$/i;

/** Onde um erro custa mais caro vem primeiro. */
const RISK = [
  [/auth|login|senha|password|session|permiss|token|crypt|secur|seguranca|mfa/i, 9],
  [/pag(amento|ar)|payment|checkout|webhook|pedido|order|carrinho|cart|cupom/i, 9],
  [/(views|routes?|controllers?|api|server|service|repository|storage|sync|engine|settings|middleware)/i, 6],
  [/(models?|schema|store|context|hooks?|config|cli|main|app|index)/i, 4],
];

const CHECKLISTS = {
  geral: [
    'Dado apagado ou sobrescrito: falha de leitura tratada como lista vazia, gravação sobre arquivo ilegível, duas gravações ao mesmo tempo que perdem uma delas.',
    'Erro engolido: `catch` vazio, promessa sem tratamento, tela que diz "pronto" sem ter dado certo, serviço que afirma estar ativo e não está.',
    'Fluxo interrompido no meio (app fechado, queda de rede, toque duplo): dá para continuar? Algo é feito duas vezes?',
    'Limites: vazio, zero, um, muito grande, acentos, fuso e virada do dia.',
    'Entrada não confiável chegando a comando, SQL, HTML, caminho de arquivo ou URL.',
    'Segredo ou dado pessoal em código, log, URL, argumento de processo ou histórico do git.',
    'Texto da interface, README ou comentário que promete algo que o código não faz.',
    'Configuração que se perde: campo novo que não é gravado, valor antigo que não migra.',
    'Teste que passaria mesmo com o defeito; comportamento novo sem teste.',
  ],
  django: [
    'Preço, frete, desconto, status ou dono do registro vindo do navegador em vez de ser calculado e conferido no servidor.',
    'Consulta por ID sem filtrar pelo usuário (`get(id=...)` em vez de `get(id=..., usuario=request.user)`).',
    'Alteração por GET, `csrf_exempt` sem outra proteção, redirecionamento para URL recebida, `|safe` ou `mark_safe` com dado de cliente.',
    'Estoque, cupom e pagamento sem transação ou `select_for_update`; webhook sem assinatura ou que processa o mesmo aviso duas vezes.',
    'Limite de tentativas em login, código e envio de e-mail; IP lido atrás de proxy.',
    'Migração que quebra o código antigo durante o deploy ou que não dá para reverter; consultas N+1.',
    'Validadores de senha, `DEBUG`, cookies seguros e HSTS em produção.',
  ],
  mobile: [
    'Timer baseado em soma de intervalos em vez de horário absoluto; tela que apaga; app em segundo plano ou encerrado pelo sistema.',
    'Navegação: voltar do Android, telas empilhadas, efeito que dispara duas vezes, parâmetro de rota inválido.',
    'AsyncStorage/SecureStore: gravações concorrentes, JSON ilegível, estado diferente entre telas que ficam montadas.',
    'Permissão pedida sem uso; plugin ou módulo nativo que exige novo build; versões diferentes das que o SDK do Expo espera.',
    'Segredo dentro do app: tudo que vai no pacote pode ser lido. Regras de acesso do backend (RLS no Supabase) precisam valer sozinhas.',
    'Ícone adaptativo e splash cortados; área segura; leitor de tela; toque menor que 44 px.',
  ],
  android: [
    'Estado que se perde quando o processo morre ou a tela gira; Activity em ViewModel (vazamento).',
    'Serviço, receiver ou alarme que não volta após reinício, economia de bateria ou atualização do app.',
    'Restrições por versão: abrir tela em segundo plano, serviço em primeiro plano, permissões que o usuário revoga.',
    'Hora do aparelho usada como prova: mudar o relógio burla prazos.',
    'Caminhos que contornam a proteção: Recentes, notificação, divisão de tela, reabrir rápido, dados do app apagados.',
    'R8/ProGuard, assinatura do release, componentes exportados e backup automático de dados sensíveis.',
  ],
  node: [
    'Comando montado como texto em shell; caminho vindo de fora sem conferência; `process.exit` antes de terminar a gravação.',
    'Servidor local sem checar Host e Origin; porta aberta além de 127.0.0.1; pedido sem prazo.',
    'Diferenças entre Windows e Linux: separador de caminho, acentos, fim de linha, processo filho que fica vivo.',
  ],
  python: [
    '`except:` ou `except Exception` que esconde a falha; função que devolve `None` em erro e quem chama não confere.',
    'Arquivo aberto sem `with` ou sem `encoding`; caminho fixo do computador de quem escreveu; valor padrão mutável em função.',
    'Biblioteca usada que não está no requirements ou está sem versão; código que só roda na pasta certa.',
    '`subprocess` com `shell=True`, `eval`, `pickle` ou `yaml.load` com dado de fora; pedido de rede sem `timeout`.',
  ],
  automacao: [
    'Passo repetido depois de uma queda: mensagem, publicação, compra ou arquivo em dobro. O robô sabe até onde foi?',
    'Página ou API que mudou: o robô percebe que não achou o que esperava ou segue com dado vazio?',
    'Espera fixa em vez de esperar o elemento; navegador ou processo que fica aberto quando dá erro; laço sem limite de tentativas.',
    'Limite de uso do serviço, bloqueio e nova tentativa com intervalo crescente; sessão ou token que vence.',
    'Falha que ninguém fica sabendo: onde aparece, com que detalhe, e sem expor senha.',
    'Duas execuções ao mesmo tempo; horário agendado, fuso e computador que estava desligado.',
  ],
  api: [
    'Rota sem conferir quem está pedindo ou se o registro é dessa pessoa; CORS aberto junto com cookie.',
    'Entrada sem validação de tipo e tamanho; erro interno devolvido com detalhes; código 200 em caso de falha.',
    'Chamada bloqueante dentro de rota `async`; conexão de banco ou cliente HTTP criado a cada pedido e não fechado.',
    'Lista sem paginação, consulta dentro de laço, pedido externo sem prazo.',
  ],
  react: [
    'Efeito com dependência errada: dispara em laço, usa valor antigo ou não cancela a busca quando a tela sai.',
    'Resposta antiga que chega depois da nova; carregando, vazio e erro sem tela própria.',
    'Chave secreta em variável `VITE_`, `NEXT_PUBLIC_` ou `REACT_APP_`: tudo isso vai para o navegador.',
    'Rota protegida só na tela, sem conferência no servidor; `dangerouslySetInnerHTML` com dado de fora; token em `localStorage`.',
    '`key` por posição em lista que muda; estado duplicado que se desencontra.',
  ],
  dados: [
    'Dado de teste que vazou para o treino; divisão sem semente fixa; métrica que não serve para classes desiguais.',
    'Linha perdida em junção ou conversão sem ninguém perceber; nulo, duplicado e unidade trocada.',
    'Tratamento diferente entre treino e uso; modelo salvo sem versão das bibliotecas; arquivo inteiro na memória.',
  ],
  desktop: [
    'Tarefa longa na mesma linha da interface: a janela trava. Interface alterada por outra thread.',
    'Caminho que funciona no código e quebra no executável; gravação em pasta sem permissão; programa que fica aberto depois de fechar.',
  ],
  docker: [
    'Segredo dentro da imagem, em `ENV` ou em camada antiga; `.dockerignore` ausente; processo rodando como root.',
    'Dado que se perde ao recriar o contêiner; serviço que sobe antes do banco estar pronto; porta aberta para fora sem precisar; imagem `latest`.',
  ],
  go: ['Erro ignorado com `_`; goroutine que nunca termina; mapa compartilhado sem trava; `defer` em laço; pedido sem `context` ou prazo.'],
  java: ['Recurso sem `try-with-resources`; `Optional` ou nulo sem conferência; transação que não cobre tudo; consulta montada com texto.'],
  php: ['Consulta montada com texto em vez de parâmetro; saída sem escape; envio de arquivo sem conferir tipo e local; formulário sem proteção CSRF; sessão não renovada no login.'],
  dotnet: ['`async void`, `.Result` ou `.Wait()` que trava; `IDisposable` sem `using`; consulta do EF em laço; segredo em appsettings.json.'],
  rust: ['`unwrap` ou `expect` em caminho que recebe dado de fora; bloqueio dentro de código `async`; `unsafe` sem explicação.'],
  banco: ['Alteração que trava tabela grande; coluna obrigatória nova sem valor padrão; falta de índice no que é filtrado; permissão ampla demais ou RLS desligado.'],
  web: [
    'Cada ação mostra que começou, terminou ou falhou? Botão pode ser clicado duas vezes?',
    'Textos que quebram ou são cortados; tela estreita; contraste; foco visível; uso só pelo teclado; rótulo em campos e botões.',
    'Dado de terceiros inserido como HTML; imagem quebrada sem alternativa; layout que pula ao carregar.',
  ],
};
const LABELS = { geral: 'Em qualquer projeto', django: 'Django e loja virtual', mobile: 'React Native e Expo', android: 'Android nativo', node: 'Node.js', web: 'Interface web', python: 'Python', automacao: 'Robô ou rotina automática', api: 'API', react: 'React', dados: 'Dados e modelos', desktop: 'Programa de computador', docker: 'Docker', go: 'Go', java: 'Java', php: 'PHP', dotnet: '.NET', rust: 'Rust', banco: 'Banco de dados' };
export const describeKinds = (kinds) => kinds.filter((k) => k !== 'geral').map((k) => LABELS[k]).join(', ') || 'geral';

/** @returns {string[]} chaves de CHECKLISTS que valem para o projeto */
export function detectKinds(files, read) {
  const has = (re) => files.some((f) => re.test(f.path));
  const pkg = files.filter((f) => /(^|\/)package\.json$/.test(f.path)).slice(0, 4).map((f) => read(f.path)).join('\n');
  const mobile = /"(expo|react-native)"\s*:/.test(pkg);
  const django = has(/(^|\/)manage\.py$/);
  const python = files.filter((f) => /\.py$/.test(f.path) && !TEST.test(f.path));
  // As bibliotecas dizem o que o programa faz: lista de dependências e os imports de alguns arquivos
  const lists = files.filter((f) => /(^|\/)(requirements[\w.-]*\.txt|pyproject\.toml|Pipfile)$/.test(f.path)).slice(0, 4).map((f) => read(f.path));
  const imports = python.sort((a, b) => a.path.split('/').length - b.path.split('/').length || b.size - a.size).slice(0, 25).flatMap((f) => read(f.path).match(/^\s*(?:from|import)\s+[\w.]+/gm) ?? []);
  const uses = (names) => python.length > 0 && new RegExp(`(?:^|\\b)(?:${names})\\b`, 'im').test([...lists, ...imports].join('\n').replace(/\0/g, ''));
  return [
    'geral',
    ...(django ? ['django'] : []),
    // Um script solto em um projeto de outra linguagem não faz dele um projeto Python
    ...(!django && (python.length && (lists.length || python.some((f) => !f.path.includes('/')))) ? ['python'] : []),
    ...(uses('fastapi|flask|starlette|aiohttp\\.web|djangorestframework|rest_framework') || /"(express|fastify|koa|@nestjs\/core|hono)"\s*:/.test(pkg) ? ['api'] : []),
    ...(!django && uses('selenium|playwright|pyautogui|schedule|apscheduler|bs4|beautifulsoup4|scrapy|feedparser|telebot|python-telegram-bot|discord|tweepy|pywhatkit|moviepy|celery|prefect|airflow') ? ['automacao'] : []),
    ...(uses('scikit-learn|sklearn|tensorflow|torch|keras|xgboost|lightgbm|statsmodels|pyspark') || (!django && uses('pandas|polars')) ? ['dados'] : []),
    ...(uses('tkinter|customtkinter|PyQt[56]|PySide[26]|kivy|flet|wx') || /"electron"\s*:/.test(pkg) ? ['desktop'] : []),
    ...(mobile ? ['mobile'] : []),
    ...(!mobile && has(/(^|\/)AndroidManifest\.xml$/) ? ['android'] : []),
    ...(!mobile && /"react"\s*:/.test(pkg) ? ['react'] : []),
    ...(pkg && !mobile && (!/"(vite|next|react-scripts)"\s*:/.test(pkg) || /"bin"\s*:/.test(pkg)) ? ['node'] : []),
    ...(!mobile && has(/\.(html|jsx|tsx|vue|svelte)$/i) ? ['web'] : []),
    ...(has(/(^|\/)(Dockerfile|docker-compose[\w.-]*\.ya?ml|compose\.ya?ml)$/i) ? ['docker'] : []),
    ...(has(/\.go$/) ? ['go'] : []), ...(has(/\.rs$/) ? ['rust'] : []), ...(has(/\.php$/) ? ['php'] : []), ...(has(/\.cs$/) ? ['dotnet'] : []),
    ...(!mobile && !has(/AndroidManifest\.xml$/) && has(/\.java$/) ? ['java'] : []),
    ...(has(/\.sql$/) ? ['banco'] : []),
  ];
}

export const checklistText = (kinds, max = Infinity) => kinds.map((k) => `### ${LABELS[k]}\n${CHECKLISTS[k].slice(0, max).map((l) => `- ${l}`).join('\n')}`).join('\n\n');

function ignoredByGit(root) {
  try {
    return execFileSync('git', ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory'], { windowsHide: true, cwd: root, encoding: 'utf-8', maxBuffer: 20 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean);
  } catch {
    return [];
  }
}

/** Corta sem partir uma linha. */
export function clipLines(text, max) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, cut.lastIndexOf('\n') > 0 ? cut.lastIndexOf('\n') : max)}\n[cortado aqui]`;
}

const numbered = (text) => text.split('\n').map((l, i) => `${i + 1}| ${l}`).join('\n');
/** Versão antiga guardada ao lado: não é o que roda hoje. */
const OLD = /(^|\/)(backups?|bkp|old|antig[oa]s?|legacy|copia|deprecated)\/|(^|[/_.-])(backup|old|copia)[._-]?\w*\.\w+$/i;
const score = (p) => (OLD.test(p) ? -40 : 0) + RISK.reduce((s, [re, n]) => s + (re.test(p) ? n : 0), 0) - (TEST.test(p) ? 12 : 0) - p.split('/').length;

/**
 * @param {string} root
 * @param {{ maxChars?: number, perFile?: number, only?: 'codigo'|'interface'|'nenhum', numbers?: boolean }} [opts]
 * @returns {{ name: string, kinds: string[], tree: string, guidelines: string, code: string, seen: string[], unseen: string[], tests: number, removed: number }}
 */
export function buildProjectBrief(root, { maxChars = 120000, perFile = 16000, only = 'codigo', numbers = true } = {}) {
  const { files } = walk(root, { isExcluded: buildExclusion(root, ignoredByGit(root)) });
  let removed = 0;
  const read = (rel) => {
    try {
      const buf = fs.readFileSync(path.join(root, rel));
      const wide = buf[0] === 0xff && buf[1] === 0xfe; // UTF-16, do PowerShell antigo
      if (!wide && buf.includes(0)) return '';
      const clean = sanitizeText((wide ? buf.toString('utf16le').slice(1) : buf.toString('utf-8')).replace(/\r\n?/g, '\n'));
      removed += clean.removed;
      return clean.text;
    } catch {
      return '';
    }
  };

  const guidelines = files.filter((f) => /^(CLAUDE|AGENTS|CONTRIBUTING)\.md$/i.test(f.path) && f.size < MAX_FILE_BYTES)
    .map((f) => `#### ${f.path}\n${clipLines(read(f.path), GUIDELINE_CHARS)}`).join('\n\n');
  // O script ao lado do HTML faz parte da tela: sem ele, a IA diz que falta o que está lá
  const pages = files.filter((f) => /\.html?$/i.test(f.path) && !GENERATED.test(f.path)).map((f) => path.posix.dirname(f.path)).map((d) => (d === '.' ? '' : `${d}/`));
  const beside = (p) => /\.(js|mjs|ts)$/i.test(p) && !TEST.test(p) && pages.some((d) => (d ? p.startsWith(d) : !p.includes('/') || /^(js|scripts?|src)\//.test(p)));
  const wanted = files.filter((f) => f.size > 0 && f.size < MAX_FILE_BYTES && !GENERATED.test(f.path)
    && ((only === 'interface' ? /(^|\/)package\.json$/ : SETUP).test(f.path) || (only === 'interface' ? MARKUP.test(f.path) || /\.(jsx|tsx)$/i.test(f.path) || beside(f.path) || /(^|\/)(ui|screens?|components?|web|static|templates)\/.*\.(js|ts|kt)$/i.test(f.path) : CODE.test(f.path) || MARKUP.test(f.path))));
  const rank = (p) => (SETUP.test(p) ? 30 : 0) + (only === 'interface' && !TEST.test(p) ? 5 : 0) + (only === 'codigo' && MARKUP.test(p) ? -6 : 0) + score(p);
  const ordered = only === 'nenhum' ? [] : wanted.sort((a, b) => rank(b.path) - rank(a.path) || a.path.localeCompare(b.path));

  // Projeto pequeno vai inteiro: cortar um arquivo com espaço sobrando esconde justamente o principal
  if (ordered.reduce((n, f) => n + f.size * 1.2 + 200, 0) < maxChars) perFile = maxChars;
  const seen = [];
  const unseen = [];
  let code = '';
  for (const { path: rel } of ordered) {
    if (code.length > maxChars - 400) { unseen.push(rel); continue; }
    const text = read(rel);
    if (!text.trim()) continue;
    const room = Math.min(perFile, maxChars - code.length);
    const body = clipLines(numbers ? numbered(text) : text, room);
    code += `\n### ${rel}\n\`\`\`\n${body}\n\`\`\`\n`;
    seen.push(body.endsWith('[cortado aqui]') ? `${rel} (parte)` : rel);
  }
  const dirs = {};
  for (const f of files) { const d = path.posix.dirname(f.path); (dirs[d] ??= []).push(path.posix.basename(f.path)); }
  const tree = clipLines(Object.entries(dirs).map(([d, names]) => `${d}/: ${names.slice(0, 25).join(', ')}${names.length > 25 ? ` e mais ${names.length - 25}` : ''}`).join('\n'), 8000);
  return { name: path.basename(path.resolve(root)), kinds: detectKinds(files, read), tree, guidelines, code, seen, unseen, tests: files.filter((f) => TEST.test(f.path)).length, removed };
}
