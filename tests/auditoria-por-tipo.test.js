import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals';
import { buildProjectBrief, detectKinds } from '../src/ai/project-brief.js';
import { buildAnalyzePrompt, buildCheckPrompt, buildUxPrompt, readmeHints } from '../src/ai/project-prompts.js';
import { checkDependencies, checkTests, runAudit } from '../src/audit.js';
import { allSummary, auditAll } from '../src/audit/all.js';
import { knownVulnerabilities, listPackages } from '../src/audit/dependencies.js';
import { checkDjango, checkRepository } from '../src/audit/repository.js';
import { countTests, projectParts } from '../src/audit/stack.js';
import { pullProject, pullSummary } from '../src/workspace/pull-all.js';

let dir;
const put = (rel, text = '') => { const f = path.join(dir, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const item = (nivel, titulo, detalhe = '') => ({ nivel, titulo, detalhe });
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tipo-')); });
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));
/** Um venv de mentira, nos dois sistemas. */
const venv = (...packages) => { put('venv/Scripts/python.exe'); packages.forEach((p) => put(`venv/Lib/site-packages/${p}/METADATA`)); };

describe('partes de um projeto', () => {
  test('backend em uma pasta e site em outra; dependências não contam', () => {
    put('backend/requirements.txt', 'fastapi==0.1'); put('frontend/package.json', '{}'); put('frontend/node_modules/x/package.json', '{}'); put('venv/requirements.txt');
    expect(projectParts(dir).map((p) => [p.kind, p.rel])).toEqual([['python', 'backend'], ['node', 'frontend']]);
  });
  test('Django ganha de Python; a pasta android do Expo é gerada', () => {
    put('manage.py'); put('requirements.txt');
    expect(projectParts(dir).map((p) => p.kind)).toEqual(['django']);
    put('manage.py'); fs.rmSync(path.join(dir, 'manage.py')); fs.rmSync(path.join(dir, 'requirements.txt'));
    put('package.json', '{"dependencies":{"expo":"1"}}'); put('android/build.gradle');
    expect(projectParts(dir).map((p) => p.kind)).toEqual(['node']);
  });
  test('tests.py vazio do Django não é teste', () => {
    put('manage.py'); put('loja/tests.py', '# Create your tests here.');
    expect(countTests({ kind: 'django', dir })).toBe(0);
    put('loja/test_pedido.py', 'def test_total(): pass');
    expect(countTests({ kind: 'django', dir })).toBe(1);
  });
});

describe('testes do projeto', () => {
  const run = (saida, ok = true) => jest.fn(async () => ({ ok, saida }));
  test('Python usa o ambiente do projeto e não grava cache', async () => {
    put('requirements.txt'); put('tests/test_a.py', 'def test_a(): pass');
    expect((await checkTests({ cwd: dir, exec: run('') }))[0].titulo).toMatch(/sem ambiente Python/);
    venv('pytest');
    const exec = run('54 passed in 4.46s');
    expect(await checkTests({ cwd: dir, exec })).toEqual([expect.objectContaining({ nivel: 'ok', detalhe: '54 passed in 4.46s' })]);
    expect(exec.mock.calls[0]).toEqual([expect.stringMatching(/python\.exe$/), expect.arrayContaining(['pytest', 'no:cacheprovider']), expect.objectContaining({ env: expect.objectContaining({ PYTHONDONTWRITEBYTECODE: '1' }) })]);
    expect((await checkTests({ cwd: dir, exec: run('FAILED tests/test_a.py::test_a - assert 1 == 2\n1 failed', false) }))[0]).toMatchObject({ nivel: 'erro', detalhe: 'tests/test_a.py::test_a - assert 1 == 2' });
    expect((await checkTests({ cwd: dir, exec: run("ModuleNotFoundError: No module named 'httpx'", false) }))[0]).toMatchObject({ nivel: 'atencao', titulo: expect.stringMatching(/falta "httpx"/) });
  });
  test('Django com banco em outro computador: não roda os testes', async () => {
    put('manage.py'); put('loja/tests.py', 'def test_x(): pass'); venv();
    const exec = jest.fn(async () => ({ ok: true, saida: 'BANCO=fora' }));
    expect((await checkTests({ cwd: dir, exec }))[0]).toMatchObject({ nivel: 'atencao', titulo: expect.stringMatching(/não rodei/) });
    expect(exec).toHaveBeenCalledTimes(1);
    const local = jest.fn(async (_, args) => ({ ok: true, saida: args[1] === 'shell' ? 'BANCO=local' : 'Ran 3 tests in 1s' }));
    expect((await checkTests({ cwd: dir, exec: local }))[0]).toMatchObject({ nivel: 'ok', detalhe: '3 tests' });
  });
  test('linguagem desconhecida não vira "tudo certo"', async () => {
    put('notas.txt', 'x');
    const { resumo } = await runAudit({ cwd: dir, checks: { checkTests, checkDependencies: async () => [], checkSecrets: async () => [] } });
    expect(resumo).toMatch(/1 ponto de atenção.*Não reconheci/);
  });
});

