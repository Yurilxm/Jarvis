import { jest } from '@jest/globals';
import { sanitizeDiff } from '../src/commit/sanitize.js';
import { assertBranchName } from '../src/git/run.js';
import { unquotePath } from '../src/git/status.js';
import { parseSecretlintOutput } from '../src/commands/check.js';

// Montados em partes para o próprio scanner de segredos não acusar este arquivo.
const fakeGithub = (c) => ['ghp', c.repeat(36)].join('_');
const pem = (kind) => `-----${kind} PRIVATE KEY-----`;

describe('sanitizeDiff — nada escapa para a IA', () => {
  it('remove TODAS as ocorrências, não só a primeira', () => {
    const [a, b] = [fakeGithub('a'), fakeGithub('b')];
    const { sanitized } = sanitizeDiff(`+x ${a}\n+y ${b}\n+z ${a}`);
    expect(sanitized).not.toContain(a);
    expect(sanitized).not.toContain(b);
  });

  it('remove o corpo da chave privada, não só o cabeçalho', () => {
    const body = 'MIIEowIBAAKCAQEAabcdefghijklmnop';
    const { sanitized } = sanitizeDiff(`+${pem('BEGIN RSA')}\n+${body}\n+${pem('END RSA')}\n+fim`);
    expect(sanitized).not.toContain(body);
    expect(sanitized).toContain('+fim');
  });

  it('remove o corpo mesmo quando o trecho foi cortado antes do END', () => {
    const body = 'MIIEowIBAAKCAQEAabcdefghijklmnop';
    const { sanitized } = sanitizeDiff(`+${pem('BEGIN')}\n+${body}\n+${body}`);
    expect(sanitized).not.toContain(body);
  });

  it('pega valores sem aspas no formato .env e senha em URL', () => {
    const { sanitized } = sanitizeDiff('+JIRA_API_TOKEN=valorfalso123456\n+DB=postgres:' + '//ana:umasenha@host/db');
    expect(sanitized).not.toContain('valorfalso123456');
    expect(sanitized).not.toContain('umasenha');
  });

  it('não mexe em código que só lê variável de ambiente', () => {
    const line = '+const API_KEY = process.env.GEMINI_API_KEY;';
    expect(sanitizeDiff(line).sanitized).toBe(line);
  });

  it('aceita entrada vazia', () => {
    expect(sanitizeDiff(undefined).sanitized).toBe('');
  });
});

describe('assertBranchName', () => {
  it.each(['dev', 'feature/SDG-1-ação', 'a;calc', 'x$(whoami)'])('aceita ref válida para o git: %s', (n) => {
    // Metacaracteres de shell são inofensivos: o git roda sem shell.
    expect(assertBranchName(n)).toBe(n);
  });

  it.each(['', '-f', '--upload-pack=x', 'a b', 'a..b', 'a~1', 'a:b', '/x', 'x/', 'a\nb'])('recusa %j', (n) => {
    expect(() => assertBranchName(n)).toThrow(/inválido/);
  });
});

describe('git sem shell', () => {
  it('switchBranch passa o nome da branch como argumento literal', async () => {
    jest.resetModules();
    const execFileSync = jest.fn(() => '');
    jest.unstable_mockModule('node:child_process', () => ({ execSync: jest.fn(), execFileSync }));
    const { switchBranch } = await import('../src/git/branch.js');
    switchBranch('x;calc.exe');
    expect(execFileSync.mock.calls[0].slice(0, 2)).toEqual(['git', ['checkout', 'x;calc.exe']]);
  });
});

describe('unquotePath', () => {
  it('decodifica acentos UTF-8 escapados pelo git', () => {
    expect(unquotePath('"relat\\303\\263rio.md"')).toBe('relatório.md');
  });
});

describe('check — parseSecretlintOutput', () => {
  it('lê os achados de messages[] e descarta o conteúdo do arquivo', () => {
    const raw = JSON.stringify([
      { filePath: 'a.js', sourceContent: 'segredo-bruto', messages: [{ messageId: 'GITHUB_TOKEN', ruleId: '@secretlint/secretlint-rule-github', loc: { start: { line: 3 } } }] },
      { filePath: 'b.js', messages: [] },
    ]);
    const out = parseSecretlintOutput(raw);
    expect(out).toEqual([{ filePath: 'a.js', line: 3, message: 'GITHUB_TOKEN', ruleId: 'secretlint-rule-github' }]);
    expect(JSON.stringify(out)).not.toContain('segredo-bruto');
  });
});

test('os testes nunca usam a pasta de dados da pessoa', async () => {
  const { dataPath } = await import('../src/config/paths.js');
  const os = await import('node:os');
  expect(dataPath('agenda.json').startsWith(os.homedir() + '/.jarvis-dev')).toBe(false);
  expect(process.env.JARVIS_DEV_DIR).toMatch(/jarvis-/);
});
