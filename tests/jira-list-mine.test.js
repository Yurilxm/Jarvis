import { describe, it, expect, jest, beforeEach } from '@jest/globals';

const mockListIssues = jest.fn();
const mockGetIssue = jest.fn();

jest.unstable_mockModule('../src/jira/client.js', () => ({
  listIssues: mockListIssues,
  checkProjectAccess: jest.fn(),
  escapeJql: (v) => v,
  getIssue: mockGetIssue,
  getTransitions: jest.fn(),
  transitionIssue: jest.fn(),
  createIssue: jest.fn(),
  getAssignableUsers: jest.fn(),
  updateIssue: jest.fn(),
  deleteIssue: jest.fn(),
}));

jest.unstable_mockModule('../src/config/jira.js', () => ({
  getJiraConfig: jest.fn(),
  getJiraBaseUrl: () => 'https://fake.atlassian.net',
  getJiraAuthHeader: () => 'Basic xyz',
}));

jest.unstable_mockModule('../src/config/project.js', () => ({
  getProjectConfig: (k, def) => {
    if (k === 'jira.projectKey') return 'SDG';
    if (k === 'jira.projectId') return '10000';
    return def;
  },
}));

jest.unstable_mockModule('../src/ui.js', () => ({
  printBox: jest.fn(),
  info: jest.fn(),
  success: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  dim: jest.fn(),
  blank: jest.fn(),
  spinner: () => ({
    start: jest.fn(),
    succeed: jest.fn(),
    fail: jest.fn(),
  }),
  chalk: {
    green: (s) => s,
    yellow: (s) => s,
    bold: (s) => s,
  },
  muted: (s) => s,
  logSymbols: {},
}));

const { jiraListMine, jiraListOf, jiraResumo, jiraExport } = await import('../src/jira/assignee.js');

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

beforeEach(() => {
  mockListIssues.mockReset();
  mockGetIssue.mockReset();
});

