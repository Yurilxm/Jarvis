import { describe, test, expect, beforeEach, afterEach } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { parseGithubUrl } from '../../src/contexto/url.js';
import { buildCloneArgs, buildGitEnv, withClone } from '../../src/contexto/clone.js';
import { walk } from '../../src/contexto/walk.js';
import { parseEnvNames } from '../../src/contexto/extractors/env.js';
import { parseRequirements } from '../../src/contexto/extractors/stack.js';
import { analyzeDirectory, generateContext, buildGoalPrompt } from '../../src/contexto/index.js';
import { parseContextArgs } from '../../src/commands/contexto.js';

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-ctx-teste-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
  fs.writeFileSync(path.join(dir, rel), text);
};
const analyze = (opts = {}) => analyzeDirectory(dir, { name: 'x', source: 'pasta local', ...opts }).markdown;

describe('url', () => {
  test.each([
    'https://github.com/dono/repo', 'https://github.com/dono/repo.git', 'https://www.github.com/dono/repo/tree/main/src',
    'git@github.com:dono/repo.git',
  ])('aceita %s', (u) => expect(parseGithubUrl(u)).toEqual({ owner: 'dono', repo: 'repo', url: 'https://github.com/dono/repo.git' }));

  test.each([
    '', '-oProxyCommand=x', '--upload-pack=calc', 'file:///etc/passwd', 'ext::sh -c id', 'http://github.com/a/b',
    'ssh://git@github.com/a/b', 'https://github.com.evil.com/a/b', 'https://tok:x@github.com/a/b', 'https://github.com/a',
    'https://github.com/a/..', 'https://github.com/a/-b', 'https://github.com:8443/a/b', 'https://github.com/a/b --upload-pack=x',
  ])('recusa %s', (u) => expect(() => parseGithubUrl(u)).toThrow(/URL inválida/));
});

describe('clone', () => {
  test('travas obrigatórias e URL depois de "--"', () => {
    const args = buildCloneArgs('https://github.com/a/b.git', 'dest', 50);
    for (const a of ['core.symlinks=false', 'core.hooksPath=', 'protocol.allow=never', '--single-branch', '--no-tags', '50']) expect(args).toContain(a);
    expect(args.slice(-3)).toEqual(['--', 'https://github.com/a/b.git', 'dest']);
  });

  test('token só no ambiente, nunca nos argumentos', async () => {
    const calls = [];
    const clone = async (args, env) => {
      calls.push({ args, env });
      if (calls.length === 1) throw Object.assign(new Error('x'), { notFound: true });
    };
    const info = await withClone({ url: 'https://github.com/a/b.git' }, { depth: 1, token: 'SEGREDO', clone }, async (_d, i) => i);
    expect(info.isPrivate).toBe(true);
    expect(calls[0].env.GIT_CONFIG_VALUE_0).toBeUndefined();
    expect(JSON.stringify(calls.map((c) => c.args))).not.toContain('SEGREDO');
    expect(calls[1].env.GIT_CONFIG_KEY_0).toBe('http.https://github.com/.extraHeader');
    expect(buildGitEnv('t').GIT_CONFIG_VALUE_0).toMatch(/^Authorization: Basic /);
  });

  test('apaga a pasta temporária mesmo com erro', async () => {
    let used;
    await expect(withClone({ url: 'u' }, { depth: 1, clone: async () => {} }, async (d) => {
      used = path.dirname(d);
      expect(fs.existsSync(used)).toBe(true);
      throw new Error('falhou');
    })).rejects.toThrow('falhou');
    expect(fs.existsSync(used)).toBe(false);
  });
});

test('walk não segue links e pula dependências', () => {
  const fora = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-fora-'));
  fs.writeFileSync(path.join(fora, 'segredo.txt'), 'x');
  put('src/a.js', '1');
  put('node_modules/x/i.js', '1');
  fs.symlinkSync(fora, path.join(dir, 'link'), 'junction');
  const r = walk(dir);
  expect(r.files.map((f) => f.path)).toEqual(['src/a.js']);
  expect(r.skipped).toMatchObject({ symlinks: 1, dirs: ['node_modules'] });
  fs.rmSync(fora, { recursive: true });
});

