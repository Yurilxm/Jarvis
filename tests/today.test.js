import { test, expect, jest } from '@jest/globals';
import { summarizeForSpeech } from '../src/voice/tts-summaries.js';

test('"o que eu tenho hoje" busca só as issues da pessoa', async () => {
  const listIssues = jest.fn(async () => ({ issues: [{ key: 'SDG-1', fields: { summary: 'Minha', status: { name: 'Futuras' }, issuetype: { name: 'Tarefa' } } }] }));
  jest.unstable_mockModule('../src/jira/client.js', () => ({ listIssues, checkProjectAccess: jest.fn() }));
  jest.unstable_mockModule('../src/config/project.js', () => ({ getProjectConfig: () => 'SDG', loadProjectConfig: () => null }));
  jest.unstable_mockModule('../src/github/pr.js', () => ({ getRepoInfo: () => ({}), listPullRequests: jest.fn() }));
  jest.unstable_mockModule('../src/git/status.js', () => ({ isGitRepo: () => false, getGitStatus: jest.fn() }));
  process.env.JARVIS_VOZ = '1';
  const out = [];
  const log = jest.spyOn(console, 'log').mockImplementation((l) => out.push(String(l)));
  try {
    const { runToday } = await import('../src/commands/today.js');
    await runToday();
  } finally {
    log.mockRestore();
    delete process.env.JARVIS_VOZ;
  }
  expect(listIssues.mock.calls[0][1]).toContain('assignee = currentUser()');
  expect(summarizeForSpeech('today', ['today'], out)).toBe('Você tem 1 tarefa ativa.');
});

test('PRs são do repositório, não da pessoa, e o token vencido é dito', () => {
  expect(summarizeForSpeech('today', [], ['╭ jira · 2 issue(s) ativa(s) sua(s) ─╮', '╭ pull requests do repositório · 3 aberta(s) ─╮']))
    .toBe('Você tem 2 tarefas ativas e o repositório tem 3 PRs abertas.');
  expect(summarizeForSpeech('today', [], ['Nenhuma issue ativa atribuída a você.', '⚠ GitHub indisponível: o GITHUB_TOKEN é inválido ou expirou.']))
    .toBe('Você não tem tarefas ativas. O token do GitHub expirou.');
});
