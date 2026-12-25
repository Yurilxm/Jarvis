import path from 'node:path';
import { askAI } from '../ai/client.js';
import { buildProjectBrief, describeKinds } from '../ai/project-brief.js';
import { buildUxPrompt } from '../ai/project-prompts.js';
import {
  printBanner, printBox, info, error, dim, blank, spinner,
} from '../ui.js';

const MAX_TOTAL_CHARS = 90000;

export async function runUX() {
  printBanner();
  info('Analisando a experiência de uso...\n');

  const rootDir = process.cwd();
  const projectName = path.basename(rootDir);
  let brief = buildProjectBrief(rootDir, { only: 'interface', maxChars: MAX_TOTAL_CHARS });
  // O package.json entra sempre; sozinho, ele não é uma tela
  const screens = brief.seen.some((f) => !/(^|\/)package\.json( \(parte\))?$/.test(f));
  if (!screens) brief = buildProjectBrief(rootDir, { maxChars: MAX_TOTAL_CHARS });
  if (!brief.seen.length) {
    error('Não encontrei código para analisar neste projeto.');
    process.exitCode = 1;
    return;
  }
  dim(`  Tipo: ${describeKinds(brief.kinds)}.${screens ? '' : ' Sem telas: avalio o uso pelo terminal, pela API e pelas mensagens.'}`);
  dim(`  ${brief.seen.length} arquivo(s) lidos${brief.unseen.length ? `, ${brief.unseen.length} fora por tamanho` : ''}.`);

  const prompt = buildUxPrompt(brief, { screens });

  const spin = spinner('Consultando a IA...');
  spin.start();
  
  try {
    const analysis = await askAI(prompt);
    spin.succeed('Análise concluída!');
    blank();
    printBox(analysis, { title: `🎨 análise de UX: ${projectName}`, borderColor: 'cyan' });
    blank();
    dim('Esta é uma análise somente-leitura. Nenhuma alteração foi feita no código.');
  } catch (err) {
    spin.fail('Erro ao comunicar com a IA');
    error(err.message);
    process.exitCode = 1;
  }
}
