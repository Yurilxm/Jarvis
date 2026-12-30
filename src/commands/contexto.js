import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { confirm } from '@inquirer/prompts';
import { GITHUB_TOKEN, GEMINI_API_KEY } from '../config/env.js';
import { dataPath } from '../config/paths.js';
import { copyToClipboard } from '../transcribe/clipboard.js';
import { generateContext, contextDir, identifyLocal, buildGoalPrompt, DEFAULT_MAX_CHARS, DEFAULT_MAX_COMMITS } from '../contexto/index.js';
import { buildNarrativePrompt, renderNarrative } from '../contexto/ai.js';
import { sanitizeText } from '../contexto/sanitize.js';
import { buildPackage, TASKS } from '../contexto/pacote.js';
import { looksLikeUrl } from '../contexto/url.js';
import { runGit } from '../workspace/git-info.js';
import { findProject, listWorkspace } from '../workspace/projects.js';
import { printBanner, spinner, success, info, warn, dim, blank } from '../ui.js';

const MIN_CHARS = 2000;

/** @param {string[]} args @returns {object} opções validadas */
export function parseContextArgs(args) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      'max-chars': { type: 'string' },
      'max-commits': { type: 'string' },
      out: { type: 'string' },
      copiar: { type: 'boolean' },
      'sem-ia': { type: 'boolean' },
      objetivo: { type: 'string' },
      'com-regras': { type: 'boolean' },
      pacote: { type: 'string' },
      'no-sync': { type: 'boolean' },
    },
  });
  if (positionals.length > 1) throw new Error('Informe uma URL ou pasta só. Caminhos com espaço vão entre aspas.');
  const number = (name, fallback, min, max) => {
    if (values[name] === undefined) return fallback;
    const n = Number(values[name]);
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`--${name} precisa ser um número entre ${min} e ${max}.`);
    return n;
  };
  if (values['com-regras'] && !values.objetivo) throw new Error('--com-regras precisa de --objetivo "texto".');
  if (values.pacote !== undefined) {
    if (!TASKS.includes(values.pacote)) throw new Error(`--pacote precisa ser ${TASKS.join(', ')}.`);
    const extra = ['com-regras', 'max-chars', 'max-commits'].find((o) => values[o] !== undefined);
    if (extra) throw new Error(`--${extra} não vale com --pacote, que já traz as regras e os próprios limites.`);
  }
  return {
    target: positionals[0] ?? '.',
    hasTarget: positionals.length > 0,
    pack: values.pacote ?? null,
    maxChars: number('max-chars', DEFAULT_MAX_CHARS, MIN_CHARS, 1000000),
    maxCommits: number('max-commits', DEFAULT_MAX_COMMITS, 1, 1000),
    out: values.out,
    copy: Boolean(values.copiar),
    noAi: Boolean(values['sem-ia']),
    goal: values.objetivo?.trim() || null,
    withRules: Boolean(values['com-regras']),
  };
}

/** Uma chamada de IA. Qualquer falha mantém o contexto determinístico. */
async function addNarrative(result, opts) {
  if (opts.noAi) return result.markdown;
  if (!GEMINI_API_KEY && !process.env.JARVIS_AI_BASE_URL) {
    dim('  Sem GEMINI_API_KEY: gerado só com os fatos detectados.');
    return result.markdown;
  }
  if (!result.isPublic) {
    // Nome de arquivos, commits e README sairiam da máquina.
    if (!process.stdin.isTTY) {
      dim('  Projeto local ou privado: a IA só é usada com a sua confirmação no terminal.');
      return result.markdown;
    }
    warn('Este projeto é local ou privado. A interpretação da IA envia o CONTEXT.md à IA configurada.');
    if (!(await confirm({ message: 'Enviar?', default: false }))) return result.markdown;
  }

  const spin = spinner('Pedindo a interpretação da IA...');
  spin.start();
  try {
    const { askAI } = await import('../ai/client.js');
    const section = renderNarrative(sanitizeText(await askAI(buildNarrativePrompt(result.markdown))).text);
    spin.succeed('Interpretação da IA adicionada.');
    return result.markdown + section;
  } catch (err) {
    spin.fail('A IA não respondeu. O contexto foi gerado só com os fatos.');
    dim('  ' + err.message);
    return result.markdown;
  }
}

