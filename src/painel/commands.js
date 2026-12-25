import { COMMAND_CATALOG, commandHelp } from '../commands/menu.js';

/** Só consultam: rodam direto e o resultado aparece na conversa. */
const READ_ONLY = new Set(['status', 'branch-list', 'today', 'scan', 'pr-list', 'jira-list', 'jira-list-mine', 'jira-resumo', 'history', 'profile-show', 'checkup', 'auditoria', 'auditoria-todos', 'workspace', 'ia', 'celular', 'email-clean', 'email-quarentena', 'voz-status']);
/** Não fazem sentido a partir do próprio painel. */
const COPY_ONLY = new Set(['painel', 'voz', 'voz-pausar', 'voz-voltar']);

const modeOf = (e) => (e.needsArg || COPY_ONLY.has(e.id) ? 'copiar' : READ_ONLY.has(e.id) ? 'consulta' : 'janela');

/** Catálogo para a página: os mesmos comandos do menu do terminal. */
export const listCommands = () => COMMAND_CATALOG.map((e) => ({ id: e.id, secao: e.section, modo: modeOf(e), palavras: e.keywords.join(' '), ...commandHelp(e) }));

/** O navegador manda só o id. @returns {{ argv: string[], titulo: string, janela: boolean }|null} */
export function resolveCommand(id) {
  const entry = COMMAND_CATALOG.find((e) => e.id === id);
  const mode = entry && modeOf(entry);
  return !entry || mode === 'copiar' ? null : { argv: [...entry.argv], titulo: entry.label, janela: mode === 'janela' };
}
