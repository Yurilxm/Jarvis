import { isGitRepo, getGitStatus } from '../git/status.js';
import { getSafeDiff } from '../git/diff.js';
import { sanitizeDiff, filterSensitiveFiles } from '../commit/sanitize.js';
import { buildProjectBrief } from '../ai/project-brief.js';
import { buildProjectReviewPrompt, buildReviewPrompt, fitDiff } from './promptBuilder.js';
import { askAI } from '../ai/client.js';
import {
  printBanner,
  printBox,
  printFileList,
  info,
  warn,
  error,
  dim,
  blank,
  section,
  spinner,
} from '../ui.js';

const MAX_DIFF_SIZE = 80000;

async function ask(prompt, waiting) {
  const spin = spinner(waiting);
  spin.start();
  try {
    const review = await askAI(prompt);
    spin.succeed('Revisão concluída!');
    blank();
    printBox(review, { title: 'revisão de código', borderColor: 'cyan' });
    blank();
    dim('Esta é uma análise somente-leitura. Nenhuma alteração foi feita no código.');
    return true;
  } catch (err) {
    spin.fail('Erro ao comunicar com a IA');
    error(err.message);
    process.exitCode = 1;
    return false;
  }
}

/** `jarvis review projeto`: avalia o projeto inteiro, com ou sem alterações. */
export async function runProjectReview(root = process.cwd()) {
  printBanner();
  info('Lendo o projeto...');
  const brief = buildProjectBrief(root);
  if (!brief.seen.length) {
    error('Não encontrei código para revisar nesta pasta.');
    process.exitCode = 1;
    return;
  }
  section(`Revisando ${brief.name}: ${brief.seen.length} arquivo(s)`);
  if (brief.unseen.length) warn(`${brief.unseen.length} arquivo(s) não couberam e ficaram de fora. Os de maior risco foram lidos primeiro.`);
  if (brief.removed) warn('Conteúdo sensível removido antes do envio à IA.');
  if (await ask(buildProjectReviewPrompt(brief), 'Avaliando o projeto com IA...')) dim('A IA pode errar: confira cada ponto antes de mudar o código.');
  blank();
}

/**
 * Fluxo de revisão de código.
 * @param {string} scope - 'all' ou 'staged'
 */
export async function runReviewFlow(scope = 'all') {
  printBanner();

  if (!isGitRepo()) {
    error('Este diretório não é um repositório Git.');
    dim('Execute o Jarvis dentro de um projeto com git.');
    process.exitCode = 1;
    return;
  }

  const status = getGitStatus();
  const files = scope === 'staged'
    ? [...status.staged]
    : [...status.staged, ...status.modified, ...status.deleted, ...status.untracked];

  const uniqueFiles = [...new Set(files)];

  if (uniqueFiles.length === 0) {
    info('Nenhuma alteração detectada para revisar.');
    dim('Para avaliar o projeto inteiro: jarvis review projeto');
    return;
  }

  const { safe, blocked, ignoreSource } = filterSensitiveFiles(uniqueFiles);

  if (blocked.length > 0) {
    warn(`Arquivos ignorados (${ignoreSource}):`);
    printFileList(blocked, { bullet: '!', color: 'yellow' });
  }

  if (safe.length === 0) {
    info('Todos os arquivos alterados estão na lista de ignore.');
    return;
  }

  section(`Revisando ${safe.length} arquivo(s)`);
  printFileList(safe);

  const safeSet = new Set(safe);
  const safeUntracked = status.untracked.filter((f) => safeSet.has(f));
  const safeTracked = safe.filter((f) => !safeUntracked.includes(f));

  const rawDiff = getSafeDiff({ tracked: safeTracked, untracked: safeUntracked });
  const { sanitized, warnings } = sanitizeDiff(rawDiff);

  if (warnings.length > 0) {
    warn('Conteúdo sensível removido do diff antes do envio à IA.');
  }

  if (!sanitized.trim()) {
    info('Nenhum conteúdo relevante no diff para revisar.');
    return;
  }

  const { text, left } = fitDiff(sanitized, MAX_DIFF_SIZE);
  if (left.length > 0) {
    warn(`O diff é grande demais. Ficaram de fora ou cortados: ${left.join(', ')}`);
    blank();
  }

  // Stack e regras do projeto; o código já vai no diff
  const brief = buildProjectBrief(process.cwd(), { only: 'nenhum' });
  if (await ask(buildReviewPrompt(text, { brief, left }), 'Analisando alterações com IA...')) {
    dim('Use jarvis commit para commitar as alterações quando estiver pronto.');
  }
  blank();
}
