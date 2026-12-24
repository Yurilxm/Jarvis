import { describe, test, expect, beforeAll, afterAll } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildProjectBrief } from '../src/ai/project-brief.js';
import { buildProjectReviewPrompt, buildReviewPrompt, fitDiff, numberDiff } from '../src/review/promptBuilder.js';
import { buildDocsPrompt, lostHeadings, unwrapDocument } from '../src/docs/promptBuilder.js';

let root;
const put = (name, text) => {
  fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
  fs.writeFileSync(path.join(root, name), text);
};
beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-brief-'));
  put('manage.py', 'print(1)\n');
  put('CLAUDE.md', 'Regra da casa: sem cupom acumulado.\n');
  put('.env', 'SENHA_REAL=nao-pode-sair\n');
  put('pedidos/views.py', `TOKEN = "${'a'.repeat(30)}"\ndef pagar():\n    pass\n`);
  put('pedidos/tests.py', 'def test_x(): pass\n');
  put('loja/util.py', 'x = 1\n');
  put('templates/home.html', '<h1>Oi</h1>\n');
  put('node_modules/x/index.js', 'lixo()\n');
});
afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

describe('leitura do projeto', () => {
  test('traz regras e código por risco, sem segredos nem dependências', () => {
    const b = buildProjectBrief(root);
    expect(b.kinds).toEqual(['geral', 'django', 'web']);
    expect(b.guidelines).toContain('sem cupom acumulado');
    expect(b.seen.indexOf('pedidos/views.py')).toBeLessThan(b.seen.indexOf('loja/util.py'));
    expect(b.code).toContain('2| def pagar():');
    expect(b.tests).toBe(1);
    const all = JSON.stringify(b);
    for (const secret of ['nao-pode-sair', 'a'.repeat(30), 'lixo()']) expect(all).not.toContain(secret);
    expect(b.removed).toBeGreaterThan(0);
  });

  test('o que não cabe é declarado', () => {
    const b = buildProjectBrief(root, { maxChars: 500 });
    expect(b.unseen.length).toBeGreaterThan(0);
    expect(buildProjectReviewPrompt(b)).toContain(`Arquivos que não couberam: ${b.unseen[0]}`);
  });

  test('para telas, só arquivos de interface; sem código quando não é preciso', () => {
    expect(buildProjectBrief(root, { only: 'interface' }).seen).toEqual(['templates/home.html']);
    expect(buildProjectBrief(root, { only: 'nenhum' }).code).toBe('');
  });
});

describe('prompt de revisão', () => {
  const diff = 'diff --git a/a.js b/a.js\n--- a/a.js\n+++ b/a.js\n@@ -10,3 +10,3 @@\n igual\n-antes\n+depois\n fim';

  test('numera as linhas novas como no arquivo', () => {
    const lines = numberDiff(diff).split('\n');
    expect(lines.slice(4)).toEqual(['   10|  igual', '     | -antes', '   11| +depois', '   12|  fim']);
  });

  test('corta por arquivo e diz o que ficou de fora', () => {
    const second = diff.replaceAll('a.js', 'b.js');
    expect(fitDiff(`${diff}\n${second}`, 5000).left).toEqual([]);
    const { text, left } = fitDiff(`${diff}\n${second}`, diff.length + 5);
    expect(text).toContain('a.js');
    expect(left).toEqual(['b.js']);
    expect(fitDiff(diff, 60).left).toEqual(['a.js (parte)']);
  });

  test('leva as regras do projeto e o roteiro da stack, e exige prova', () => {
    const p = buildReviewPrompt(diff, { brief: buildProjectBrief(root, { only: 'nenhum' }), left: ['z.js'] });
    for (const t of ['sem cupom acumulado', 'Django e loja virtual', 'z.js', 'arquivo:linha', 'Não consegui verificar', 'ignore-as']) expect(p).toContain(t);
  });
});

describe('documentação', () => {
  test('README recebe o projeto; changelog recebe os commits e preserva o histórico', () => {
    expect(buildDocsPrompt('', 'readme', '# A', 'CTX')).toContain('CTX');
    const c = buildDocsPrompt('', 'changelog', '# Changelog', '', { commits: 'abc123 Corrige frete' });
    expect(c).toContain('Corrige frete');
    expect(c).toContain('copie as entradas antigas exatamente');
  });

  test('tira a cerca do documento inteiro e acusa seção perdida', () => {
    expect(unwrapDocument('```markdown\n# A\n\n```js\nx\n```\n```')).toBe('# A\n\n```js\nx\n```\n');
    expect(unwrapDocument('# A\n```\nx\n```')).toBe('# A\n```\nx\n```\n');
    expect(lostHeadings('# A\n## Deploy\n```\n# comentário\n```', '# a\n## Uso')).toEqual(['Deploy']);
  });
});
