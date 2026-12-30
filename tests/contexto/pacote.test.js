import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const copyToClipboard = jest.fn(async () => {});
jest.unstable_mockModule('../../src/transcribe/clipboard.js', () => ({ copyToClipboard, readClipboard: async () => '' }));
const { buildPackage, fitSections } = await import('../../src/contexto/pacote.js');
const { liveCard, mobileKind, rulesFile } = await import('../../src/contexto/ficha.js');
const { parseContextArgs, resolveProject, runContexto } = await import('../../src/commands/contexto.js');

let home;
let neutral;
let root;
const put = (base, rel, text) => {
  fs.mkdirSync(path.dirname(path.join(base, rel)), { recursive: true });
  fs.writeFileSync(path.join(base, rel), text);
};
const git = (...args) => execFileSync('git', ['-c', 'user.name=Teste', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: root, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
const commit = (text) => { git('add', '-A'); git('commit', '--allow-empty', '-m', text); };
const titles = (r) => r.parts.map((p) => p.titulo);

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-pacote-'));
  neutral = path.join(home, 'contexto-ia');
  root = path.join(home, 'loja');
  fs.mkdirSync(root);
  put(neutral, 'nucleo.md', '\uFEFF# Núcleo\r\n\r\nLeia antes de editar.');
  for (const t of ['criar', 'feature', 'auditoria']) put(neutral, `roteiros/${t}.md`, `# Roteiro ${t}`);
  put(neutral, 'guias/android.md', '# Guia\n\nUse adb -s.');
  put(neutral, 'padroes-arquitetura.md', '# Padrões\n\n## 1. Outbox\ntexto comprido do padrão\n\n## 2. Webhook\noutro');
  put(neutral, 'catalogo-projetos.md', 'CATALOGO-PRIVADO');
  put(neutral, 'divergencias.md', 'DIVERGENCIA-PRIVADA');
  copyToClipboard.mockClear();
});
afterEach(() => { process.exitCode = undefined; fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });

