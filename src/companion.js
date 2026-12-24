/**
 * Gancho para o aplicativo do celular. Define só O QUE ele poderá consultar;
 * não abre porta nem envia nada. Ver docs/celular.md.
 *
 * O resumo leva contagens, sem assunto, remetente nem título de tarefa: pode
 * aparecer em uma tela bloqueada.
 */
export const COMPANION_VERSION = 1;

/** Tudo o que o celular pode pedir na primeira etapa. Nenhum altera algo. */
export const COMPANION_QUERIES = ['resumo'];

/**
 * @param {{ email?: object|null, jira?: object|null, hoje?: object|null }} cards - dados dos cartões; null se falhou
 */
export function buildCompanionSummary({ email = null, jira = null, hoje = null }, now = Date.now()) {
  return {
    versao: COMPANION_VERSION,
    em: now,
    email: email && { naoLidos: email.total, importantes: email.contagem.importante, sincronizadoEm: email.atualizadoEm },
    tarefas: jira && { ativas: jira.total },
    hoje: hoje && { atencao: hoje.itens.filter((i) => i.nivel === 'atencao').length },
  };
}
