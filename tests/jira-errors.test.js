import { jest } from '@jest/globals';

const reply = (status, body = '', headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (h) => headers[h] ?? null },
  json: async () => body,
  text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
});

describe('jira — erros claros em vez de "0 issues"', () => {
  let client;
  beforeEach(async () => {
    jest.resetModules();
    client = await import('../src/jira/client.js');
  });

  it('401 diz que o token é inválido', async () => {
    global.fetch = jest.fn(async () => reply(401, 'Unauthorized'));
    await expect(client.listIssues('SDG')).rejects.toThrow(/Token do Jira inválido ou expirado/);
  });

  it('200 vazio com login recusado também é tratado como token inválido', async () => {
    global.fetch = jest.fn(async () => reply(200, { issues: [], isLast: true }, { 'x-seraph-loginreason': 'AUTHENTICATED_FAILED' }));
    await expect(client.listIssues('SDG')).rejects.toMatchObject({ status: 401 });
  });

  it('404 distingue projeto de issue', async () => {
    global.fetch = jest.fn(async () => reply(404, { errorMessages: ['No project'] }));
    await expect(client.getIssue('SDG-1')).rejects.toThrow(/Issue não encontrada/);

    global.fetch = jest.fn(async (url) => (url.includes('/myself') ? reply(200, {}) : reply(404, '')));
    await expect(client.checkProjectAccess('NADA')).rejects.toThrow(/Projeto não encontrado/);
  });

  it('400 de projeto inexistente na busca', async () => {
    global.fetch = jest.fn(async () => reply(400, { errorMessages: ["The value 'XX' does not exist for the field 'project'."] }));
    await expect(client.listIssues('XX')).rejects.toThrow(/Projeto não encontrado/);
  });

  it('falha de rede vira mensagem compreensível', async () => {
    global.fetch = jest.fn(async () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }); });
    await expect(client.getIssue('SDG-1')).rejects.toThrow(/Não foi possível conectar ao Jira.*ENOTFOUND/);
  });

  it('nenhum erro carrega o token', async () => {
    global.fetch = jest.fn(async () => reply(401, ''));
    const err = await client.getIssue('SDG-1').catch((e) => e);
    expect(err.message).not.toContain(process.env.JIRA_API_TOKEN);
  });

  it('escapeJql impede sair das aspas', () => {
    expect(client.escapeJql('a" OR project=X')).toBe('a\\" OR project=X');
  });
});
