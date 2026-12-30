/**
 * Ações rápidas de um projeto, no painel e em `jarvis projeto`. A lista é
 * fechada: quem pede manda só o nome do projeto e o da ação.
 *
 * --no-sync: não grava o histórico do Jarvis dentro do projeto consultado.
 * --sem-ia: nada do projeto vai para uma IA sem a pessoa pedir.
 */
const AUDIT = 'Faça uma auditoria de segurança deste projeto: segredos no código, autenticação e permissões, validação de entrada, injeção, dependências e configuração de produção. Liste os achados por gravidade, com arquivo e linha, e proponha as correções sem aplicá-las.';

export const PROJECT_ACTIONS = {
  situacao: { titulo: 'Situação', detalhe: 'Branch e arquivos alterados', argv: () => ['status', '--no-sync'] },
  contexto: { titulo: 'Copiar contexto', detalhe: 'Gera o CONTEXT.md e copia, sem IA', argv: () => ['contexto', '--sem-ia', '--copiar', '--no-sync'] },
  pacote: { titulo: 'Copiar pacote para IA', detalhe: 'Para uma funcionalidade nova. Copia neste computador, sem enviar a nenhuma IA', argv: () => ['contexto', '--pacote', 'feature', '--copiar', '--no-sync'] },
  'pacote-auditoria': { titulo: 'Copiar pacote de auditoria', detalhe: 'O mesmo pacote, com o roteiro de auditoria', argv: () => ['contexto', '--pacote', 'auditoria', '--copiar', '--no-sync'] },
  checagem: { titulo: 'Checagem de segurança', detalhe: 'Procura segredos e dependências vulneráveis, sem IA', argv: () => ['check', '--sem-ia', '--no-sync'] },
  auditoria: { titulo: 'Auditoria com o agente', detalhe: 'Abre uma janela. Só lê; o código vai para a IA do proxy', window: true, argv: (p) => ['agente', AUDIT, '--projeto', p.name, '--no-sync'] },
  agente: { titulo: 'Abrir agente', detalhe: 'Abre uma janela e pergunta a tarefa', window: true, argv: (p) => ['agente', '--projeto', p.name, '--no-sync'] },
};

/** @param {string} name nome exato @param {string} action @returns {{ project: object, action: object }|null} */
export function resolveAction(name, action, projects) {
  if (!Object.hasOwn(PROJECT_ACTIONS, action)) return null;
  const matches = projects.filter((p) => p.name === name);
  return matches.length === 1 ? { project: matches[0], action: PROJECT_ACTIONS[action] } : null;
}
