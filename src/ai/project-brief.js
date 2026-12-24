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
  web: [
    'Cada ação mostra que começou, terminou ou falhou? Botão pode ser clicado duas vezes?',
    'Textos que quebram ou são cortados; tela estreita; contraste; foco visível; uso só pelo teclado; rótulo em campos e botões.',
    'Dado de terceiros inserido como HTML; imagem quebrada sem alternativa; layout que pula ao carregar.',
  ],
};
const LABELS = { geral: 'Em qualquer projeto', django: 'Django e loja virtual', mobile: 'React Native e Expo', android: 'Android nativo', node: 'Node.js', web: 'Interface web' };

/** @returns {string[]} chaves de CHECKLISTS que valem para o projeto */
export function detectKinds(files, read) {
  const has = (re) => files.some((f) => re.test(f.path));
  const pkg = files.filter((f) => /(^|\/)package\.json$/.test(f.path)).slice(0, 4).map((f) => read(f.path)).join('\n');
  const mobile = /"(expo|react-native)"\s*:/.test(pkg);
  return [
    'geral',
    ...(has(/(^|\/)manage\.py$/) ? ['django'] : []),
    ...(mobile ? ['mobile'] : []),
    ...(!mobile && has(/(^|\/)AndroidManifest\.xml$/) ? ['android'] : []),
    ...(pkg && !mobile ? ['node'] : []),
    ...(!mobile && has(/\.(html|jsx|tsx|vue|svelte)$/i) ? ['web'] : []),
  ];
}

export const checklistText = (kinds) => kinds.map((k) => `### ${LABELS[k]}\n${CHECKLISTS[k].map((l) => `- ${l}`).join('\n')}`).join('\n\n');

function ignoredByGit(root) {
  try {
    return execFileSync('git', ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory'], { cwd: root, encoding: 'utf-8', maxBuffer: 20 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] }).split('\n').filter(Boolean);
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
const score = (p) => RISK.reduce((s, [re, n]) => s + (re.test(p) ? n : 0), 0) - (TEST.test(p) ? 12 : 0) - p.split('/').length;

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
      if (buf.includes(0)) return '';
      const clean = sanitizeText(buf.toString('utf-8').replace(/\r\n?/g, '\n'));
      removed += clean.removed;
      return clean.text;
    } catch {
      return '';
    }
  };

  const guidelines = files.filter((f) => /^(CLAUDE|AGENTS|CONTRIBUTING)\.md$/i.test(f.path) && f.size < MAX_FILE_BYTES)
    .map((f) => `#### ${f.path}\n${clipLines(read(f.path), GUIDELINE_CHARS)}`).join('\n\n');
  const wanted = files.filter((f) => f.size > 0 && f.size < MAX_FILE_BYTES && !GENERATED.test(f.path)
    && ((only === 'interface' ? /(^|\/)package\.json$/ : SETUP).test(f.path) || (only === 'interface' ? MARKUP.test(f.path) || /\.(jsx|tsx)$/i.test(f.path) || /(^|\/)(ui|screens?|components?|web|static|templates)\/.*\.(js|ts|kt)$/i.test(f.path) : CODE.test(f.path) || MARKUP.test(f.path))));
  const rank = (p) => (SETUP.test(p) ? 30 : 0) + (only === 'interface' && !TEST.test(p) ? 5 : 0) + (only === 'codigo' && MARKUP.test(p) ? -6 : 0) + score(p);
  const ordered = only === 'nenhum' ? [] : wanted.sort((a, b) => rank(b.path) - rank(a.path) || a.path.localeCompare(b.path));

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
