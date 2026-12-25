import path from 'node:path';
import { askAI } from '../ai/client.js';
import { buildProjectBrief, describeKinds } from '../ai/project-brief.js';
import { buildCheckPrompt } from '../ai/project-prompts.js';
import { checkDependencies, checkProject } from '../audit.js';
import { scanSecrets } from '../audit/secrets.js';
import { sanitizeDiff } from '../commit/sanitize.js';
import { printBanner, printBox, info, warn, error, dim, blank, spinner } from '../ui.js';

/**
 * Achata a saída JSON do secretlint: um item por segredo encontrado.
 * O conteúdo do arquivo (sourceContent) é descartado de propósito.
 * @param {string} raw
 * @returns {{ filePath: string, line: number|null, message: string, ruleId: string }[]}
 */
export function parseSecretlintOutput(raw) {
  const files = JSON.parse(raw);
  return files.flatMap((file) => (file.messages || []).map((m) => ({
    filePath: file.filePath,
    line: m.loc?.start?.line ?? null,
    message: m.messageId || 'segredo detectado',
    ruleId: String(m.ruleId || '').split('/').pop(),
  })));
}

const text = (items) => items.map((i) => `- [${{ erro: 'problema', atencao: 'atenção', info: 'saiba', ok: 'certo' }[i.nivel]}] ${i.titulo}${i.detalhe ? `\n  ${i.detalhe.replace(/\n/g, '\n  ')}` : ''}`).join('\n');

/** @param {{ noAi?: boolean, onlySecrets?: boolean }} [opts] - noAi: não manda os achados à IA; onlySecrets: a auditoria já conferiu o resto */
export async function runCheck({ noAi = false, onlySecrets = false } = {}) {
  printBanner();
  info('Executando verificações de segurança...\n');
  const cwd = process.cwd();
  const found = [];
  const step = async (title, waiting, check) => {
    const spin = spinner(waiting);
    spin.start();
    try {
      const items = await check({ cwd });
      const bad = items.filter((i) => i.nivel === 'erro' || i.nivel === 'atencao');
      if (bad.length) spin.warn(bad.map((i) => i.titulo).join('; ')); else spin.succeed(items.map((i) => i.titulo).join('; ') || 'Nada a verificar.');
      found.push(`### ${title}\n${text(items)}`);
    } catch (err) {
      spin.fail(`Não consegui verificar: ${title.toLowerCase()}.`);
      found.push(`### ${title}\nNão foi verificado: ${err.message}`);
    }
  };
  if (!onlySecrets) await step('Dependências', 'Conferindo as dependências...', checkDependencies);

  const spinSecret = spinner('Procurando senhas e chaves no código...');
  spinSecret.start();
  try {
    const secrets = parseSecretlintOutput(await scanSecrets(cwd));
    if (secrets.length > 0) {
      found.push(`### Senhas e chaves no código\n${secrets.map((f) => `- ${path.relative(cwd, f.filePath)}${f.line ? `:${f.line}` : ''}: ${f.message} (regra: ${f.ruleId})`).join('\n')}`);
      spinSecret.warn(`${secrets.length} segredos ou chaves expostas encontrados.`);
    } else {
      spinSecret.succeed('Nenhum segredo ou chave exposta encontrada.');
      found.push('### Senhas e chaves no código\nNenhuma encontrada nos arquivos que vão para o Git.');
    }
  } catch (err) {
    spinSecret.fail('Não consegui procurar senhas no código.');
    found.push(`### Senhas e chaves no código\nNão foi verificado: ${err.message}`);
    process.exitCode = 1;
  }
  if (!onlySecrets) await step('Git e configuração', 'Conferindo o Git e a configuração...', checkProject);

  // Os achados aparecem mesmo que a IA esteja fora do ar.
  const findings = found.join('\n\n');
  blank();
  printBox(findings, { title: 'achados', borderColor: 'yellow' });
  if (noAi) {
    info('Checagem automática concluída, sem IA. Ela não substitui uma auditoria.');
    return;
  }

  const brief = buildProjectBrief(cwd, { only: 'nenhum' });
  dim(`  Tipo: ${describeKinds(brief.kinds)}.`);
  const spinAI = spinner('Consultando a IA para explicar os resultados...');
  spinAI.start();
  try {
    const analysis = await askAI(buildCheckPrompt(sanitizeDiff(findings).sanitized, brief));
    spinAI.succeed('Análise concluída!');
    blank();
    printBox(analysis, { title: '🔒 Resultados da Verificação de Segurança', borderColor: 'cyan' });
    blank();
    warn('Esta análise usa ferramentas automáticas e IA. Ela não substitui uma auditoria profissional, principalmente em projetos com pagamentos ou dados de clientes.');
    blank();
  } catch (err) {
    spinAI.fail('Erro ao comunicar com a IA');
    error(err.message);
    process.exitCode = 1;
  }
}
