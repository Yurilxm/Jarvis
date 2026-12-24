import { listIssues, checkProjectAccess } from './client.js';

/** Status que o projeto usa para descartar, mas o Jira não conta como concluído. */
const DISCARDED = /cancel|exclu|descart/i;

/**
 * Issues ativas atribuídas à conta do token. Núcleo do `jarvis today` e do painel.
 * @param {string} projectKey
 * @returns {Promise<{ key: string, summary: string, status: string, type: string, priority: string }[]>}
 */
export async function fetchMyActiveIssues(projectKey) {
  const jql = `project=${projectKey} AND assignee = currentUser() AND statusCategory != Done ORDER BY updated DESC`;
  const { issues = [] } = await listIssues(projectKey, jql);
  if (issues.length === 0) await checkProjectAccess(projectKey); // sem acesso o Jira também devolve vazio
  return issues
    .map(({ key, fields }) => ({
      key,
      summary: fields.summary,
      status: fields.status.name,
      type: fields.issuetype.name,
      priority: fields.priority?.name || '-',
    }))
    .filter((i) => !DISCARDED.test(i.status));
}
