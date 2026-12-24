import { getJiraBaseUrl, getJiraAuthHeader } from '../config/jira.js';

/**
 * Erro da API do Jira com mensagem que diz o que fazer. O status HTTP fica em
 * `status` e também no texto, para quem procura por "Jira API: 401".
 */
export class JiraError extends Error {
  /**
   * @param {string} message
   * @param {number} [status]
   */
  constructor(message, status = 0) {
    super(message);
    this.name = 'JiraError';
    this.status = status;
  }
}

/** Extrai as mensagens de erro do corpo JSON do Atlassian (ou o texto cru). */
function readErrorDetail(body) {
  try {
    const parsed = JSON.parse(body);
    const messages = [
      ...(parsed.errorMessages || []),
      ...Object.values(parsed.errors || {}),
      parsed.message,
    ].filter((m) => typeof m === 'string' && m.trim());
    return messages.join(' ').slice(0, 200);
  } catch {
    const text = String(body || '').trim();
    return text.startsWith('<') ? '' : text.slice(0, 200);
  }
}

/**
 * @param {number} status
 * @param {string} body
 * @param {string} endpoint
 * @returns {JiraError}
 */
export function buildJiraError(status, body, endpoint = '') {
  const detail = readErrorDetail(body);
  const suffix = `(Jira API: ${status}${detail ? ` — ${detail}` : ''})`;

  if (status === 401) {
    return new JiraError(
      `Token do Jira inválido ou expirado. Gere um novo em id.atlassian.com e rode: jarvis config credentials ${suffix}`,
      status
    );
  }
  if (status === 403) {
    return new JiraError(`Sem permissão no Jira para esta ação. ${suffix}`, status);
  }
  if (status === 404) {
    const what = endpoint.includes('/issue/')
      ? 'Issue não encontrada'
      : endpoint.includes('/project/') ? 'Projeto não encontrado' : 'Endereço não encontrado no Jira';
    return new JiraError(`${what} ou sem permissão de acesso. ${suffix}`, status);
  }
  if (status === 429) {
    return new JiraError(`Muitas requisições ao Jira. Aguarde um minuto. ${suffix}`, status);
  }
  if (status === 400 && /project/i.test(detail) && /(does not exist|não existe)/i.test(detail)) {
    return new JiraError(`Projeto não encontrado ou sem permissão de acesso. ${suffix}`, status);
  }
  return new JiraError(`Falha na consulta ao Jira. ${suffix}`, status);
}

const REQUEST_TIMEOUT_MS = 30000;

async function jiraRequest(endpoint, options = {}) {
  const baseUrl = getJiraBaseUrl();
  const auth = getJiraAuthHeader();
  if (!baseUrl || !auth) {
    throw new JiraError('Configuração do Jira incompleta. Rode: jarvis config credentials');
  }

  const headers = {
    'Authorization': auth,
    'Accept': 'application/json',
    ...(options.headers || {}),
  };

  if (options.body && typeof options.body === 'object') {
    headers['Content-Type'] = 'application/json';
    options = { ...options, body: JSON.stringify(options.body) };
  }

  let response;
  try {
    response = await fetch(`${baseUrl}${endpoint}`, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      ...options,
      headers,
    });
  } catch (err) {
    if (err.name === 'TimeoutError') throw new JiraError('O Jira não respondeu em 30 segundos.');
    throw new JiraError(`Não foi possível conectar ao Jira. Verifique a internet e o JIRA_DOMAIN. (${err.cause?.code || err.message})`);
  }

  // Com token inválido, alguns endpoints respondem 200 como usuário anônimo e
  // lista vazia. O motivo só aparece neste header.
  const loginReason = response.headers?.get?.('x-seraph-loginreason') || '';
  if (/AUTHENTICATED_FAILED|AUTHENTICATION_DENIED/i.test(loginReason)) {
    throw buildJiraError(401, '', endpoint);
  }

  if (response.status === 204) return undefined;
  if (!response.ok) {
    throw buildJiraError(response.status, await response.text(), endpoint);
  }

  return response.json();
}