describe('dependências', () => {
  const osv = (byName) => jest.fn(async (url, o) => ({ ok: true, json: async () => (o?.method === 'POST'
    ? { results: JSON.parse(o.body).queries.map((q) => ({ vulns: (byName[q.package.name] ?? []).map((v) => ({ id: v.id })) })) }
    : Object.values(byName).flat().find((v) => url.endsWith(v.id))) }));
  const flaw = (id, name, fixed, severity, aliases = []) => ({ id, aliases, database_specific: { severity }, affected: [{ package: { name }, ranges: [{ type: 'ECOSYSTEM', events: [{ introduced: '0' }, ...(fixed ? [{ fixed }] : [])] }] }] });

  test('lê requirements em UTF-16, completa com o ambiente e avisa o que ficou sem versão', () => {
    fs.writeFileSync(path.join(dir, 'requirements.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from('Django==4.2.1\r\nrequests\r\nfoo>=1 # nota\r\n-r outro.txt\r\n', 'utf16le')]));
    venv('requests-2.31.0.dist-info');
    expect(listPackages({ kind: 'python', dir })).toMatchObject({ packages: [{ name: 'django', version: '4.2.1' }, { name: 'requests', version: '2.31.0' }], loose: 1, missing: false });
  });
  test('sem lista de dependências é aviso, e não "sem dependências"', async () => {
    put('main.py', 'import requests');
    expect((await checkDependencies({ cwd: dir }))[0]).toMatchObject({ nivel: 'atencao', titulo: 'Não há lista de dependências' });
  });
  test('a mesma falha com dois números conta uma vez, com a correção certa', async () => {
    const get = osv({ django: [flaw('GHSA-1', 'django', '4.2.9', 'HIGH', ['CVE-1']), flaw('PYSEC-1', 'Django', '4.2.9', undefined, ['CVE-1']), flaw('GHSA-2', 'django', '3.2.1', 'LOW')] });
    expect(await knownVulnerabilities({ ecosystem: 'PyPI', packages: [{ name: 'django', version: '4.2.1' }, { name: 'ok', version: '1' }] }, { get })).toEqual([{ name: 'django', version: '4.2.1', total: 2, severity: 'HIGH', fixed: '4.2.9' }]);
    put('requirements.txt', 'django==4.2.1');
    expect((await checkDependencies({ cwd: dir, get }))[0]).toMatchObject({ nivel: 'erro', detalhe: expect.stringMatching(/django 4\.2\.1 \(alta\): 2 falhas, corrigido na 4\.2\.9/) });
    // Sem internet nunca vira "nenhuma falha"
    expect((await checkDependencies({ cwd: dir, get: async () => { throw new TypeError('fetch failed'); } }))[0]).toMatchObject({ nivel: 'atencao', titulo: 'Não consegui verificar as dependências' });
  });
  test('npm: mostra as médias e o que fazer', async () => {
    put('package.json', '{}'); put('package-lock.json', '{}');
    const saida = JSON.stringify({ vulnerabilities: { a: { name: 'a', severity: 'moderate', isDirect: true, fixAvailable: { name: 'a', version: '2.0.0', isSemVerMajor: true } } }, metadata: { vulnerabilities: { total: 1, moderate: 1, high: 0, critical: 0 } } });
    expect((await checkDependencies({ cwd: dir, npm: 'npm', exec: async () => ({ saida }) }))[0]).toMatchObject({ nivel: 'atencao', titulo: '1 falha conhecida nas dependências', detalhe: expect.stringMatching(/1 média\na \(média\): só com versão que pode quebrar algo: a@2\.0\.0/) });
  });
});

describe('Git e configuração', () => {
  const git = (files) => async (_, args) => ({ ok: true, saida: args.includes('--others') ? '' : files.join('\0') });
  test('senha e banco no Git; certificado dentro do venv não é senha', async () => {
    put('README.md');
    const found = await checkRepository({ cwd: dir, item, exec: git(['.env', '.env.example', 'db.sqlite3', 'venv/Lib/cacert.pem', 'a.py']) });
    expect(found.map((i) => [i.nivel, i.detalhe.split('\n')[0]])).toEqual([['erro', '.env'], ['atencao', 'db.sqlite3'], ['atencao', 'venv: ponha no .gitignore']]);
  });
  test('Django que não abre por falta de pacote é problema do ambiente', async () => {
    const r = await checkDjango({ dir, python: { exe: 'py' }, item, exec: async () => ({ ok: false, saida: "ModuleNotFoundError: No module named 'django_otp'" }) });
    expect(r).toEqual([expect.objectContaining({ nivel: 'atencao', titulo: expect.stringMatching(/falta "django_otp"/) })]);
  });
});

test('todos os projetos: o pior vem primeiro e um que quebra não derruba os outros', async () => {
  const audit = async ({ cwd }) => { if (cwd === 'c') throw new Error('caiu'); return { grupos: [{ itens: cwd === 'a' ? [item('ok', 'x')] : [item('atencao', 'y')] }] }; };
  const r = await auditAll({ projects: ['a', 'b', 'c'].map((n) => ({ name: n, path: n })), audit });
  expect(r.map((p) => p.name)).toEqual(['c', 'b', 'a']);
  expect(allSummary(r)).toBe('Conferi 3 projetos. 1 com problema: c. 1 só com pontos de atenção e 1 sem nada a corrigir.');
});

describe('git pull em todos', () => {
  const git = (answers) => jest.fn(async (_, args) => ({ ok: true, out: '', ...(answers[args[0]] ?? {}) }));
  const pull = (answers) => { const g = git(answers); return pullProject({ name: 'x', path: '/x' }, { git: g }).then((r) => [r.estado, g.mock.calls.some(([, a]) => a[0] === 'merge')]); };
  test('só avança quando não há nada da pessoa no caminho', async () => {
    expect(await pull({ 'rev-list': { out: '0\t2' } })).toEqual(['atualizado', true]);
    expect(await pull({ 'rev-list': { out: '0\t0' } })).toEqual(['em-dia', false]);
    expect(await pull({ 'rev-list': { out: '1\t2' } })).toEqual(['pulado', false]);
    expect(await pull({ 'rev-list': { out: '0\t2' }, status: { out: ' M a.js' } })).toEqual(['pulado', false]);
    expect(await pull({ fetch: { ok: false } })).toEqual(['falhou', false]);
    expect(await pull({ 'rev-parse': { ok: false } })).toEqual(['pulado', false]);
  });
  test('resumo falado', () => expect(pullSummary([{ name: 'a', estado: 'atualizado' }, { name: 'b', estado: 'em-dia' }])).toBe('Atualizei a. 1 já estava em dia'));
});

describe('pedidos à IA conforme o tipo', () => {
  const kinds = (files) => { Object.entries(files).forEach(([f, t]) => put(f, t)); return buildProjectBrief(dir).kinds; };
  test('robô, API, React e Django recebem roteiros diferentes', () => {
    expect(kinds({ 'main.py': 'from selenium import webdriver', 'requirements.txt': 'selenium==4' })).toEqual(['geral', 'python', 'automacao']);
    expect(detectKinds([{ path: 'package.json', size: 1 }], () => '{"dependencies":{"react":"1","vite":"1"}}')).toEqual(['geral', 'react']);
    expect(detectKinds([{ path: 'manage.py', size: 1 }, { path: 'app/x.py', size: 1 }], () => 'import rest_framework')).toEqual(['geral', 'django', 'api']);
    expect(detectKinds([{ path: 'package.json', size: 1 }, { path: 'tools/x.py', size: 1 }], () => '{}')).toEqual(['geral', 'node']); // script solto
  });
  test('cada pedido leva o foco do tipo, e projeto sem telas é avaliado pelo uso', () => {
    put('main.py', 'import schedule'); put('requirements.txt', 'schedule==1');
    const brief = buildProjectBrief(dir);
    expect(buildAnalyzePrompt(brief)).toMatch(/Robô ou rotina em Python: o que dispara/);
    expect(buildUxPrompt(brief, { screens: false })).toMatch(/não tem telas/);
    expect(buildUxPrompt({ ...brief, kinds: ['geral', 'mobile'] })).toMatch(/uso com uma mão/);
    expect(buildCheckPrompt('- x', brief)).toMatch(/Passo repetido depois de uma queda/);
    expect(readmeHints(brief.kinds)).toMatch(/como agendar/);
  });
  test('a tela inclui o script dela; a pasta de backup fica por último', () => {
    put('frontend/index.html', '<html>'); put('frontend/app.js', 'confirm()'); put('backend/app.js', 'x');
    expect(buildProjectBrief(dir, { only: 'interface' }).seen.sort()).toEqual(['frontend/app.js', 'frontend/index.html']);
    put('backup/main.py', 'login'); put('main.py', 'x');
    expect(buildProjectBrief(dir).seen.at(-1)).toBe('backup/main.py');
  });
});

test('nenhum programa chamado pelo Jarvis pisca uma janela de terminal', () => {
  const src = path.resolve('src');
  const files = fs.readdirSync(src, { recursive: true }).map(String).filter((f) => f.endsWith('.js'));
  const bad = [];
  // Estes existem para aparecer: pastas, navegador e a janela que a pessoa pediu
  const SHOWN = /explorer\.exe|['"]wt\.exe['"]|OPENER|spawn\((file|browser), |'(pgrep|sh|du|pkill)'/;
  for (const f of files) {
    const text = fs.readFileSync(path.join(src, f), 'utf-8');
    if (!/child_process/.test(text)) continue;
    for (const m of text.matchAll(/(?<![.\w])(execSync|execFileSync|spawnSync|spawn|execFile)\(/g)) {
      const line = text.slice(text.lastIndexOf('\n', m.index) + 1, m.index);
      const call = text.slice(m.index, m.index + 900);
      if (/^\s*(\*|\/\/)/.test(line) || SHOWN.test(call.slice(0, 160)) || /windowsHide/.test(call)) continue;
      bad.push(`${f}: ${call.slice(0, 80)}`);
    }
  }
  expect(bad).toEqual([]);
});
