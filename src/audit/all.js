import { runAudit } from '../audit.js';
import { listWorkspace } from '../workspace/projects.js';

/** Todos os projetos de uma vez, sem rodar os testes deles: seriam muitos minutos com a máquina no limite. */
const AT_ONCE = 3;
const WEIGHT = { erro: 100, atencao: 1 };

/** @returns {Promise<{ name: string, itens: object[], peso: number }[]>} do que mais precisa de atenção para o que menos precisa */
export async function auditAll({ projects = listWorkspace(), audit = runAudit, onDone = () => {} } = {}) {
  const queue = [...projects];
  const results = [];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (queue.length) {
      const p = queue.shift();
      const itens = await audit({ cwd: p.path, quick: true }).then((r) => r.grupos.flatMap((g) => g.itens), (err) => [{ nivel: 'erro', titulo: `Não consegui verificar: ${err.message}` }]);
      results.push({ name: p.name, itens: itens.filter((i) => WEIGHT[i.nivel]), peso: itens.reduce((n, i) => n + (WEIGHT[i.nivel] ?? 0), 0) });
      onDone(results.length, projects.length);
    }
  }));
  return results.sort((a, b) => b.peso - a.peso || a.name.localeCompare(b.name));
}

export function allSummary(results) {
  const bad = results.filter((r) => r.itens.some((i) => i.nivel === 'erro'));
  const warn = results.filter((r) => r.itens.length && !bad.includes(r));
  const clean = results.length - bad.length - warn.length;
  if (!results.length) return 'Não achei projetos na sua pasta.';
  const names = bad.slice(0, 4).map((r) => r.name).join(', ');
  return `Conferi ${results.length} projetos. ${bad.length ? `${bad.length} com problema: ${names}${bad.length > 4 ? ` e mais ${bad.length - 4}` : ''}` : 'Nenhum com problema grave'}. ${warn.length} só com pontos de atenção e ${clean} sem nada a corrigir.`;
}
