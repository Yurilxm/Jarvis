import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { PanelHub } from '../src/painel/hub.js';
import { forgetChat } from '../src/pc/chat.js';
import { spelled } from '../src/pc/contacts.js';
import { pcRequest } from '../src/pc/requests.js';
import { notePower, pendingPower } from '../src/pc/shutdown.js';
import { systemRequest } from '../src/pc/system.js';
import { handleText } from '../src/voice/handlers.js';
import { pcAction } from '../src/voice/pc.js';
import { parseConfirmation } from '../src/voice/session.js';

const run = async (r, pc, extra) => { const said = []; const out = await pcAction(r, { speak: async (t) => said.push(t), pc: { windows: true, listApps: async () => [], ...pc }, ...extra }); return { ...out, said: said.join(' ') }; };

describe('fechar programas', () => {
  test.each([
    ['Fecha agora o WhatsApp, por favor.', { alvo: 'whatsapp' }], ['Fecha o Google pra mim. O Chrome.', { alvo: 'google chrome' }],
    ['fecha o discord e o whatsapp', { alvo: 'discord', mais: ['whatsapp'] }], ['fecha o Google', { alvo: 'google chrome' }],
    ['Fecha o Discord pra mim, por favor.', { alvo: 'discord' }],
  ])('%s', (said, expected) => expect(pcRequest(said)).toMatchObject({ acao: 'fechar', ...expected }));
  test('dois nomes, uma resposta para cada; nome repetido fecha uma vez', async () => {
    const closeApp = jest.fn(async (n) => (n === 'discord' ? 1 : 0));
    expect((await run(pcRequest('fecha o discord e o whatsapp'), { closeApp })).said).toBe('Fechei o Discord. Não achei Whatsapp aberto.');
    closeApp.mockClear();
    await run(pcRequest('Fecha o Google pra mim. O Chrome.'), { closeApp });
    expect(closeApp).toHaveBeenCalledTimes(1);
  });
  test('navegador com várias abas: pergunta uma vez, com a conta, e o sim fecha', async () => {
    const closeApp = jest.fn(async () => 1);
    const pc = { closeApp, browserTabs: async (n) => (n === 'brave' ? 5 : 1) };
    const asked = await run(pcRequest('fecha o Brave'), pc);
    expect(asked.question).toBe('Fecho o Brave, com 5 abas abertas?');
    expect(closeApp).not.toHaveBeenCalled();
    expect((await run(asked.match.request, pc, { confirmed: true })).said).toBe('Fechei o Brave.');
    expect((await run(pcRequest('fecha o Discord e o Brave'), pc)).question).toMatch(/Brave, com 5/);
    expect((await run(pcRequest('fecha o Chrome'), pc)).said).toMatch(/^Fechei o/);
  });
  test('"fecha tudo" diz o que vai fechar, poupa a exceção e conta o que ficou', async () => {
    const openWindows = async () => [{ h: '1', nome: 'Discord', p: 'Discord', t: '' }, { h: '2', nome: 'Google Chrome', p: 'chrome', t: '' }, { h: '3', nome: 'Bloco de notas', p: 'notepad', t: '' }];
    const closeWindows = jest.fn(async () => ['3']);
    const asked = await run(pcRequest('fecha tudo menos o Chrome'), { openWindows, closeWindows });
    expect(asked.question).toBe('Fecho estes 2 programas: Discord, Bloco de notas? O painel e o terminal ficam.');
    expect(closeWindows).not.toHaveBeenCalled();
    expect((await run(asked.match.request, { closeWindows }, { confirmed: true })).said).toMatch(/Ainda está aberto: Bloco de notas/);
    expect(closeWindows).toHaveBeenCalledWith(['1', '3']);
  });
  test('o terminal pergunta antes e diz quais abas vão junto', async () => {
    const terminalTabs = async () => [['npm test', 'Windows PowerShell']];
    const r = await run(pcRequest('Eu queria fechar o meu PowerShell. Você consegue?'), { terminalWindows: async () => ['9'], terminalTabs });
    expect(r.question).toBe('Fecho uma janela do terminal, com 2 abas: npm test; Windows PowerShell? O que estiver rodando em todas elas para.');
    expect((await run({ acao: 'ver-terminais' }, { terminalTabs })).said).toMatch(/^Vejo uma janela do terminal, com 2 abas/);
    expect((await run({ acao: 'ver-terminais' }, { terminalTabs: async () => [] })).said).toBe('Não há terminal aberto.');
  });
});

