import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { confirm } from '@inquirer/prompts';
import { GITHUB_TOKEN, GEMINI_API_KEY } from '../config/env.js';
import { dataPath } from '../config/paths.js';
import { copyToClipboard } from '../transcribe/clipboard.js';
import { generateContext, contextDir, buildGoalPrompt, DEFAULT_MAX_CHARS, DEFAULT_MAX_COMMITS } from '../contexto/index.js';
import { buildNarrativePrompt, renderNarrative } from '../contexto/ai.js';
import { sanitizeText } from '../contexto/sanitize.js';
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
  return {
    target: positionals[0] ?? '.',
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

/**
 * jarvis contexto [url|pasta] (alias: jarvis ctx)
 * @param {string[]} args
 */
export async function runContexto(args) {
  printBanner();
  const opts = parseContextArgs(args);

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