describe('pacote', () => {
  const build = (o = {}) => buildPackage({ tipo: 'feature', goal: 'Criar uma tela', root, name: 'loja', dir: neutral, ...o });

  test('junta as partes na ordem, sem BOM, e só os títulos dos padrões', async () => {
    put(root, 'manage.py', '');
    put(root, 'CLAUDE.md', '# Regras\n\nPreço só do servidor.');
    const r = await build();
    expect(titles(r)).toEqual(['Objetivo', 'Como trabalhar', 'Roteiro', 'Ficha viva', 'Regras do projeto (CLAUDE.md)', 'Padrões disponíveis']);
    expect(r.markdown).toMatch(/Criar uma tela[\s\S]*Leia antes de editar[\s\S]*Roteiro feature[\s\S]*Django[\s\S]*Preço só do servidor[\s\S]*- 1\. Outbox\n- 2\. Webhook/);
    expect(r.markdown).not.toMatch(/\uFEFF|\r|texto comprido do padrão/);
  });

  test('catálogo, divergências e auditoria do projeto nunca entram', async () => {
    put(root, 'AUDITORIA.md', 'FALHA-ABERTA no login');
    const { markdown } = await build({ tipo: 'auditoria' });
    expect(markdown).not.toMatch(/CATALOGO-PRIVADO|DIVERGENCIA-PRIVADA|FALHA-ABERTA/);
    expect(markdown).toContain('existe `AUDITORIA.md`');
  });

  test('tira segredos de todas as partes, mesmo perto do corte', async () => {
    const secret = `ghp_${'a1B2'.repeat(10)}`;
    put(root, 'CLAUDE.md', `# Regras\n\n${'x'.repeat(12270)} ${secret}`);
    const r = await build({ goal: `Usar ${secret}` });
    expect(r.markdown).not.toContain('ghp_');
    expect(r.removed).toBeGreaterThan(1);
  });

  test('o guia Android segue o projeto, não palavras soltas', async () => {
    put(root, 'manage.py', '');
    expect(titles(await build({ goal: 'Deixar com cara de aplicativo' }))).not.toContain('Guia Android');
    expect(titles(await build({ goal: 'Melhorar no celular Android' }))).not.toContain('Guia Android');
    fs.rmSync(path.join(root, 'manage.py'));
    put(root, 'package.json', '{"dependencies":{"expo":"1"}}');
    expect(titles(await build({ goal: 'Corrigir o login' }))).toContain('Guia Android');
  });

  test('projeto com só uma parte de celular leva o guia se o objetivo falar dela', async () => {
    put(root, 'package.json', '{"scripts":{"test":"x"}}');
    put(root, 'android/settings.gradle.kts', '');
    put(root, 'android/app/build.gradle.kts', 'plugins { id("com.android.application") }');
    expect(mobileKind(root)).toBe('parte');
    const sem = await build({ goal: 'Corrigir a voz' });
    expect(titles(sem)).not.toContain('Guia Android');
    expect(sem.notes[0]).toMatch(/cite o aplicativo/);
    expect(titles(await build({ goal: 'Corrigir o aplicativo Android' }))).toContain('Guia Android');
  });

  test('projeto novo não traz ficha nem regras', async () => {
    const r = await build({ tipo: 'criar', root: null, goal: 'Controlar gastos no celular' });
    expect(titles(r)).toEqual(['Objetivo', 'Como trabalhar', 'Roteiro', 'Guia Android', 'Padrões disponíveis']);
  });

  test('sem objetivo, manda perguntar; sem núcleo ou roteiro, erro que diz o arquivo', async () => {
    expect((await build({ goal: null })).markdown).toContain('Pergunte à pessoa');
    await expect(build({ goal: 'x'.repeat(1001) })).rejects.toThrow('1000 caracteres');
    await expect(build({ tipo: 'outro' })).rejects.toThrow('--pacote');
    fs.rmSync(path.join(neutral, 'roteiros/feature.md'));
    await expect(build()).rejects.toThrow(/feature\.md/);
    await expect(build({ dir: path.join(home, 'nada') })).rejects.toThrow(/nucleo\.md[\s\S]*JARVIS_CONTEXTO_DIR/);
  });
});

