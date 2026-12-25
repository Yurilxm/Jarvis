import { isGitRepo, getGitStatus } from '../git/status.js';
import { getSafeDiff } from '../git/diff.js';
import { sanitizeDiff, filterSensitiveFiles } from '../commit/sanitize.js';
import { buildProjectBrief, describeKinds } from '../ai/project-brief.js';
import { readmeHints } from '../ai/project-prompts.js';
import { runGit } from '../workspace/git-info.js';
import { buildDocsPrompt, lostHeadings, unwrapDocument } from './promptBuilder.js';
import { askAI } from '../ai/client.js';
import { confirm, input } from '@inquirer/prompts';
import fs from 'node:fs';
import path from 'node:path';
import {
  printBanner,
  printBox,
  printFileList,
  info,
  success,
  warn,
  error,
  dim,
  blank,
  section,
  spinner,
  chalk,
  accent,
} from '../ui.js';

const MAX_DIFF_SIZE = 40000;
const MAX_CONTEXT_CHARS = 90000;
const MAX_COMMITS = 80;

/** Commits desde a última versão: o changelog não depende só do que está sem commit. */
async function recentCommits(root) {
  const git = (args) => runGit(root, args).then((s) => s.trim(), () => '');
  const tag = await git(['describe', '--tags', '--abbrev=0']);
  const log = await git(['log', `-${MAX_COMMITS}`, '--no-merges', '--date=short', '--format=%h %ad %s', ...(tag ? [`${tag}..HEAD`] : [])]);
  return log && `${tag ? `Desde a versão ${tag}` : `Últimos ${MAX_COMMITS}, no máximo`}:\n${sanitizeDiff(log).sanitized}`;
}

/**
 * Fluxo de geração de documentação.
 * @param {string} docType - 'readme' ou 'changelog'
 */