/** Pasta ou nome de um projeto ("topx"). A pasta vale primeiro. @returns {Promise<string>} a raiz do projeto */
export async function resolveProject(target, { projects = listWorkspace, git = runGit } = {}) {
  if (looksLikeUrl(target)) throw new Error('--pacote funciona com projetos deste computador. Para um endereço, use jarvis contexto <url>.');
  let dir = path.resolve(target);
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) {
    const found = findProject(target, projects());
    if (found.length !== 1) throw new Error(found.length ? `Há mais de um projeto com esse nome: ${found.map((p) => p.name).join(', ')}.` : `Não achei a pasta nem o projeto "${target}". Veja a lista: jarvis workspace`);
    dir = found[0].path;
  }
  // Rodado de uma subpasta, o que interessa é o projeto inteiro
  try { return path.resolve((await git(dir, ['rev-parse', '--show-toplevel'])).trim() || dir); } catch { return dir; }
}

/** Monta o pacote para colar em qualquer IA. Não chama nenhuma. */
async function runPackage(opts) {
  // Projeto novo sem pasta: a do terminal é de outro projeto e não entra
  const root = opts.pack === 'criar' && !opts.hasTarget ? null : await resolveProject(opts.target);
  const { markdown, parts, notes, removed } = await buildPackage({ tipo: opts.pack, goal: opts.goal, root, name: root ? path.basename(root) : undefined });
  const folder = root ? contextDir(identifyLocal(root)) : dataPath('contexts', 'projeto-novo');
  const outFile = opts.out ? path.resolve(opts.out) : path.join(folder, `PACOTE-${opts.pack}.md`);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, markdown, 'utf-8');

  info(root ? `Projeto: ${root}` : 'Projeto novo, sem pasta');
  for (const p of parts) dim(`  ${p.titulo}: ${p.tamanho.toLocaleString('pt-BR')} caracteres`);
  for (const p of parts) if (p.cortado.length) warn(`${p.titulo} foi cortado. Faltou: ${p.cortado.join('; ')}`);
  notes.forEach((n) => info(n));
  if (!opts.goal) warn('Sem --objetivo: a IA vai perguntar o que fazer.');
  if (removed) warn('Trechos com aparência de segredo foram removidos do resultado.');
  success(`Pacote salvo em ${outFile} (${markdown.length.toLocaleString('pt-BR')} caracteres)`);
  if (opts.copy) {
    try {
      await copyToClipboard(markdown);
      success('Copiado para a área de transferência.');
    } catch (err) {
      warn(`Não consegui copiar: ${err.message}`);
      process.exitCode = 1;
    }
  } else info('Use --copiar para levar direto à área de transferência.');
  dim('  Nada foi enviado. Colar em uma IA envia esse texto a ela: leia antes.');
  blank();
}

/**
 * jarvis contexto [url|pasta] (alias: jarvis ctx)
 * @param {string[]} args
 */
export async function runContexto(args) {
  printBanner();
  const opts = parseContextArgs(args);
  if (opts.pack) return runPackage(opts);

  let rules;
  if (opts.withRules) {
    const file = dataPath('ai-rules.md');
    if (!fs.existsSync(file)) throw new Error(`Arquivo de regras não encontrado: ${file}`);
    rules = fs.readFileSync(file, 'utf-8');
  }

  const spin = spinner('Analisando o projeto...');
  spin.start();
  let result;
  try {
    result = await generateContext(opts.target, { ...opts, token: GITHUB_TOKEN });
  } catch (err) {
    spin.stop();
    throw err;
  }
  spin.succeed('Projeto analisado.');
  if (result.removed) warn('Trechos com aparência de segredo foram removidos do resultado.');

  const markdown = await addNarrative(result, opts);
  const outFile = opts.out ? path.resolve(opts.out) : path.join(contextDir(result), 'CONTEXT.md');
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, markdown, 'utf-8');
  success(`CONTEXT.md salvo em ${outFile}`);
  dim(`  ${markdown.length} caracteres`);

  let toCopy = markdown;
  if (opts.goal) {
    toCopy = buildGoalPrompt({ markdown, goal: opts.goal, rules });
    const promptFile = path.join(path.dirname(outFile), 'PROMPT.md');
    fs.writeFileSync(promptFile, toCopy, 'utf-8');
    success(`PROMPT.md salvo em ${promptFile}`);
  }

  if (opts.copy) {
    try {
      await copyToClipboard(toCopy);
      success('Copiado para a área de transferência.');
    } catch (err) {
      warn(`Não consegui copiar: ${err.message}`);
    }
  } else {
    info('Use --copiar para levar direto à área de transferência.');
  }
  blank();
}
