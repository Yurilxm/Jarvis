import { afterEach, describe, expect, test } from '@jest/globals';
import { checkPhrases } from '../src/audit.js';
import { chatRequest, forgetChat, runChat } from '../src/pc/chat.js';
import { timeOf } from '../src/pc/reminders.js';
import { clearFailures, listFailures, noteFailure } from '../src/voice/failures.js';
import { localRequest } from '../src/voice/local.js';
import { parseConfirmation } from '../src/voice/session.js';
import { countRequest, runCount } from '../src/workspace/count.js';

afterEach(() => { forgetChat(); clearFailures(); });
const at = (h, m = 0) => new Date(2026, 11, 25, h, m).getTime();

describe('mensagem com hora quebrada e recado em duas partes', () => {
  test('meia-noite e onze, desejando… e fala…', () => {
    expect(chatRequest('Manda uma mensagem lá no meu WhatsApp para Marisa, meia-noite e onze, desejando feliz natal e fala essa é uma mensagem do Jarvis.', at(0, 8)))
      .toMatchObject({ acao: 'enviar', nome: 'Marisa', texto: 'Feliz natal. Essa é uma mensagem do Jarvis.', em: at(0, 11) });
  });
  test('a hora dentro do recado não agenda', () => {
    const r = chatRequest('manda uma mensagem no WhatsApp pra Marisa dizendo chego meia-noite e dez', at(0, 8));
    expect(r.texto).toBe('Chego meia-noite e dez.');
    expect(r.em).toBeUndefined();
  });
  test.each([['meia noite', 0, 0], ['meia-noite e meia', 0, 30], ['meio dia e vinte e cinco', 12, 25], ['meia noite e 11', 0, 11], ['meia noite e quarenta', 0, 40]])('%s', (said, hora, minuto) => expect(timeOf(said)).toMatchObject({ hora, minuto }));
});

describe('"não, pode apagar"', () => {
  const ASK = 'Mando para a lixeira? Dá para desfazer.';
  test.each([['Não, pode apagar. Pode excluir.', true], ['Não pode apagar', false], ['Não.', false], ['Não, pode deixar', false], ['Não, pode apagar não', false]])('%s', (said, want) => expect(parseConfirmation(said, ASK)).toBe(want));
  test('se não dá para desfazer, o "não" vence', () => expect(parseConfirmation('Não, pode apagar.', 'Excluo a conversa? Lá não dá para desfazer.')).toBe(false));
  test('sem pergunta em aberto não vira sim', () => expect(parseConfirmation('Não, pode apagar.')).not.toBe(true));
});

describe('pergunta sobre a pasta de projetos', () => {
  const said = 'Na minha pasta de projetos, quantos projetos tem no total e quantos deles tem Readme?';
  const list = () => [{ name: 'a', path: '/a' }, { name: 'b', path: '/b' }, { name: 'c', path: '/c' }];
  test('responde com números em vez de abrir o README', () => {
    expect(localRequest(said)).toMatchObject({ tipo: 'contagem', pedido: { total: true, readme: true } });
    expect(runCount({ readme: true }, { list, has: (p) => p !== '/b' })).toBe('São 3 projetos na sua pasta. 2 têm README. Sem README: b.');
    expect(runCount({ readme: false }, { list })).toBe('São 3 projetos na sua pasta: a, b e c.');
    expect(runCount({ readme: true }, { list: () => [] })).toMatch(/Não achei/);
  });
  test.each(['mostra o readme do Nick site', 'quais projetos eu tenho', 'quais projetos têm alterações', 'quantos commits tem o projeto'])('não é contagem: %s', (s) => expect(countRequest(s)).toBeNull());
});

describe('auditoria mostra só o que ainda importa', () => {
  test('frase já entendida some; pedido que falhou aparece com o motivo, por uma semana', async () => {
    noteFailure('abre o painel', 'não entendi');
    expect(await checkPhrases({ known: () => true })).toEqual([expect.objectContaining({ nivel: 'ok' })]);
    noteFailure('manda oi pra Marisa', 'não deu certo: Há mais de uma conversa.');
    const [bad] = await checkPhrases({ known: () => true });
    expect(bad).toMatchObject({ nivel: 'atencao', titulo: 'Pedido que não deu certo' });
    expect(bad.detalhe).toMatch(/Há mais de uma/);
    clearFailures();
    noteFailure('manda oi pra Marisa', 'não deu certo: x', Date.now() - 8 * 864e5);
    expect((await checkPhrases({ known: () => true }))[0].nivel).toBe('ok');
  });
  test('envio que falha fica anotado', async () => {
    await runChat({ acao: 'enviar', app: 'whatsapp', nome: 'Marisa', certo: true, texto: 'oi', dito: 'manda oi pra Marisa' }, { confirmed: true, windows: true, drive: async () => ({ estado: 'repetido' }) });
    expect(listFailures()).toEqual([expect.objectContaining({ frase: 'manda oi pra Marisa', motivo: expect.stringMatching(/^não deu certo/) })]);
  });
});