const SEARCH_FIELDS = [
  'summary', 'status', 'priority', 'issuetype',
  'assignee', 'reporter', 'created', 'updated',
];

/**
 * Executa JQL via POST /rest/api/3/search/jql (endpoint novo do Atlassian,
 * que substituiu o GET antigo, removido em 2025) e pagina ate o fim.
 *
 * @param {string} jql
 * @param {string[]} [fields]
 * @param {number} [maxResults=100]
 * @returns {Promise<{ issues: object[], total: number }>}
 */
async function searchJql(jql, fields = SEARCH_FIELDS, maxResults = 100) {
  const issues = [];
  let nextPageToken;

  do {
    const body = { jql, maxResults, fields, expand: 'key' };
    if (nextPageToken) body.nextPageToken = nextPageToken;

    const data = await jiraRequest('/rest/api/3/search/jql', {
      method: 'POST',
      body,
    });

    for (const issue of data.issues || []) issues.push(issue);
    nextPageToken = data.isLast ? null : data.nextPageToken;
  } while (nextPageToken);

  return { issues, total: issues.length };
}

/**
 * Confere se o token é válido e se o projeto é visível. A busca por JQL pode
 * devolver "0 issues" nos dois casos; chame isto quando a lista vier vazia.
 *
 * @param {string} projectKey
 * @throws {JiraError} 401 (token) ou 404 (projeto)
 */
export async function checkProjectAccess(projectKey) {
  await jiraRequest('/rest/api/3/myself');
  await jiraRequest(`/rest/api/3/project/${encodeURIComponent(projectKey)}`);
}

/**
 * Escapa um valor para uso entre aspas em JQL.
 * @param {string} value
 * @returns {string}
 */
export function escapeJql(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

export async function listIssues(projectKey, jql = null) {
  const query = jql || `project=${projectKey} ORDER BY updated DESC`;
  return searchJql(query);
}

const issuePath = (issueKey) => `/rest/api/3/issue/${encodeURIComponent(issueKey)}`;

export async function getIssue(issueKey) {
  return jiraRequest(`${issuePath(issueKey)}?fields=summary,description,status,priority,issuetype,assignee,reporter,created,updated`);
}

export async function searchIssues(jql) {
  return searchJql(jql);
}

export async function getTransitions(issueKey) {
  return jiraRequest(`${issuePath(issueKey)}/transitions`);
}

export async function getAssignableUsers(projectKey) {
  return jiraRequest(`/rest/api/3/user/assignable/search?project=${encodeURIComponent(projectKey)}`);
}

export async function transitionIssue(issueKey, transitionId) {
  await jiraRequest(`${issuePath(issueKey)}/transitions`, {
    method: 'POST',
    body: { transition: { id: String(transitionId) } },
  });
}

function toADF(text) {
  if (!text) return undefined;
  return {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text }],
      },
    ],
  };
}

export async function createIssue(projectId, summary, description, issueTypeId, assigneeId = null) {
  const fields = {
    project: { id: projectId },
    summary,
    issuetype: { id: issueTypeId },
  };
  if (description) {
    fields.description = toADF(description);
  }
  if (assigneeId) fields.assignee = { id: assigneeId };

  return jiraRequest('/rest/api/3/issue', { method: 'POST', body: { fields } });
}

export async function updateIssue(issueKey, fields) {
  const body = { fields: {} };
  if (fields.summary) body.fields.summary = fields.summary;
  if (fields.description !== undefined) {
    body.fields.description = fields.description ? toADF(fields.description) : null;
  }
  if (fields.assigneeId !== undefined) {
    body.fields.assignee = fields.assigneeId ? { id: fields.assigneeId } : null;
  }

  return jiraRequest(issuePath(issueKey), { method: 'PUT', body });
}

export async function deleteIssue(issueKey) {
  await jiraRequest(issuePath(issueKey), { method: 'DELETE' });
}