describe('análise', () => {
  test('nunca expõe valores de .env nem segredos', () => {
    put('.env', 'API_KEY=valor-real-do-env-123456');
    put('.env.production', 'X_TOKEN=outro-valor-real-9999');
    put('.env.example', '# comentário\nAPI_KEY=exemplo-que-pode-ser-real\n# OPCIONAL_URL=http://x\n');
    put('.jarvisignore', '# @disable .env\n');
    put('README.md', '# Oi\n\nUse o token ghp_' + 'a'.repeat(36) + ' aqui.');
    const md = analyze();
    for (const s of ['valor-real', 'exemplo-que-pode', 'ghp_aaa']) expect(md).not.toContain(s);
    expect(md).toContain('`API_KEY`');
    expect(md).toContain('`OPCIONAL_URL`');
  });

  test('seções, stack, testes e CI', () => {
    put('package.json', JSON.stringify({ name: 'app', version: '1.0.0', scripts: { test: 'jest' }, dependencies: { express: '^4' } }));
    put('tests/a.test.js', '');
    put('.github/workflows/ci.yml', 'name: Testes\non:\n  push:\n  pull_request:\n');
    const md = analyze();
    for (const s of ['## Fatos detectados', '## Documentação declarada (não verificada)', '## Não analisado',
      'Express', 'Script `test`: `jest`', '1 arquivo(s) de teste', 'Testes (push, pull_request)', 'Sem README']) expect(md).toContain(s);
  });

  test('commits sem autor, e arquivos ignorados pelo git ficam fora', () => {
    const git = (...a) => execFileSync('git', a, { cwd: dir, stdio: 'pipe' });
    git('init', '-b', 'main');
    put('.gitignore', 'privado/\n');
    put('privado/notas.js', '1');
    put('a.js', '1');
    git('add', '.');
    git('-c', 'user.name=Fulana', '-c', 'user.email=fulana@x.com', 'commit', '-m', 'primeiro commit');
    const md = analyze();
    expect(md).toContain('primeiro commit');
    expect(md).not.toMatch(/Fulana|fulana@|privado/);
  });

  test('respeita o limite e preserva os fatos', () => {
    put('README.md', '# T\n\n' + 'texto longo\n'.repeat(5000));
    for (let i = 0; i < 80; i++) put(`pasta${i}/sub/arquivo.js`, 'x');
    for (const maxChars of [2000, 5000, 20000]) {
      const md = analyze({ maxChars });
      expect(md.length).toBeLessThanOrEqual(maxChars);
      expect(md).toContain('### Stack');
    }
    expect(analyze({ maxChars: 5000 })).toContain('## Não analisado');
  });

  test('pasta inexistente', async () => {
    await expect(generateContext(path.join(dir, 'nada'))).rejects.toThrow('Pasta não encontrada');
  });
});

test('auxiliares', () => {
  expect(parseEnvNames('A_B=1\nexport C_D=2\nA_B=3\nminuscula=1')).toEqual(['A_B', 'C_D']);
  expect(parseRequirements('Django==6.1\n# x\npsycopg[binary]>=3\n-r base.txt')).toEqual(['Django ==6.1', 'psycopg >=3']);
  expect(buildGoalPrompt({ markdown: 'CTX', goal: 'criar login', rules: 'R1' })).toMatch(/criar login[\s\S]*R1[\s\S]*CTX/);
});

test('argumentos', () => {
  expect(parseContextArgs([])).toMatchObject({ target: '.', maxChars: 20000, maxCommits: 50 });
  expect(parseContextArgs(['x', '--max-chars', '5000', '--sem-ia', '--objetivo', 'abc'])).toMatchObject({ target: 'x', maxChars: 5000, noAi: true, goal: 'abc' });
  expect(() => parseContextArgs(['--max-chars', 'abc'])).toThrow(/número/);
  expect(() => parseContextArgs(['--com-regras'])).toThrow(/objetivo/);
  expect(() => parseContextArgs(['a', 'b'])).toThrow();
});