describe('corte por seção', () => {
  test('mantém as que cabem, avisa o que faltou e respeita o limite', () => {
    const text = `# T\n\n## A\n${'a\n'.repeat(100)}\n## Enorme\n${'linha comprida\n'.repeat(400)}\n## Segurança\nregra final`;
    const { text: out, cut } = fitSections(text, 2000);
    expect(out.length).toBeLessThanOrEqual(2000);
    expect(out).toContain('regra final');
    expect(cut).toEqual(['Enorme (em parte)']);
    expect(fitSections('curto', 2000)).toEqual({ text: 'curto', cut: [] });
  });

  test('título dentro de código não divide, e o bloco cortado é fechado', () => {
    const text = `## Só uma\n\`\`\`sh\n${'## comentário do script\n'.repeat(200)}\`\`\``;
    const { text: out, cut } = fitSections(text, 1000);
    expect(cut).toEqual(['Só uma (em parte)']);
    expect(out.match(/```/g)).toHaveLength(2);
    expect(out.length).toBeLessThanOrEqual(1000);
  });
});

describe('ficha viva', () => {
  test('branch, alterações, commits, comandos e regras paradas', async () => {
    git('init', '-b', 'main');
    put(root, 'AGENTS.md', '# Regras');
    put(root, 'package.json', '{"scripts":{"test":"jest","lint":"eslint","deploy":"x"}}');
    put(root, 'a.test.js', '');
    commit('Cria o projeto');
    let card = await liveCard(root);
    expect(card).toMatch(/Branch:\*\* main[\s\S]*Sem commit:\*\* nada[\s\S]*Cria o projeto[\s\S]*`AGENTS\.md`, 0 commit/);
    expect(card).toMatch(/Node\.js, 1 arquivo\(s\) de teste\. Comandos: `npm test`, `npm run lint`/);
    expect(card).not.toContain('deploy');
    for (let i = 0; i < 20; i++) git('commit', '--allow-empty', '-m', `Passo ${i}`);
    put(root, 'ação.txt', 'x');
    card = await liveCard(root);
    expect(card).toMatch(/1 arquivo\(s\)[\s\S]*`\?\? "?ação\.txt"?`/);
    expect(card).toMatch(/20 commit\(s\)[^\n]*desatualizado/);
    expect(card).not.toContain('Passo 14');
  }, 30000);

  test('sem Git, sem commit e com falha do Git: diz isso, nunca "nada alterado"', async () => {
    expect(await liveCard(root, { git: async () => { throw new Error('x'); } })).toContain('não é um repositório');
    const falha = async (_d, a) => { if (a[0] === 'rev-parse') return 'true\n'; throw new Error('demorou demais'); };
    const card = await liveCard(root, { git: falha });
    expect(card).toContain('não consegui ler o estado (demorou demais)');
    expect(card).not.toContain('Sem commit');
    git('init', '-b', 'main');
    expect(await liveCard(root)).toContain('nenhum ainda');
  });

  test('CLAUDE.md vem antes do AGENTS.md, e pasta com esse nome não vale', () => {
    expect(rulesFile(root)).toBeNull();
    fs.mkdirSync(path.join(root, 'CLAUDE.md'));
    put(root, 'AGENTS.md', 'x');
    expect(rulesFile(root)).toBe('AGENTS.md');
    fs.rmdirSync(path.join(root, 'CLAUDE.md'));
    put(root, 'CLAUDE.md', 'x');
    expect(rulesFile(root)).toBe('CLAUDE.md');
  });
});

describe('comando', () => {
  test('argumentos', () => {
    expect(parseContextArgs(['topx', '--pacote', 'feature', '--objetivo', ' x ', '--copiar'])).toMatchObject({ target: 'topx', pack: 'feature', goal: 'x', copy: true });
    expect(parseContextArgs([]).pack).toBeNull();
    expect(() => parseContextArgs(['--pacote', 'tudo'])).toThrow('criar, feature, auditoria');
    expect(() => parseContextArgs(['--pacote', 'feature', '--objetivo', 'x', '--com-regras'])).toThrow('não vale');
  });

  test('acha o projeto pela pasta ou pelo nome, e não adivinha', async () => {
    const projects = () => [{ name: 'Nick_site', path: root }, { name: 'app-a', path: home }, { name: 'app-b', path: home }];
    const fora = async () => { throw new Error('fora do Git'); };
    expect(await resolveProject('nick site', { projects, git: fora })).toBe(root);
    expect(await resolveProject(root, { projects, git: fora })).toBe(root);
    await expect(resolveProject('app', { projects })).rejects.toThrow('app-a, app-b');
    await expect(resolveProject('nada', { projects })).rejects.toThrow('jarvis workspace');
    await expect(resolveProject('https://github.com/a/b', { projects })).rejects.toThrow('deste computador');
  });

  test('salva, copia o mesmo texto e não grava no projeto; falha ao copiar é erro', async () => {
    const before = process.env.JARVIS_CONTEXTO_DIR;
    process.env.JARVIS_CONTEXTO_DIR = neutral;
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const out = path.join(home, 'saida.md');
      const args = [root, '--pacote', 'feature', '--objetivo', 'Criar uma tela', '--copiar', '--out', out];
      await runContexto(args);
      expect(copyToClipboard).toHaveBeenCalledWith(fs.readFileSync(out, 'utf-8'));
      expect(fs.readdirSync(root)).toEqual([]);
      expect(process.exitCode).toBeUndefined();
      copyToClipboard.mockRejectedValueOnce(new Error('ocupada'));
      await runContexto(args);
      expect(process.exitCode).toBe(1);
    } finally {
      log.mockRestore();
      process.env.JARVIS_CONTEXTO_DIR = before;
    }
  });
});
