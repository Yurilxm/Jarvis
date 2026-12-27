import fs from 'node:fs';
import { beforeEach, afterEach, describe, expect, jest, test } from '@jest/globals';
import { handleText } from '../src/voice/handlers.js';
import { matchIntent } from '../src/voice/intentMatcher.js';
import { listCollisions, noteCollision } from '../src/voice/collisions.js';
import { rulesFor } from '../src/voice/local.js';
import { checkCollisions } from '../src/audit.js';
import { dropAll, put, snapshot } from '../src/voice/context.js';
import { dataPath } from '../src/config/paths.js';

let log;
const url = process.env.JARVIS_AI_BASE_URL;
const file = () => dataPath('regras-em-disputa.json');
beforeEach(() => { log = jest.spyOn(console, 'log').mockImplementation(() => {}); process.env.JARVIS_AI_BASE_URL = 'http://127.0.0.1:1/v1'; dropAll(); fs.rmSync(file(), { force: true }); });
afterEach(() => { log.mockRestore(); if (url === undefined) delete process.env.JARVIS_AI_BASE_URL; else process.env.JARVIS_AI_BASE_URL = url; });

describe('palpite de palavra-chave', () => {
  const FRASE = 'vê o histórico aí de coisas';
  const go = async (text, reply, extra = {}) => {
    const run = jest.fn(async () => ({ code: 0, lines: ['ok'], cancelled: false }));
    const r = await handleText(text, { execute: true, hasTerminal: false, projects: [], focus: async () => null, speak: async () => {}, interpret: async () => reply, run, openWindow: jest.fn(() => ({ ok: true })), ...extra });
    return { r, run };
  };
  test('a frase usada aqui é mesmo só um palpite', () => expect(matchIntent(FRASE)).toMatchObject({ matchedBy: 'keyword' }));

  test.each([['a IA caiu', { error: 'fora do ar' }, {}], ['a IA não viu pedido, escrito no painel', null, { fromKeyboard: true }]])('%s: pergunta em vez de rodar, e o "sim" roda', async (_n, reply, extra) => {
    const { r, run } = await go(FRASE, reply, extra);
    expect(run).not.toHaveBeenCalled();
    expect(r).toMatchObject({ action: 'confirm', question: expect.stringMatching(/^Não tenho certeza\. Seria: .+\?$/) });
    const yes = await go('sim', null, { confirmed: r.match });
    expect(yes.run).toHaveBeenCalledTimes(1);
  });
  test('conversa de fundo não vira nem pergunta', async () => {
    const { r, run } = await go('ontem ele falou do histórico de coisas dele comigo', null);
    expect(run).not.toHaveBeenCalled();
    expect(r.action).toBe('none');
  });
  test('frase pronta não depende da IA', async () => {
    const { r, run } = await go('status do projeto', { error: 'fora do ar' });
    expect(run).toHaveBeenCalled();
    expect(r.action).toBe('done');
  });
});

describe('regras em disputa', () => {
  test('anota quem venceu, junta repetidas e conta', () => {
    noteCollision('frase um', ['tv', 'computador'], 1);
    noteCollision('frase dois', ['tv', 'computador', 'tv'], 2);
    expect(noteCollision('só uma', ['tv'])).toBeNull();
    expect(listCollisions()).toEqual([{ venceu: 'tv', tambem: ['computador'], vezes: 2, em: 2, frase: 'frase dois' }]);
  });
  test('sem a frase quando pode ter recado, nome ou segredo', () => {
    for (const r of ['conversa', 'agenda', 'notion', 'lembrete', 'email', 'ditado', 'celular']) noteCollision('FRASE-X', [r, 'computador']);
    noteCollision('o token: FRASE-X', ['site', 'computador']);
    expect(fs.readFileSync(file(), 'utf-8')).not.toContain('FRASE-X');
    expect(listCollisions()).toHaveLength(8);
  });
  test('não cresce sem fim, e arquivo estragado não atrapalha', async () => {
    for (let i = 0; i < 70; i++) noteCollision('x', [`r${i}`, 'computador'], i);
    expect(listCollisions()).toHaveLength(60);
    fs.writeFileSync(file(), '{');
    expect(listCollisions()).toEqual([]);
    expect(await checkCollisions()).toEqual([expect.objectContaining({ nivel: 'ok' })]);
  });
  test('perguntar às regras não muda o que se lembra', () => {
    put('tv', {});
    const before = JSON.stringify(snapshot());
    rulesFor('Chrome na esquerda, VS Code na direita');
    rulesFor('abre o Spotify no computador');
    expect(JSON.stringify(snapshot())).toBe(before);
  });
  test('uma frase de verdade: a vencedora é a que rodou, e a auditoria mostra', async () => {
    const volume = jest.fn(async () => ({ antes: 20, agora: 30, mudo: false }));
    await handleText('bloqueia o computador', { execute: false, projects: [], focus: async () => null, speak: async () => {} });
    await handleText('abre o github', { execute: false, projects: [], focus: async () => null, speak: async () => {}, pc: { volume } });
    const found = listCollisions();
    for (const c of found) expect(c.tambem).not.toContain(c.venceu);
    noteCollision('abre o teste', ['site', 'computador']);
    expect((await checkCollisions())[0]).toMatchObject({ nivel: 'ok', detalhe: expect.stringContaining('site venceu computador') });
  });
});
