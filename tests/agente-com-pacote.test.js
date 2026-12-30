import { afterAll, beforeAll, beforeEach, describe, expect, test } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let home;
let neutral;
let agent;
let pacote;
let base;
let requests;
const old = { dev: process.env.JARVIS_DEV_DIR, neutral: process.env.JARVIS_CONTEXTO_DIR };
const put = (rel, text) => {
  fs.mkdirSync(path.dirname(path.join(home, rel)), { recursive: true });
  fs.writeFileSync(path.join(home, rel), text);
};
beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-agente-'));
  neutral = path.join(home, 'contexto-ia');
  process.env.JARVIS_DEV_DIR = path.join(home, 'dev');
  process.env.JARVIS_CONTEXTO_DIR = neutral;
  agent = await import('../src/workspace/agent.js');
  pacote = await import('../src/contexto/pacote.js');
  base = await import('../src/workspace/personal-context.js');
  requests = await import('../src/workspace/agent-request.js');
});
afterAll(() => {
  process.env.JARVIS_DEV_DIR = old.dev;
  process.env.JARVIS_CONTEXTO_DIR = old.neutral;
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});
beforeEach(() => {
  for (const d of ['dev', 'contexto-ia', 'loja', 'app']) fs.rmSync(path.join(home, d), { recursive: true, force: true });
  put('contexto-ia/nucleo.md', '# Núcleo\n\nO código vence a documentação.');
  for (const t of pacote.TASKS) put(`contexto-ia/roteiros/${t}.md`, `Passos de ${t}`);
  put('contexto-ia/guias/android.md', 'Use adb -s.');
  put('contexto-ia/padroes-arquitetura.md', '## 1. Outbox\ntexto do padrão');
  put('loja/manage.py', '');
  put('loja/CLAUDE.md', 'REGRA-DA-LOJA');
});
const run = async (o = {}, project = 'loja') => {
  const task = await agent.prepareTask({ project: { name: project, path: path.join(home, project) }, goal: 'Criar uma tela', mode: 'planejar', ...o });
  return { ...task, text: fs.readFileSync(task.brief, 'utf-8') };
};

describe('tarefa do agente com o pacote', () => {
  test('leva núcleo, roteiro, ficha e regras, depois das travas da tarefa', async () => {
    const { text, context, args } = await run();
    expect(context.parts.map((p) => p.titulo)).toEqual(['Como trabalhar', 'Roteiro (feature)', 'Ficha viva', 'Regras do projeto (CLAUDE.md)', 'Padrões disponíveis']);
    expect(text).toMatch(/Não faça push nem merge[\s\S]*valem mais[\s\S]*O código vence[\s\S]*Passos de feature[\s\S]*Django/);
    expect(args.join(' ')).not.toMatch(/Criar uma tela|código vence/);
  });

  test('não duplica o que o agente já lê: aponta o arquivo de regras e o dos padrões', async () => {
    const { text } = await run();
    expect(text).not.toMatch(/REGRA-DA-LOJA|texto do padrão/);
    expect(text).toMatch(/recebe o `CLAUDE\.md`[\s\S]*leia o arquivo/);
    expect(text).toContain(path.join(neutral, 'padroes-arquitetura.md'));
    expect(text.match(/Criar uma tela/g)).toHaveLength(1);
  });

  test('sem a pasta de contexto, a tarefa segue e o aviso diz o que faltou', async () => {
    fs.rmSync(neutral, { recursive: true });
    const { text, context } = await run();
    expect(context.notes.join('\n')).toMatch(/nucleo\.md[\s\S]*feature\.md/);
    expect(text).toMatch(/Objetivo: Criar uma tela[\s\S]*Ficha viva/);
  });

  test('pedido comprido não é recusado', async () => {
    expect((await run({ goal: `Corrigir ${'x'.repeat(3000)}` })).text).toContain('x'.repeat(3000));
  });

  test('anotações da base continuam indo, sem segredo, e só aparecem se foram', async () => {
    base.addNote('prefiro TypeScript');
    put('dev/base/contexto-mobile.md', 'Uso Expo.');
    const loja = await run({ goal: 'Deixar com cara de aplicativo' });
    expect(loja.text).toMatch(/Base de contexto[\s\S]*Prefiro TypeScript/);
    expect(loja.text).not.toContain('Uso Expo');
    put('app/package.json', '{"dependencies":{"expo":"1"}}');
    const app = await run({ goal: 'Corrigir o login' }, 'app');
    expect(app.text).toMatch(/Uso Expo[\s\S]*Use adb -s/);
  });
});

describe('roteiro', () => {
  test.each([
    ['Faça uma auditoria de segurança deste projeto', 'auditoria'], ['melhorar o checkout', 'auditoria'], ['Revisar o login', 'auditoria'],
    ['Criar a tela de auditoria', 'feature'], ['Corrigir a revisão de preço', 'feature'], ['Mostrar o melhor preço', 'feature'], [undefined, 'feature'],
  ])('%s: %s', (goal, tipo) => expect(pacote.guessTask(goal, path.join(home, 'loja'))).toBe(tipo));

  test('pasta só com o .git é projeto novo; o roteiro escolhido vale mais, e um inválido não', async () => {
    fs.mkdirSync(path.join(home, 'app/.git'), { recursive: true });
    expect((await run({}, 'app')).context.tipo).toBe('criar');
    expect((await run({ tipo: 'auditoria' })).context.tipo).toBe('auditoria');
    expect((await run({ tipo: '../../segredo' })).context.tipo).toBe('feature');
  });

  test('o tipo acompanha o pedido guardado', () => {
    expect(requests.takeRequest(requests.saveRequest({ projeto: 'x', objetivo: 'y', tipo: 'criar' })).tipo).toBe('criar');
  });
});
