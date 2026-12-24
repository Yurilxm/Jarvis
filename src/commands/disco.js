import { diskReport } from '../pc/disk.js';
import { printBanner, info, dim, blank } from '../ui.js';

/** O que mais ocupa o disco. Só mede: nada é apagado. */
export async function runDisco() {
  printBanner();
  dim('  Medindo as pastas. Leva alguns segundos.');
  const { linhas } = await diskReport();
  for (const line of linhas) info(line);
  blank();
}
