import { parseArgs } from 'node:util';
import { manageShortcuts } from '../painel/shortcut.js';
import { printBanner, info, success, dim, blank } from '../ui.js';

/** jarvis atalho [--remover] */
export function runAtalho(args) {
  printBanner();
  const { values } = parseArgs({ args, options: { remover: { type: 'boolean' }, 'no-sync': { type: 'boolean' } } });
  const files = manageShortcuts({ remove: values.remover });
  if (files.length === 0) info('Não havia atalho do Jarvis para remover.');
  for (const file of files) success(`${values.remover ? 'Removido' : 'Criado'}: ${file}`);
  if (!values.remover) dim('  Abre o painel com a voz e os avisos ligados. Para encerrar, use o botão no próprio painel.');
  blank();
}