describe('desligar o computador', () => {
  const TALE = 'Desligar o PC. E aí eu ia tentar ligar pelo telefone pra ver como que é. E outra coisa, eu ia até perguntar, você conseguiu ver de ligar e desligar o meu monitor, desligar e ligar o meu mouse?';
  test('só vale quando a frase é só isso', () => {
    for (const t of ['desliga o PC', 'Desliga o computador pra mim, por favor.', 'pode desligar o computador agora']) expect([t, pcRequest(t)?.acao]).toEqual([t, 'desligar']);
    for (const t of [TALE, 'desliga o PC quando o jogo acabar de baixar', 'reinicia o computador e aí eu ia ver']) expect([t, pcRequest(t)?.acao]).not.toEqual([t, expect.stringMatching(/^(desligar|reiniciar)$/)]);
  });
  test('nem por sugestão da IA em conversa comprida', async () => {
    const power = jest.fn();
    const r = await handleText('desliga o computador', { execute: true, fromAI: true, dito: TALE, projects: [], hasTerminal: false, speak: async () => {}, pc: { windows: true, power } });
    expect(r.action).toBe('unknown');
  });
  test('recusa comprida é "não", e a pergunta "vai desligar?" tem resposta', async () => {
    const asks = 'Desligo o computador em um minuto? Salve o que estiver aberto.';
    expect(parseConfirmation('Jarvis, eu quero que cancele. Eu não quero desligar o computador.', asks)).toBe(false);
    expect(parseConfirmation('sim, pode desligar', asks)).toBe(true);
    expect(parseConfirmation('não quero esse, manda para a Ana', 'Envio para Bia: “oi”?')).toBeNull();
    expect(parseConfirmation('quero que cancele', 'Cancelo a mensagem agendada?')).not.toBe(false);

    const power = jest.fn(async () => true);
    const ask = 'Eu só quero que você me informe sim ou não. Você vai desligar o PC? Eu não quero que desligue.';
    expect((await run(pcRequest(ask), { power })).said).toMatch(/^Não vou desligar/);
    expect(power).toHaveBeenCalledWith('cancelar'); // na dúvida, cancela de verdade
    expect((await run(pcRequest('você vai desligar o PC?'), {})).said).toMatch(/^Não\./);
    notePower('desligar');
    expect(pendingPower()).toMatchObject({ acao: 'desligar' });
    expect((await run(pcRequest('você vai desligar o PC?'), {})).said).toMatch(/^Sim, vai desligar em \d+ segundos/);
    notePower('cancelar');
    expect(pendingPower()).toBeNull();
  });
  test('"não desliga a TV" não é sobre o computador', () => expect(pcRequest('não desliga a TV')).toBeNull());
  test('no painel, a recusa comprida fecha a pergunta sem desligar', async () => {
    const power = jest.fn();
    const hub = new PanelHub({ handle: (t, o) => handleText(t, { ...o, projects: [], focus: async () => null, pc: { windows: true, power } }) });
    const say = async (t) => { hub.say(t); while (hub.busy) await new Promise((r) => setTimeout(r, 2)); return hub.messages.at(-1).texto; };
    expect(await say('desliga o computador')).toMatch(/^Desligo/);
    expect(await say('Jarvis, eu quero que cancele. Eu não quero desligar o computador.')).toBe('Tudo bem, não fiz nada.');
    expect(power).not.toHaveBeenCalled();
  });
});

test('monitor liga e desliga; o mouse explica que não dá', () => {
  expect(systemRequest('liga o monitor')?.acao).toBe('acender-tela');
  expect(systemRequest('desliga o meu monitor pra mim')?.acao).toBe('apagar-tela');
  expect(systemRequest('desliga o mouse')?.acao).toBe('mouse');
});

describe('nome soletrado', () => {
  test.each([["Felipe com dois L's", 'Fellipe'], ['Felipe com dois eles', 'Fellipe'], ['Ana com dois enes', 'Anna'], ['Felipe com PH', 'Phelipe'], ['Fellipe com dois L', 'Fellipe'], ['a Ana com dois filhos', 'a Ana com dois filhos']])('%s', (said, name) => expect(spelled(said)).toBe(name));
  const PEOPLE = ['Felipe Rios', 'Felipe Luz', 'Felipe Academia', 'Fellipe'];
  const drive = jest.fn(async (_, o) => ({ estado: 'ok', nomes: PEOPLE.filter((n) => (o.termos ?? []).some((t) => n.toLowerCase().includes(t.toLowerCase()))) }));
  beforeEach(() => { forgetChat(); drive.mockClear(); });
  const talk = () => { const said = []; return async (t) => { const r = await handleText(t, { execute: true, hasTerminal: false, projects: [], speak: async (x) => said.push(x), interpret: async () => ({ answer: 'IA' }), local: { conversa: { drive, windows: true } } }); return r.question ?? said.at(-1); }; };
  test('"nenhum desses, é o Felipe com dois L\'s" troca a pessoa e mantém o recado', async () => {
    const say = talk();
    expect(await say('Manda mensagem para o Felipe para mim falando e aí?')).toMatch(/^Achei 3/);
    expect(await say("Nenhum desses três é o Felipe com dois L's.")).toBe('Envio para Fellipe, no WhatsApp: “E aí?”?');
  });
  // O Whisper separa em duas frases, com "É" maiúsculo
  test.each(["Nenhum dos três. É o Felipe com dois L's.", "Não. É o Felipe com dois L's.", "Nenhum deles. Quero o Felipe com dois L's."])('%s', async (resposta) => {
    const say = talk();
    await say('Manda mensagem para o Felipe no meu WhatsApp, por favor, falando: Ok, mano, tranquilo.');
    expect(await say(resposta)).toBe('Envio para Fellipe, no WhatsApp: “Ok, mano, tranquilo”?');
  });
  test('desistiu e pediu de novo sem o recado: lembra dele, e confere', async () => {
    const say = talk();
    await say('Manda mensagem para o Felipe para mim falando e aí?');
    expect(await say('nenhum')).toBe('Tudo bem, não enviei nada.');
    expect(await say("Eu quero que mande mensagem pro Felipe pra mim. O nome do contato é Felipe com dois L's.")).toBe('Envio para Fellipe, no WhatsApp: “E aí?”?');
  });
});