export async function runDocsFlow(docType = 'readme') {
  printBanner();

  if (!isGitRepo()) {
    error('Este diretório não é um repositório Git.');
    process.exitCode = 1;
    return;
  }

  const outputFile = docType === 'changelog' ? 'CHANGELOG.md' : 'README.md';
  const outputPath = path.join(process.cwd(), outputFile);

  const status = getGitStatus();
  const allFiles = [...status.staged, ...status.modified, ...status.untracked];
  const uniqueFiles = [...new Set(allFiles)];

  let diffToUse = '';
  let projectContext = '';

  const commits = await recentCommits(process.cwd());
  if (docType === 'changelog' && uniqueFiles.length === 0 && !commits) {
    info('Nenhuma alteração detectada. Changelog não será atualizado.');
    return;
  }

  if (uniqueFiles.length > 0) {
    const { safe } = filterSensitiveFiles(uniqueFiles);
    const safeUntracked = status.untracked.filter((f) => safe.includes(f));
    const safeTracked = safe.filter((f) => !safeUntracked.includes(f));
    const { sanitized } = sanitizeDiff(safe.length ? getSafeDiff({ tracked: safeTracked, untracked: safeUntracked }) : '');
    diffToUse = sanitized.substring(0, MAX_DIFF_SIZE);
  }

  // O README descreve o projeto todo, então o código vai mesmo quando há alterações.
  if (docType === 'readme') {
    info('Lendo o projeto...');
    const brief = buildProjectBrief(process.cwd(), { maxChars: MAX_CONTEXT_CHARS, perFile: 7000, numbers: false });
    const hints = readmeHints(brief.kinds);
    dim(`  Tipo: ${describeKinds(brief.kinds)}.`);
    projectContext = `Projeto: ${brief.name}\nTipo: ${describeKinds(brief.kinds)}\n${hints ? `O README deste tipo de projeto costuma explicar, só quando o código mostra:\n${hints}\n` : ''}Arquivos de teste: ${brief.tests}\n\n## Regras do projeto\n${brief.guidelines || 'nenhuma'}\n\n## Arquivos\n${brief.tree}\n\n## Código principal\n${brief.code}`;
  }

  // Se o arquivo já existe, incluir conteúdo atual no prompt para atualização
  let existingContent = '';
  if (fs.existsSync(outputPath)) {
    existingContent = sanitizeDiff(fs.readFileSync(outputPath, 'utf-8').replace(/\r\n?/g, '\n')).sanitized;
  }

  const prompt = buildDocsPrompt(diffToUse, docType, existingContent, projectContext, { commits, today: new Date().toLocaleDateString('pt-BR') });

  // Gerar proposta
  let docContent;
  const gen = spinner(`Gerando ${outputFile}...`);
  gen.start();
  try {
    docContent = unwrapDocument(await askAI(prompt));
    gen.succeed('Documentação gerada.');
  } catch (err) {
    gen.fail('Erro ao comunicar com a IA');
    error(err.message);
    process.exitCode = 1;
    return;
  }

  // Loop de aprovação (igual ao commit)
  while (true) {
    blank();
    if (existingContent && existingContent !== docContent) {
      section(`Alterações em ${outputFile}:`);
      const existingLines = existingContent.split('\n');
      const newLines = docContent.split('\n');
      const maxLen = Math.max(existingLines.length, newLines.length);

      let addedCount = 0;
      let removedCount = 0;

      for (let i = 0; i < maxLen; i++) {
        // Garante que linhas ausentes sejam tratadas como string vazia
        const oldLine = existingLines[i] ?? '';
        const newLine = newLines[i] ?? '';

        if (oldLine === newLine) {
          if (i < 3 || i > maxLen - 4) {
            if (oldLine !== '') {
              console.log(dim(`  ${oldLine}`));
            }
          } else if (i === 3 && maxLen > 8) {
            console.log(dim('  ...'));
          }
        } else {
          if (oldLine !== '') {
            console.log(chalk.red(`- ${oldLine}`));
            removedCount++;
          }
          if (newLine !== '') {
            console.log(chalk.green(`+ ${newLine}`));
            addedCount++;
          }
        }
      }

      blank();
      info(`${chalk.green(`+${addedCount} adições`)}  ${chalk.red(`-${removedCount} remoções`)}`);
      blank();
    } else {
      printBox(docContent, { title: `novo: ${outputFile}`, borderColor: 'green' });
    }

    const lost = lostHeadings(existingContent, docContent);
    if (lost.length) warn(`Seções do documento atual que não aparecem na versão nova: ${lost.slice(0, 12).join('; ')}`);
    if (docContent.includes('[REMOVIDO - CONTEÚDO SENSÍVEL]')) warn('A versão nova traz a marca de conteúdo removido. Confira antes de salvar.');

    const action = await input({
      message: 'O que deseja fazer? (a)provar e salvar / (e)ditar / (g)erar novamente / (c)ancelar',
      validate: (value) => {
        const v = value.toLowerCase();
        if (['a', 'e', 'g', 'c'].includes(v)) return true;
        return 'Digite a, e, g ou c';
      }
    });

    const choice = action.toLowerCase();

    if (choice === 'c') {
      info('Geração cancelada.');
      return;
    }

    if (choice === 'a') {
      break;
    }

    if (choice === 'e') {
      docContent = await input({
        message: 'Edite o conteúdo:',
        default: docContent,
      });
      break;
    }

    if (choice === 'g') {
      const regen = spinner('Gerando novamente...');
      regen.start();
      try {
        docContent = unwrapDocument(await askAI(prompt));
        regen.succeed('Nova versão gerada.');
      } catch (err) {
        regen.fail('Erro');
        error(err.message);
        process.exitCode = 1;
        return;
      }
    }
  }

  // Verificar se arquivo já existe
  if (fs.existsSync(outputPath)) {
    const overwrite = await confirm({
      message: `${outputFile} já existe. Sobrescrever?`,
      default: false,
    });

    if (!overwrite) {
      info('Salvamento cancelado.');
      return;
    }
  }

  // Salvar
  try {
    fs.writeFileSync(outputPath, docContent, 'utf-8');
    success(`${outputFile} salvo com sucesso!`);
    dim(`Caminho: ${outputPath}`);
  } catch (err) {
    error(`Erro ao salvar arquivo: ${err.message}`);
    process.exitCode = 1;
    return;
  }
}