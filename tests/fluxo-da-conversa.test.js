import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { forgetChat } from '../src/pc/chat.js';
import { rememberNick } from '../src/pc/contacts.js';
import { forgetPhone } from '../src/phone/requests.js';
import { continuesTalk, forgetFollowup, noteRequest, retryOf, saidTurnOff, soundsLikeBye } from '../src/voice/followup.js';
import { forgetTopic, handleText } from '../src/voice/handlers.js';
import { opensPanel } from '../src/voice/local.js';

const PROJECTS = [{ name: 'Loja_azul', path: '/p/Loja_azul' }, { name: 'topx', path: '/p/topx' }];
let said; let sent; let drive; let ran;
/** Uma conversa inteira pelo mesmo caminho da voz. `phone` responde pelo celular. */
function talk({ phone = () => 'ok' } = {}) {
  let pending;
  return async (text, extra = {}) => {
    const r = await handleText(text, {
      execute: true, hasTerminal: false, projects: PROJECTS, pending, speak: async (t) => { said.push(t); },
      interpret: async () => ({ answer: 'Não tenho acesso a isso.' }),
      run: async (argv) => { ran.push(argv.join(' ')); return { code: 0, lines: ['Resumo: Tudo certo.'] }; },
      openWindow: () => ({ ok: true, message: '' }), show: async () => false, focus: async () => null, system: async () => ({ ok: true, speech: 'ok' }),
      toPhone: async (what) => { sent.push(what); return phone(what); }, local: { conversa: { drive, windows: true, read: async (s) => (/bundão/.test(s) ? { acao: 'enviar', recado: 'Você é um bundão' } : null) } }, ...extra,
    });
    pending = r.action === 'confirm' ? { ...r.match, pergunta: r.question } : undefined;
    return r;
  };
}
beforeEach(() => { said = []; sent = []; ran = []; drive = jest.fn(async (app, o) => ({ estado: 'ok', nomes: ['Yvo', 'Marisa Souza', 'Marisa Lima'] })); forgetChat(); forgetPhone(); forgetFollowup(); forgetTopic(); });
const lastSent = () => { const { acao, alvo } = sent.at(-1) ?? {}; return [acao, alvo]; };

describe('o assunto continua no celular', () => {
  test('tempo de tela → "abre as configurações nessa parte" → "entra na opção tela"', async () => {
    const say = talk();
    await say('Coloca o tempo de tela do meu celular em 2 minutos.');
    await say('Tá, agora abre as configurações nessa parte pra eu ver se realmente está 2 minutos.');
    expect(lastSent()).toEqual(['ajustes', 'tela']);
    await say('Agora entra na opção tela.');
    expect(sent).toHaveLength(3);
    expect(lastSent()).toEqual(['ajustes', 'tela']);
  });
  test('"clica lá na tela no meu celular" não abre o último aplicativo', async () => {
    const say = talk();
    await say('abre o WhatsApp no celular');
    await say('Isso, clica lá na tela no meu celular.');
    expect(lastSent()).toEqual(['ajustes', 'tela']);
    await say('abre as configurações de som do celular');
    expect(lastSent()).toEqual(['ajustes', 'som']);
  });
  test('sem falar de celular antes, configurações é o computador', async () => {
    await talk()('abre as configurações de tela', { pc: { windows: true, openSettings: async () => true, openUrl: async () => true, run: async () => 'ok' } }).catch(() => {});
    expect(sent).toEqual([]);
  });
  test('"pronto, permiti" repete o pedido que esperava a permissão', async () => {
    let allowed = false;
    const say = talk({ phone: () => (allowed ? 'Você tem 3 notificações.' : 'Abri a permissão no celular. Ligue o Jarvis e me peça de novo.') });
    await say('tem alguma notificação no meu celular?');
    allowed = true;
    await say('Pronto, permiti ir lá. Vê agora se você consegue ver.');
    expect(sent).toHaveLength(2);
    expect(said.at(-1)).toMatch(/3 notificações/);
  });
});

describe('repetir o último pedido', () => {
  test('frase que só continua a conversa não conta como falha na auditoria', () => {
    expect(continuesTalk('Pronto, permiti ir lá. Vê agora se você consegue ver.')).toBe(true);
    expect(continuesTalk('abre o blabla xis')).toBe(false);
  });
  test('só o que é seguro repetir', () => {
    noteRequest({ texto: 'faz o check', intent: 'check', resposta: 'ok' });
    expect(retryOf('tenta de novo')).toBe('faz o check');
    expect(retryOf('pronto, já fiz')).toBeNull(); // nada estava esperando
    noteRequest({ texto: 'manda oi pra Ana', intent: 'local', tipo: 'conversa', resposta: 'falta uma permissão' });
    expect(retryOf('tenta de novo')).toBeNull();
    noteRequest({ texto: 'quantas notificações', intent: 'local', tipo: 'celular', resposta: 'Falta uma permissão.' }, Date.now() - 11 * 60 * 1000);
    expect(retryOf('pronto, permiti')).toBeNull();
  });
});

