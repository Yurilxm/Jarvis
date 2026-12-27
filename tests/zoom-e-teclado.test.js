import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { chatRequest, forgetChat, runChat } from '../src/pc/chat.js';
import { favoriteRequest, forgetFavorites, runFavorite } from '../src/pc/favorites.js';
import { pointerLine } from '../src/pc/pointer.js';
import { pcRequest } from '../src/pc/requests.js';

test('atalhos do celular: só os da lista', () => {
  expect(pointerLine({ tecla: 'copiar' })).toBe('atalho 17 67');
  expect(pointerLine({ tecla: 'ctrl-enter' })).toBe('atalho 17 13');
  expect(pointerLine({ tecla: 'enter' })).toBe('tecla 13');
  for (const tecla of ['constructor', 'alt-f4', '17 67', '', null, ['copiar', 'x']]) expect(pointerLine({ tecla })).toBeNull();
});

describe('"E aí, mano. Tranquilo?"', () => {
  beforeEach(forgetChat);
  const drive = jest.fn(async (_, o) => ({ estado: 'ok', nomes: o.op === 'buscar' ? ['Bruno'] : undefined }));
  const go = async (t) => { const r = chatRequest(t); return runChat({ ...r, dito: t }, { drive, windows: true }); };
  test.each(['Fala aí, aí, mano. Tranquilo?', 'Fala e aí, mano. Tranquilo?', 'Fala I aí, mano. Tranquilo?'])('%s', (said) =>
    expect(chatRequest(`Manda mensagem pro Bruno pra mim, por favor. ${said}`)).toMatchObject({ nome: 'Bruno', partes: ['E aí, mano', 'Tranquilo?'] }));
  test('"você esqueceu o e aí" oferece mandar o que faltou, para a mesma pessoa', async () => {
    const { pedido } = await go('Manda mensagem pro Bruno falando tranquilo?');
    expect((await runChat(pedido, { drive, windows: true, confirmed: true })).fala).toMatch(/^Enviei para Bruno/);
    const r = await go('Você esqueceu o "I aí". Fala "I aí, mano". Aí embaixo era o "Tranquilo".');
    expect(r.pergunta).toBe('Envio para Bruno, no WhatsApp: “E aí, mano”?');
  });
  test('sem envio recente, "esqueceu" não é sobre mensagem', () => expect(chatRequest('você esqueceu o "e aí"')).toBeNull());
});

describe('ChatGPT nos favoritos', () => {
  beforeEach(forgetFavorites);
  const list = [{ nome: 'ChatGPT', url: 'https://chatgpt.com/', pasta: 'IA' }, { nome: 'Kanban', url: 'https://k.example/', pasta: 'Trabalho' }];
  const read = () => list;
  test.each(['Abre o meu chat, por favor.', 'Abre meu chat GPT, por favor.', 'abre o ChatGPT', 'Está no Chrome. Vai lá na minha barra de favoritos e abre meu chat de APT.'])('%s', async (said) => {
    expect(pcRequest(said)).toBeNull();
    const open = jest.fn(async () => true);
    expect((await runFavorite(favoriteRequest(said, { read }), { read, open })).fala).toBe('Abri o ChatGPT no Chrome.');
    expect(open).toHaveBeenCalledWith('https://chatgpt.com/');
  });
  test('"está dentro de…" responde à lista de pastas', async () => {
    await runFavorite({ acao: 'pasta', alvo: 'kanban' }, { read });
    expect(favoriteRequest('Isso. Está dentro de Trabalho.', { read })).toEqual({ acao: 'abrir', alvo: 'Kanban', pasta: 'Trabalho' });
  });
  test('conversa com uma pessoa não é o ChatGPT', () => expect(favoriteRequest('abre o chat da Ana', { read })).toBeNull());
});
