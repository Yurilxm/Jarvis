/**
 * Resumos de fala por intent.
 *
 * O TTS não lê a saída crua do comando. summarizeForSpeech devolve uma frase
 * curta ou null; describeResult garante que TODO comando termine com alguma
 * resposta falada, inclusive em erro, cancelamento e tempo esgotado.
 *
 * As linhas vêm da saída do processo filho (ver runner.js).
 */

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

/**
 * Achata linhas com \n embutido e remove ANSI, molduras e espaços. Mantém os
 * acentos: o texto vai para a fala.
 *
 * @param {string[]} lines
 * @returns {string[]}
 */
export function flatten(lines) {
  if (!Array.isArray(lines)) return [];
  return lines
    .flatMap((l) => String(l).split(/\r?\n/))
    .map((l) => l
      .replace(/\x1b\[[0-9;]*m/g, '')
      .replace(/[\u2500-\u257F]/g, ' ')
      .replace(/^[\s✔√ℹ⚠‼▸]+/, '')
      .trim())
    .filter(Boolean);
}

const JIRA_LINE = /^([A-Z][A-Z0-9]+-\d+)\s+(.+)/;
const PR_LINE = /^#(\d+)\s+(?:—\s*)?(.+)/;

const matchAll = (lines, re) => lines.map((l) => l.match(re)).filter(Boolean);
const has = (lines, re) => lines.some((l) => re.test(l));
const firstNumber = (lines, re) => {
  const m = matchAll(lines, re)[0];
  return m ? Number(m[1]) : null;
};
const field = (lines, re) => matchAll(lines, re)[0]?.[1].trim() ?? null;

function summarizeStatus(lines) {
  const branch = field(lines, /^Branch\s+(.+)/)?.replace(/\s*\(protegida\).*$/, '');
  if (!branch) return null;
  if (has(lines, /[áa]rvore de trabalho limpa/i)) return `Branch ${branch}. Árvore de trabalho limpa.`;
  const n = firstNumber(lines, /(\d+)\s+arquivo\(s\) com altera/i);
  return n === null
    ? `Branch ${branch}.`
    : `Branch ${branch}. ${plural(n, 'arquivo alterado', 'arquivos alterados')}.`;
}

function summarizeJiraList(lines, label, owner = 'Você tem') {
  const n = matchAll(lines, JIRA_LINE).length;
  const [one, many = one] = label.split('|');
  label = n > 1 ? many : one;
  return n === 0 ? `${owner === 'Você tem' ? 'Você não tem' : 'Não há'} nenhuma tarefa ${label}.` : `${owner} ${plural(n, 'tarefa', 'tarefas')} ${label}.`;
}

function summarizePrList(lines) {
  const n = matchAll(lines, PR_LINE).length;
  return n === 0 ? 'Nenhuma PR aberta.' : `Você tem ${plural(n, 'PR aberta', 'PRs abertas')}.`;
}

function summarizeToday(lines) {
  // O título da caixa traz o total; a caixa mostra só os primeiros.
  const issues = firstNumber(lines, /(\d+) issue\(s\) ativa/) ?? matchAll(lines, JIRA_LINE).length;
  const prs = firstNumber(lines, /(\d+) aberta\(s\)/) ?? matchAll(lines, PR_LINE).length;
  const parts = [];
  if (issues > 0) parts.push(`Você tem ${plural(issues, 'tarefa ativa', 'tarefas ativas')}`);
  if (prs > 0) parts.push(`${parts.length ? 'o' : 'O'} repositório tem ${plural(prs, 'PR aberta', 'PRs abertas')}`);

  const problems = [];
  if (has(lines, /Jira indispon[íi]vel/i)) problems.push('Não consegui consultar o Jira.');
  if (has(lines, /GitHub indispon[íi]vel/i)) {
    problems.push(has(lines, /GITHUB_TOKEN [ée] inv[áa]lido/i) ? 'O token do GitHub expirou.' : 'Não consegui consultar o GitHub.');
  }

  const main = parts.length
    ? `${parts.join(' e ')}.`
    : has(lines, /Nenhuma issue ativa/i) ? 'Você não tem tarefas ativas.'
      : problems.length ? '' : 'Resumo do dia pronto. Nada pendente.';
  return [main, ...problems].filter(Boolean).join(' ');
}

function summarizeJiraView(lines) {
  const title = field(lines, /^T[íi]tulo\s+(.+)/);
  const status = field(lines, /^Status\s+(.+)/);
  const assignee = field(lines, /^Respons[áa]vel\s+(.+)/);
  const key = matchAll(lines, /\b([A-Z][A-Z0-9]+-\d+)\b/)[0]?.[1];
  if (!title && !key) return null;

  const parts = [[key && `Task ${key}`, title].filter(Boolean).join(': ')];
  if (status) parts.push(`Status: ${status}`);
  if (assignee) parts.push(`Responsável: ${assignee}`);
  return parts.join('. ') + '.';
}

function summarizePrView(lines) {
  const title = field(lines, /^T[íi]tulo:\s+(.+)/);
  if (!title) return null;
  const number = field(lines, /PR #(\d+)/);
  const author = field(lines, /^Autor:\s+(.+)/);
  const state = field(lines, /^Estado:\s+(.+)/);
  const files = firstNumber(lines, /^Arquivos:\s+(\d+)/);
  return [
    `PR ${number ?? ''}: ${title}`.replace(/\s+:/, ':'),
    author && `de ${author}`,
    state && `${state}`,
    files !== null && plural(files, 'arquivo alterado', 'arquivos alterados'),
    has(lines, /CONFLITO/) && 'com conflito',
  ].filter(Boolean).join(', ') + '.';
}

function summarizePrDiff(rawLines) {
  const added = rawLines.filter((l) => /^\+(?!\+\+)/.test(l)).length;
  const removed = rawLines.filter((l) => /^-(?!--)/.test(l)).length;
  if (added + removed === 0) return 'O diff está vazio.';
  return `O diff tem ${plural(added, 'linha adicionada', 'linhas adicionadas')} e ${plural(removed, 'removida', 'removidas')}.`;
}

function summarizeJiraResumo(lines) {
  const total = firstNumber(lines, /(\d+)\s+tasks no projeto/i);
  if (total === null) return has(lines, /Nenhuma issue/i) ? 'Você não tem tasks.' : null;
  const byStatus = matchAll(lines, /^(?!Ultima)([^:]{2,40}): (\d+)$/)
    .slice(0, 4)
    .map((m) => `${m[2]} em ${m[1]}`);
  return `Você tem ${plural(total, 'task', 'tasks')} no total${byStatus.length ? ': ' + byStatus.join(', ') : ''}.`;
}

function summarizeJiraAction(lines, verb) {
  const re = new RegExp(`([A-Z][A-Z0-9]+-\\d+)\\s+${verb} com sucesso`, 'i');
  const key = matchAll(lines, re)[0]?.[1];
  if (key) return `Task ${key} ${verb}.`;
  return has(lines, new RegExp(`${verb} com sucesso`, 'i')) ? `Task ${verb}.` : null;
}

function summarizeScan(lines) {
  const n = firstNumber(lines, /(\d+)\s+projeto\(s\) encontrado/i)
    ?? lines.filter((l) => /[A-Z]:\\|\/(home|Users|opt|var)\//i.test(l)).length;
  if (has(lines, /Nenhum reposit[óo]rio Git/i)) return 'Nenhum projeto encontrado.';
  return n ? `${plural(n, 'projeto encontrado', 'projetos encontrados')}.` : null;
}

function summarizeCommit(lines) {
  const commit = has(lines, /Commit realizado com sucesso/i);
  const push = has(lines, /Push realizado com sucesso/i);
  if (commit && push) return 'Commit feito e enviado.';
  if (push) return 'Push enviado.';
  return commit ? 'Commit feito.' : null;
}

function summarizePull(lines) {
  if (has(lines, /Already up to date|j[áa] atualizado/i)) return 'Já estava atualizado.';
  const n = firstNumber(lines, /(\d+)\s+files?\s+changed/i);
  if (n !== null) return `Atualizado. ${plural(n, 'arquivo alterado', 'arquivos alterados')}.`;
  return has(lines, /Reposit[óo]rio atualizado/i) ? 'Repositório atualizado.' : null;
}

function summarizeHistory(lines) {
  if (has(lines, /Nenhum evento ainda/i)) return 'Nenhum evento no histórico.';
  const n = firstNumber(lines, /hist[óo]rico\s*[·-]\s*(\d+)\s+evento/i);
  if (n === null) return null;
  return n === 0 ? 'Nenhum evento no histórico.' : `${n === 1 ? '' : 'Últimos '}${plural(n, 'evento', 'eventos')} no histórico.`;
}

function summarizeHistorySync(lines) {
  const n = firstNumber(lines, /(\d+) commit\(s\) (?:adicionado|seriam)/i);
  if (n !== null) return `${plural(n, 'commit adicionado', 'commits adicionados')} ao histórico.`;
  return has(lines, /nada novo|Sem commits/i) ? 'O histórico já estava em dia.' : null;
}

function summarizeDocs(lines) {
  const file = field(lines, /([\w.-]+\.md)\s+salvo com sucesso/i);
  if (/changelog/i.test(file || '')) return 'Changelog atualizado.';
  if (/readme/i.test(file || '')) return 'Readme atualizado.';
  return has(lines, /salvo com sucesso/i) ? 'Documento atualizado.' : null;
}

function summarizeReview(lines) {
  if (has(lines, /Nenhuma altera[çc][ãa]o detectada/i)) return 'Não há alterações para revisar.';
  return has(lines, /revis[ãa]o (de c[óo]digo|conclu[íi]da)/i)
    ? 'Revisão concluída. Os detalhes estão na janela.'
    : null;
}

function summarizeUndo(lines) {
  if (has(lines, /commit desfeito|desfeito com sucesso/i)) return 'Commit desfeito.';
  return has(lines, /nenhum commit para desfazer|nada para desfazer/i) ? 'Não havia commit para desfazer.' : null;
}

function summarizeRelease(lines) {
  const version = field(lines, /(?:vers[ãa]o|tag)\s+v?(\d+\.\d+\.\d+)/i);
  if (version) return `Versão ${version} criada.`;
  return has(lines, /release criada|tag criada/i) ? 'Nova versão criada.' : null;
}

function summarizeCheck(lines) {
  const vulns = firstNumber(lines, /(\d+) vulnerabilidades encontradas/i);
  const secrets = firstNumber(lines, /(\d+) segredos/i);
  const parts = [];
  if (vulns) parts.push(plural(vulns, 'dependência vulnerável', 'dependências vulneráveis'));
  if (secrets) parts.push(plural(secrets, 'possível segredo exposto', 'possíveis segredos expostos'));
  if (parts.length) return `Atenção: encontrei ${parts.join(' e ')}. Os detalhes estão na janela.`;
  if (has(lines, /n[ãa]o p[ôo]de ser executado|Falha ao executar npm audit/i)) {
    return 'A verificação ficou incompleta: uma das ferramentas não rodou.';
  }
  return has(lines, /Nenhum segredo/i) ? 'Verificação concluída. Nenhum problema encontrado.' : null;
}

function summarizeBranchList(lines) {
  const branches = lines.filter((l) => /^[●○]/.test(l));
  if (branches.length === 0) return null;
  const current = branches.find((l) => l.startsWith('●'))?.replace(/^●\s*/, '').replace(/\s*\(protegida\)/, '');
  return `${current ? `Você está na ${current}. ` : ''}${plural(branches.length, 'branch local', 'branches locais')}.`;
}

function summarizeProfile(lines) {
  if (has(lines, /Nenhum perfil configurado/i)) return 'Nenhum perfil configurado.';
  const name = field(lines, /^Nome\s+(.+)/);
  return name ? `Perfil de ${name}.` : null;
}

function summarizeReport(lines) {
  if (has(lines, /Relat[óo]rio salvo em/i)) return 'Relatório pronto e salvo na pasta reports.';
  return has(lines, /Nenhum (commit|evento)/i) ? 'Não encontrei commits para o relatório.' : null;
}

function summarizeAddProject(lines) {
  const name = field(lines, /(?:J[áa] estava na lista|Projeto adicionado):\s*(.+)/i);
  if (!name) return null;
  return has(lines, /J[áa] estava/i) ? `${name} já estava na lista.` : `Projeto ${name} adicionado.`;
}

function summarizeContext(lines) {
  return has(lines, /CONTEXT\.md/i) ? 'Contexto do projeto gerado.' : null;
}

function summarizeEmail(lines) {
  if (has(lines, /não há não lidos/i)) return 'Você não tem e-mails não lidos.';
  const unread = firstNumber(lines, /analisados? de (\d+) não lidos/i);
  const important = firstNumber(lines, /Classifica[çc][ãa]o: (\d+) importantes/i);
  if (unread !== null) {
    return `Você tem ${plural(unread, 'e-mail não lido', 'e-mails não lidos')}.` +
      (important === null ? '' : important === 0 ? ' Nenhum parece importante.' : ` ${plural(important, 'parece importante', 'parecem importantes')}.`);
  }
  const n = firstNumber(lines, /(\d+) e-mails? analisados?/i);
  return n === null ? null : `${plural(n, 'e-mail analisado', 'e-mails analisados')}. Nada foi movido.`;
}

function summarizeVoiceStatus(lines) {
  const state = field(lines, /^Estado\s+(.+)/);
  return state ? `Escuta: ${state}.` : null;
}

const SUMMARIES = {
  status: summarizeStatus,
  today: summarizeToday,
  'jira-list': (l) => summarizeJiraList(l, 'ativa|ativas', 'O projeto tem'),
  'jira-list-mine': (l) => summarizeJiraList(l, 'ativa|ativas'),
  'jira-list-of': (l, _raw, argv) => summarizeJiraList(l, 'ativa|ativas', `${argv?.slice(3).join(' ') || 'Essa pessoa'} tem`),
  'jira-list-done': (l) => summarizeJiraList(l, 'concluída|concluídas'),
  'jira-list-all': (l) => summarizeJiraList(l, 'no total'),
  'jira-resumo': summarizeJiraResumo,
  'jira-view': summarizeJiraView,
  'jira-move': (l) => summarizeJiraAction(l, 'movida'),
  'jira-create': (l) => summarizeJiraAction(l, 'criada'),
  'jira-edit': (l) => summarizeJiraAction(l, 'atualizada'),
  'jira-delete': (l) => summarizeJiraAction(l, 'excluída'),
  'pr-list': summarizePrList,
  'pr-view': summarizePrView,
  'pr-diff': (_l, raw) => summarizePrDiff(raw),
  'pr-review': (l) => (has(l, /An[áa]lise da IA/i) ? 'Análise da PR concluída. Os detalhes estão na janela.' : null),
  scan: summarizeScan,
  commit: summarizeCommit,
  pull: summarizePull,
  history: summarizeHistory,
  'history-sync': summarizeHistorySync,
  'docs-changelog': summarizeDocs,
  'docs-readme': summarizeDocs,
  review: summarizeReview,
  'review-staged': summarizeReview,
  'review-project': summarizeReview,
  undo: summarizeUndo,
  release: summarizeRelease,
  check: summarizeCheck,
  'branch-list': summarizeBranchList,
  'profile-show': summarizeProfile,
  report: summarizeReport,
  'report-since': summarizeReport,
  'add-project': summarizeAddProject,
  context: summarizeContext,
  'email-clean': summarizeEmail,
  painel: () => 'Abri o painel.',
  'abrir-tudo': (lines) => field(lines, /Resumo: (.+)/),
  workspace: (lines) => field(lines, /Resumo: (.+)/),
  'auditoria-todos': (lines) => field(lines, /Resumo: (.+)/),
  'pull-todos': (lines) => field(lines, /Resumo: (.+)/),
  auditoria: (lines) => field(lines, /Resumo: (.+)/),
  checkup: (lines) => field(lines, /Resumo: (.+)/),
  'voice-status': summarizeVoiceStatus,
};

/**
 * Resumo curto para falar, ou null se a saída não tiver o que o resumo procura.
 *
 * @param {string|undefined} intent
 * @param {string[]} argv
 * @param {string[]} lines
 * @returns {string|null}
 */
export function summarizeForSpeech(intent, argv, lines) {
  const clean = flatten(lines);
  const summarize = SUMMARIES[intent];
  if (clean.length === 0 || !summarize) return null;
  return summarize(clean, lines, argv);
}

/**
 * Mensagem de erro falável: a última linha marcada com ✖, sem detalhes
 * técnicos entre parênteses.
 *
 * @param {string[]} lines
 * @returns {string|null}
 */
export function extractError(lines) {
  const errors = flatten(lines)
    .filter((l) => /^[✖×]/.test(l))
    .map((l) => l.replace(/^[✖×]\s*/, '').replace(/\s*\([^)]*\)/g, '').trim())
    .filter(Boolean);
  return errors.pop() ?? null;
}

const withPeriod = (s) => (/[.!?]$/.test(s) ? s : s + '.');

/**
 * Resposta falada de um comando executado. Nunca devolve vazio.
 *
 * @param {{ intent?: string, argv?: string[], description?: string }} match
 * @param {{ code: number|null, lines: string[], cancelled?: boolean, timedOut?: boolean, error?: Error|null }} result
 * @returns {{ ok: boolean, speech: string }}
 */
export function describeResult(match, result) {
  const { lines = [], code } = result;
  if (result.cancelled) return { ok: false, speech: 'Cancelado.' };
  if (result.timedOut) return { ok: false, speech: 'O comando demorou demais e foi interrompido.' };
  if (result.error) return { ok: false, speech: 'Não consegui iniciar o comando.' };

  const problem = extractError(lines);
  // `check` marca com ✖ uma ferramenta que falhou, mas ainda traz resultado.
  if (code !== 0 || (problem && match.intent !== 'check')) {
    return { ok: false, speech: problem ? `Não deu certo. ${withPeriod(problem)}` : 'O comando terminou com erro. Veja os detalhes na janela.' };
  }

  const summary = summarizeForSpeech(match.intent, match.argv, lines);
  if (summary) return { ok: true, speech: summary };

  const name = match.description?.replace(/\s*\(.*\)\s*$/, '') || 'Comando';
  return { ok: true, speech: `Pronto. ${withPeriod(name)}` };
}

/**
 * Itens de uma lista (issues ou PRs), para ler um a um quando a pessoa pede.
 *
 * @param {string[]} lines
 * @returns {string[]}
 */
export function extractListItems(lines) {
  const clean = flatten(lines);
  const issues = matchAll(clean, JIRA_LINE).map((m) => `${m[1]}: ${m[2]}`);
  if (issues.length > 0) return issues;
  return matchAll(clean, PR_LINE).map((m) => `PR ${m[1]}: ${m[2]}`);
}
