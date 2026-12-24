import { describe, test, expect, beforeAll, afterAll } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { runJarvisCommand } from '../../src/voice/runner.js';
import { describeResult } from '../../src/voice/tts-summaries.js';
import { buildStartupScript } from '../../src/voice/startup.js';

let base;
let repo;
const old = { ...process.env };

beforeAll(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-int-'));
  repo = path.join(base, 'repo');
  fs.mkdirSync(repo);
  process.env.JARVIS_DEV_DIR = path.join(base, 'dados');
  for (const k of ['JIRA_TOKEN', 'JIRA_BASE_URL', 'JIRA_EMAIL', 'GITHUB_TOKEN', 'GEMINI_API_KEY']) process.env[k] = '';
  const git = (...a) => execFileSync('git', a, { cwd: repo, stdio: 'pipe' });
  git('init', '-b', 'dev');
  fs.writeFileSync(path.join(repo, 'a.txt'), 'x');
});
afterAll(() => {
  for (const k of Object.keys(process.env)) if (!(k in old)) delete process.env[k];
  Object.assign(process.env, old);
  fs.rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

describe('CLI real em processo filho', () => {
  test('status: captura a saída e resume', async () => {
    const res = await runJarvisCommand(['status'], { cwd: repo });
    expect(res.code).toBe(0);
    expect(describeResult({ intent: 'status', argv: ['status'] }, res))
      .toEqual({ ok: true, speech: 'Branch dev. 1 arquivo alterado.' });
  }, 30000);

  test('comando que chama process.exit não derruba quem escuta', async () => {
    const res = await runJarvisCommand(['branch', 'inexistente'], { cwd: repo });
    expect(res.code).not.toBe(0);
    expect(describeResult({ intent: 'x' }, res).speech).toMatch(/^Não deu certo/);
  }, 30000);

  test('cancelamento e tempo limite encerram o processo', async () => {
    const slow = path.join(base, 'lento.mjs');
    fs.writeFileSync(slow, 'setInterval(() => {}, 1000)');
    const c = new AbortController();
    setTimeout(() => c.abort(), 200);
    expect(await runJarvisCommand([], { cliPath: slow, signal: c.signal })).toMatchObject({ cancelled: true });
    expect(await runJarvisCommand([], { cliPath: slow, timeoutMs: 200 })).toMatchObject({ timedOut: true });
  }, 30000);

  test('pasta inexistente vira erro, não exceção', async () => {
    const res = await runJarvisCommand(['status'], { cwd: path.join(base, 'nao-existe') });
    expect(res.error?.message).toBeTruthy();
  });
});

test('script de startup usa caminhos completos e registra falha', () => {
  const vbs = buildStartupScript({ nodePath: 'C:\\n\\node.exe', cliPath: 'C:\\José "x"\\cli.js', logPath: 'C:\\l\\voz.log' });
  expect(vbs).toContain('nodePath = "C:\\n\\node.exe"');
  expect(vbs).toContain('José ""x""');
  expect(vbs).toContain('painel --sem-navegador --voz --avisos');
  expect(vbs).toContain('nao iniciou');
});
