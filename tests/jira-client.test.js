import { jest } from '@jest/globals';

describe('jira client', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  it('listIssues faz POST em /rest/api/3/search/jql com JQL no body', async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        issues: [{ key: 'SDG-1', fields: { summary: 'x' } }],
        isLast: true,
      }),
    }));
    global.fetch = fetchMock;

    const { listIssues } = await import('../src/jira/client.js');
    const data = await listIssues('SDG', 'project=SDG ORDER BY updated DESC');

    expect(data.issues[0].key).toBe('SDG-1');
    expect(data.total).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toContain('/rest/api/3/search/jql');
    expect(opts.method).toBe('POST');
    const body = JSON.parse(opts.body);
    expect(body.jql).toBe('project=SDG ORDER BY updated DESC');
    expect(body.expand).toBe('key');
    expect(body.fields).toContain('summary');
    expect(body.fields).toContain('status');
  });

  it('listIssues pagina ate isLast = true', async () => {
    let call = 0;
    const fetchMock = jest.fn(async () => {
      call++;
      if (call === 1) {
        return {
          ok: true,
          json: async () => ({
            issues: [{ key: 'SDG-1' }, { key: 'SDG-2' }],
            isLast: false,
            nextPageToken: 'tok-1',
          }),
        };
      }
      return {
        ok: true,
        json: async () => ({
          issues: [{ key: 'SDG-3' }],
          isLast: true,
        }),
      };
    });
    global.fetch = fetchMock;

    const { listIssues } = await import('../src/jira/client.js');
    const data = await listIssues('SDG', 'project=SDG');

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(data.issues).toHaveLength(3);
    expect(data.total).toBe(3);

    const body1 = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(body1.nextPageToken).toBeUndefined();

    const body2 = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(body2.nextPageToken).toBe('tok-1');
  });

  it('searchIssues tambem usa POST', async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      json: async () => ({ issues: [{ key: 'SDG-5' }], isLast: true }),
    }));
    global.fetch = fetchMock;

    const { searchIssues } = await import('../src/jira/client.js');
    const data = await searchIssues('text ~ "foo"');

    expect(data.issues[0].key).toBe('SDG-5');
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toContain('/rest/api/3/search/jql');
    expect(opts.method).toBe('POST');
    const body = JSON.parse(opts.body);
    expect(body.jql).toBe('text ~ "foo"');
  });

  it('lanca erro quando API falha', async () => {
    global.fetch = jest.fn(async () => ({
      ok: false,
      status: 401,
      text: async () => 'Unauthorized',
    }));

    const { getIssue } = await import('../src/jira/client.js');
    await expect(getIssue('SDG-1')).rejects.toThrow(/Jira API: 401/);
  });

  it('getIssue continua GET (single issue)', async () => {
    const fetchMock = jest.fn(async () => ({
      ok: true,
      json: async () => ({ key: 'SDG-1', fields: { summary: 'x' } }),
    }));
    global.fetch = fetchMock;

    const { getIssue } = await import('../src/jira/client.js');
    const data = await getIssue('SDG-1');

    expect(data.key).toBe('SDG-1');
    const [url, opts] = fetchMock.mock.calls[0];
    expect(url).toContain('/rest/api/3/issue/SDG-1');
    expect(opts.method).toBeUndefined(); // GET default
  });
});