describe('mensagem pedida com todas as letras', () => {
  const enviadas = () => drive.mock.calls.filter(([, o]) => o.op === 'enviar').map(([, o]) => [o.nome, o.texto]);
  test('mesmo com o contato certo, mostra a prévia e só envia com o "sim"', async () => {
    rememberNick('irmao', 'Yvo');
    const say = talk();
    const yes = async (r) => { expect(r.action).toBe('confirm'); return say('', { confirmed: r.match }); };
    const first = await say('manda mensagem pro meu irmão dizendo cheguei');
    expect(first.question).toBe('Envio para Yvo, no WhatsApp: “Cheguei”?');
    expect(enviadas()).toEqual([]);
    await yes(first);
    expect(enviadas()).toEqual([['Yvo', 'Cheguei']]);
    expect(said.at(-1)).toBe('Enviei para Yvo.');
    await yes(await say('Tá, agora manda lá pra ele. Você é um bundão.'));
    expect(enviadas().at(-1)).toEqual(['Yvo', 'Você é um bundão.']);
    // Mudou "ele é" para "você é": confere antes
    expect((await say('tem como você mandar que ele é um cara legal?')).question).toBe('Envio para Yvo, no WhatsApp: “Você é um cara legal.”?');
    expect(enviadas()).toHaveLength(2);
  });
  test('nome parecido, eco e texto perguntado continuam com pergunta', async () => {
    const say = talk();
    expect((await say('manda mensagem pro Ivo dizendo cheguei')).action).toBe('confirm');
    forgetChat();
    const again = talk();
    await again('', { confirmed: (await again('manda mensagem pro Yvo dizendo oi')).match });
    expect((await again('manda mensagem pro Yvo dizendo oi')).action).toBe('confirm'); // o mesmo recado, de novo
    forgetChat();
    const other = talk();
    await other('manda mensagem pro Yvo');
    expect((await other('estou quase chegando')).action).toBe('confirm'); // pode não ser o recado
    expect(enviadas()).toHaveLength(1);
  });
  test('sugestão da IA nunca envia sozinha', async () => {
    const say = talk();
    const r = await say('avisa o Yvo aí que cheguei em casa bem', { fromAI: true, dito: 'x' });
    expect(r.action).not.toBe('done');
    expect(enviadas()).toEqual([]);
  });
});

test('"desligar" ouvido errado encerra; frase com complemento, não', () => {
  for (const t of ['Deixa de ligar.', 'Deixe ligar. Deixe ligar.', 'Deixe ligar']) expect(saidTurnOff(t)).toBe(true);
  for (const t of ['deixa ligar o ventilador', 'deixa eu ver', 'pode ligar o servidor']) expect(saidTurnOff(t)).toBe(false);
  expect(soundsLikeBye('Tchau.')).toBe(true);
  expect(soundsLikeBye('tchau, apaga tudo')).toBe(false);
});

test('o painel abre por qualquer nome dele', () => {
  for (const t of ['Abre o pairel.', 'abrir Jarvis', 'abre o onboarding', 'abre a interface', 'Abrir assistente pessoal', 'abre o painéu', 'mostra o dashboard', 'abre o meu assistente']) expect([t, opensPanel(t)]).toEqual([t, true]);
  for (const t of ['abre o papel de parede', 'abre a interface do projeto topx', 'abre o assistente do Google', 'abre o painel de controle']) expect([t, opensPanel(t)]).toEqual([t, false]);
});

describe('análise de outros projetos', () => {
  test('perguntou se consegue: responde e pergunta qual; o nome roda', async () => {
    const say = talk();
    await say('Tá. E você pode fazer auditoria de outros projetos meu?');
    expect(ran).toEqual([]);
    expect(said.at(-1)).toMatch(/^Consigo.*Em qual\?/);
    await say('Loja azul');
    expect(ran).toEqual(['auditoria Loja_azul --no-sync']);
    await say('agora faz o check nele');
    expect(ran.at(-1)).toBe('check --no-sync --sem-ia');
  });
  test('todos os projetos', async () => {
    const say = talk();
    await say('faz o git pull em todos os projetos');
    await say('faz uma auditoria em todos os projetos');
    expect(ran).toEqual(['pull --todos', 'auditoria --todos']);
  });
});