describe('jiraListMine', () => {
  it('active usa currentUser + status not in Done', async () => {
    mockListIssues.mockResolvedValue({ issues: [] });
    await jiraListMine('active');
    expect(mockListIssues).toHaveBeenCalledTimes(1);
    const [projectKey, jql] = mockListIssues.mock.calls[0];
    expect(projectKey).toBe('SDG');
    expect(jql).toMatch(/assignee = currentUser\(\)/);
    expect(jql).toMatch(/status not in/);
    expect(jql).toMatch(/ORDER BY updated DESC/);
  });

  it('done filtra por status in Done', async () => {
    mockListIssues.mockResolvedValue({ issues: [] });
    await jiraListMine('done');
    const [, jql] = mockListIssues.mock.calls[0];
    expect(jql).toMatch(/status in \(Done,Conclu/);
    expect(jql).not.toMatch(/status not in/);
  });

  it('all nao filtra status', async () => {
    mockListIssues.mockResolvedValue({ issues: [] });
    await jiraListMine('all');
    const [, jql] = mockListIssues.mock.calls[0];
    expect(jql).not.toMatch(/status not in/);
    expect(jql).not.toMatch(/status in \(Done/);
  });
});

describe('jiraListOf', () => {
  it('usa assignee = nome', async () => {
    mockListIssues.mockResolvedValue({ issues: [] });
    await jiraListOf('Yuri Lima', 'active');
    const [, jql] = mockListIssues.mock.calls[0];
    expect(jql).toMatch(/assignee = "Yuri Lima"/);
    expect(jql).toMatch(/status not in/);
  });

  it('remove @ de username', async () => {
    mockListIssues.mockResolvedValue({ issues: [] });
    await jiraListOf('@yurilima', 'active');
    const [, jql] = mockListIssues.mock.calls[0];
    expect(jql).toMatch(/assignee = "yurilima"/);
    expect(jql).not.toMatch(/@yurilima/);
  });

  it('avisa se quem estiver vazio (sem chamar API)', async () => {
    await jiraListOf('', 'active');
    expect(mockListIssues).not.toHaveBeenCalled();
  });
});

describe('jiraResumo', () => {
  it('me usa currentUser e nao filtra status', async () => {
    mockListIssues.mockResolvedValue({ issues: [] });
    await jiraResumo('me');
    const [, jql] = mockListIssues.mock.calls[0];
    expect(jql).toMatch(/assignee = currentUser\(\)/);
    expect(jql).not.toMatch(/status in \(Done/);
    expect(jql).not.toMatch(/status not in/);
  });

  it('outra pessoa usa assignee = nome', async () => {
    mockListIssues.mockResolvedValue({ issues: [] });
    await jiraResumo('Fellipe Prado');
    const [, jql] = mockListIssues.mock.calls[0];
    expect(jql).toMatch(/assignee = "Fellipe Prado"/);
  });

  it('agrega por status (mock com 3 status)', async () => {
    mockListIssues.mockResolvedValue({
      issues: [
        { key: 'SDG-1', fields: { status: { name: 'Em andamento' }, updated: '2026-11-01T00:00:00' } },
        { key: 'SDG-2', fields: { status: { name: 'Em andamento' }, updated: '2026-11-02T00:00:00' } },
        { key: 'SDG-3', fields: { status: { name: 'Concluido' }, updated: '2026-11-03T00:00:00' } },
        { key: 'SDG-4', fields: { status: { name: 'Testes' }, updated: '2026-11-04T00:00:00' } },
      ],
    });
    await jiraResumo('me');
    expect(mockListIssues).toHaveBeenCalledTimes(1);
  });

  it('sem issues nao crasha', async () => {
    mockListIssues.mockResolvedValue({ issues: [] });
    await jiraResumo('me');
    expect(mockListIssues).toHaveBeenCalledTimes(1);
  });
});

describe('jiraExport', () => {
  it('me exporta currentUser', async () => {
    mockListIssues.mockResolvedValue({ issues: [{ key: 'SDG-1' }] });
    mockGetIssue.mockResolvedValue({
      key: 'SDG-1',
      fields: {
        summary: 'Task teste',
        status: { name: 'To Do' },
        issuetype: { name: 'Tarefa' },
        priority: { name: 'Medium' },
        assignee: { displayName: 'Yuri' },
        reporter: { displayName: 'Yuri' },
        description: 'Descricao teste',
        created: '2026-11-01T00:00:00',
        updated: '2026-11-02T00:00:00',
      },
    });

    const tmp = path.join(os.tmpdir(), 'jarvis-export-test-' + Date.now() + '.md');
    await jiraExport('me', { out: tmp });

    const [, jql] = mockListIssues.mock.calls[0];
    expect(jql).toMatch(/assignee = currentUser\(\)/);
    expect(fs.existsSync(tmp)).toBe(true);

    const content = fs.readFileSync(tmp, 'utf-8');
    expect(content).toContain('# Tarefas de');
    expect(content).toContain('SDG-1');
    expect(content).toContain('Task teste');
    expect(content).toContain('Descricao teste');

    fs.unlinkSync(tmp);
  });

  it('outra pessoa usa assignee = nome', async () => {
    mockListIssues.mockResolvedValue({ issues: [] });
    const tmp = path.join(os.tmpdir(), 'jarvis-export-test2-' + Date.now() + '.md');
    await jiraExport('Fellipe Prado', { out: tmp });
    const [, jql] = mockListIssues.mock.calls[0];
    expect(jql).toMatch(/assignee = "Fellipe Prado"/);
  });

  it('lista vazia nao escreve arquivo', async () => {
    mockListIssues.mockResolvedValue({ issues: [] });
    const tmp = path.join(os.tmpdir(), 'jarvis-export-test3-' + Date.now() + '.md');
    await jiraExport('me', { out: tmp });
    expect(fs.existsSync(tmp)).toBe(false);
  });

  it('chama getIssue pra cada task', async () => {
    mockListIssues.mockResolvedValue({
      issues: [{ key: 'SDG-A' }, { key: 'SDG-B' }],
    });
    mockGetIssue.mockResolvedValue({
      key: 'SDG-A',
      fields: {
        summary: 'X',
        status: { name: 'To Do' },
        issuetype: { name: 'Tarefa' },
        priority: { name: 'Medium' },
      },
    });

    const tmp = path.join(os.tmpdir(), 'jarvis-export-test4-' + Date.now() + '.md');
    await jiraExport('me', { out: tmp });

    expect(mockGetIssue).toHaveBeenCalledTimes(2);
    fs.unlinkSync(tmp);
  });
});
