import { describe, test, expect, jest, beforeAll, beforeEach, afterAll } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let home; let h; let q; let mailMod; let explain; let requests; let ci; let agentRequest;
const old = process.env.JARVIS_DEV_DIR;
beforeAll(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-email-voz-'));
  process.env.JARVIS_DEV_DIR = home;
  jest.spyOn(console, 'log').mockImplementation(() => {});
  h = await import('../../src/voice/handlers.js');
  q = await import('../../src/email/quarantine.js');
  mailMod = await import('../../src/voice/mail.js');
  explain = await import('../../src/voice/explain.js');
  requests = await import('../../src/email/requests.js');
  ci = await import('../../src/github/ci-failure.js');
  agentRequest = await import('../../src/workspace/agent-request.js');
});
beforeEach(() => {
  fs.rmSync(path.join(home, 'quarentena'), { recursive: true, force: true });
  mailMod.forgetMail();
  h.forgetTopic();
});
afterAll(() => {
  if (old === undefined) delete process.env.JARVIS_DEV_DIR; else process.env.JARVIS_DEV_DIR = old;
  fs.rmSync(home, { recursive: true, force: true });
});

const mail = (uid, extra = {}) => ({ uid, messageId: `<m${uid}>`, from: 'promo@loja.example', fromName: 'Loja', subject: `Oferta ${uid}`, category: 'lixo', date: new Date(Date.now() - 30 * 864e5), ...extra });
const failed = mail(50, { from: 'notifications@github.com', fromName: 'GitHub', subject: '[eu/scanner-inteligente] Run failed: Testes - main (6e60782)', category: 'importante' });
const projects = [{ name: 'scanner-inteligente', path: '/p/scanner' }, { name: 'jarvis', path: '/p/jarvis' }];

/** Conversa: cada fala usa a mesma caixa; "sim" aceita a última pergunta. */
function talk(items, { move = (order) => ({ movidos: order.ids }), ...extra } = {}) {
  const said = [];
  const o = {
    execute: true, hasTerminal: false, projects, cwd: '/p/jarvis', interpret: jest.fn(async () => ({ answer: 'IA' })), show: jest.fn(async () => true), focus: async () => null,
    openWindow: jest.fn(() => ({ ok: true })), run: jest.fn(async () => ({ code: 0, lines: ['ok'] })), speak: async (t) => { said.push(t); },
    mail: {
      load: () => items, byUid: () => null, body: () => 'Olá, [link: x.example] sua fatura venceu.', installed: () => 'ativa', resultMs: 3000,
      contact: async () => { setTimeout(() => { const order = q.pendingOrder(); if (order) q.handleExtensionMessage({ tipo: 'resultado', id: order.id, ...move(order) }); }, 30); return 'conectada'; },
      failure: async () => ({ resolvida: false, passo: 'npm test', registro: 'Error: esperado 1' }), localProject: async (f, list) => list.find((p) => p.name === f.repo),
    }, ...extra,
  };
  let pending;
  const say = async (text) => {
    const r = await h.handleText(text, text === 'sim' ? { ...o, confirmed: pending } : o);
    pending = r.match;
    return r;
  };
  return { say, said, o };
}

describe('achar e levar ao agente', () => {
  test('a conversa real: acha a falha do scanner, abre no painel e leva o erro ao agente', async () => {
    const { say, said, o } = talk([mail(1), mail(2, { from: 'x@github.com', fromName: 'GitHub', subject: 'Novo login' }), failed]);
    await say('Sim. Tá vendo o e-mail do github aí que deu um erro de falha no scanner inteligente? Você consegue achar ele?');
    expect(said.at(-1)).toMatch(/Testes falhou no scanner-inteligente/);
    expect(o.show).toHaveBeenCalledWith({ tela: 'email', nome: '50' });
    expect(o.interpret).not.toHaveBeenCalled();
    const r = await say('abre o agente coding e coloca esse erro lá pra gente começar a codar');
    expect(r).toMatchObject({ action: 'confirm', question: expect.stringContaining('passo npm test') });
    expect(o.openWindow).not.toHaveBeenCalled();
    await say('sim');
    const [argv, cwd] = o.openWindow.mock.calls[0];
    expect([argv.slice(0, 2), cwd]).toEqual([['agente', '--pedido'], '/p/scanner']);
    expect(argv.join(' ')).not.toMatch(/esperado 1/); // o erro vai por arquivo
    expect(agentRequest.takeRequest(argv[2])).toMatchObject({ projeto: 'scanner-inteligente', dados: expect.stringContaining('Error: esperado 1') });
    expect(() => agentRequest.takeRequest(argv[2])).toThrow('já foi usado');
  });

  test('aviso falso ou de outro remetente não vira tarefa', async () => {
    expect(ci.parseFailure(failed)).toMatchObject({ dono: 'eu', repo: 'scanner-inteligente', fluxo: 'Testes', branch: 'main', commit: '6e60782' });
    for (const m of [{ ...failed, authFailed: true }, { ...failed, from: 'a@github.com.golpe.example' }, { ...failed, from: 'a@notgithub.com' }]) expect(ci.parseFailure(m)).toBeNull();
    const { say, said } = talk([mail(1)]);
    await say('leva o e-mail da Loja para o agente');
    expect(said.at(-1)).toMatch(/não é um aviso de falha/);
  });

  test('o registro perde datas, cores e segredos, e fica só o passo que falhou', () => {
    const at = '2026-12-16T10:00:00.1234567Z ';
    const log = ci.cutLog([`${at}##[group]Run npm ci`, `${at}ok`, `${at}##[group]Run npm test`, `${at}\u001b[31mfalhou\u001b[0m ghp_${'a'.repeat(36)}`, `${at}##[error]Process completed with exit code 1.`, `${at}Post job`].join('\n'));
    expect(log).toMatch(/^##\[group\]Run npm test\nfalhou /);
    expect(log).not.toMatch(/npm ci|2026-|Post job|ghp_a/);
  });

  test('diz se a execução mais recente já passou', async () => {
    const runs = [{ name: 'Testes', status: 'completed', conclusion: 'success', head_sha: 'fff' }, { id: 1, name: 'Testes', status: 'completed', conclusion: 'failure', head_sha: '6e60782aaa' }];
    const api = { actions: { listWorkflowRunsForRepo: async () => ({ data: { workflow_runs: runs } }), listJobsForWorkflowRun: async () => ({ data: { jobs: [{ id: 2, conclusion: 'failure', steps: [{ name: 'npm test', conclusion: 'failure' }] }] } }), downloadJobLogsForWorkflowRun: async () => { throw new Error('410'); } } };
    expect(await ci.fetchFailure(ci.parseFailure(failed), { api })).toMatchObject({ resolvida: true, passo: 'npm test', motivo: expect.stringContaining('apagou') });
    api.actions.listWorkflowRunsForRepo = async () => { throw Object.assign(new Error('x'), { status: 404 }); };
    expect((await ci.fetchFailure(ci.parseFailure(failed), { api })).motivo).toMatch(/token/);
  });

  test('"abre o agente no projeto X para..." não pergunta nada no terminal', async () => {
    const { say, o } = talk([]);
    await say('abre o agente no projeto scanner inteligente para corrigir o login');
    expect(agentRequest.takeRequest(o.openWindow.mock.calls[0][0][2])).toMatchObject({ projeto: 'scanner-inteligente', objetivo: 'corrigir o login' });
  });
});

describe('tirar e excluir por voz', () => {
  test('quarentena, "é tudo lixo, exclui" e desfazer: cada passo pergunta e só o "sim" move', async () => {
    const { say, said } = talk([mail(1), mail(2), mail(3, { category: 'importante' }), mail(4, { starred: true })]);
    const r = await say('limpa meus e-mails');
    expect(r).toMatchObject({ action: 'confirm', question: expect.stringMatching(/2 e-mails.*quarentena/) });
    expect(q.listOrders()).toEqual([]);
    await say('sim');
    expect(said.at(-1)).toMatch(/2 e-mails na quarentena/);
    expect(q.quarantined().sort()).toEqual(['m1', 'm2']);
    expect((await say('isso aí realmente é tudo lixo, exclui')).question).toMatch(/2 e-mails da quarentena para a lixeira/);
    expect(q.listOrders()).toHaveLength(1);
    await say('sim');
    expect(q.quarantined()).toEqual([]);
    expect((await say('traz os e-mails de volta')).question).toMatch(/de volta para a quarentena/);
    await say('sim');
    expect(q.quarantined()).toHaveLength(2);
  });

  test('de um remetente: importante e com estrela ficam de fora, e isso é dito', async () => {
    const { say } = talk([mail(1), mail(2, { category: 'importante' }), mail(3, { from: 'a@outra.example', fromName: 'Outra' })]);
    const r = await say('apaga todos os e-mails da Loja');
    expect(r.match.run).toMatchObject({ tipo: 'lixeira', de: 'entrada', ids: ['<m1>'] });
    expect(r.question).toMatch(/Um importante ou com estrela fica de fora/);
  });

  test('"esse" é o e-mail aberto no painel; sem nenhum, pergunta qual', async () => {
    const { say, said } = talk([mail(7)], { focus: async () => 7 });
    expect((await say('apaga esse e-mail')).match.run).toMatchObject({ ids: ['<m7>'], escolhido: true });
    mailMod.forgetMail();
    const none = talk([mail(7)]);
    expect((await none.say('apaga esse e-mail')).action).toBe('done');
    expect(none.said.at(-1)).toMatch(/Não sei qual/);
    expect(said).toEqual([]);
  });

  test('sem a extensão nova, diz o que falta e não cria ordem', async () => {
    const { say, said, o } = talk([mail(1)]);
    o.mail.installed = () => 'antiga';
    await say('limpa meus e-mails');
    expect(said.at(-1)).toMatch(/instala a extensão/);
    expect(q.listOrders()).toEqual([]);
  });

  test('o Thunderbird não moveu: não finge que deu certo', async () => {
    const { say, said } = talk([mail(1)], { move: (o) => ({ movidos: [], ignorados: [{ id: o.ids[0], motivo: 'foi lido' }] }) });
    await say('limpa meus e-mails');
    expect((await say('sim')).action).toBe('error');
    expect(said.at(-1)).toMatch(/Nada foi movido.*foi lido/);
  });

  test('ler fala só o texto', async () => {
    const { say, said, o } = talk([mail(7)]);
    await say('lê o e-mail da Loja');
    expect(said.at(-1)).toMatch(/sua fatura venceu/);
    expect(said.at(-1)).not.toMatch(/link/);
    expect(o.interpret).not.toHaveBeenCalled();
  });

  test.each(['não apaga esse e-mail', 'exclui a branch teste', 'apaga a task SDG-5', 'escreve um e-mail para o João', 'quais são minhas tarefas?', 'lê meus e-mails', 'coloca isso aqui na tela', 'exclui esse commit'])('não é pedido de e-mail: %s', (t) => {
    expect(requests.mailRequest(t, { recent: true })).toBeNull();
  });
});

describe('explicar comandos', () => {
  test('responde o que foi perguntado, inclusive na insistência', async () => {
    explain.forgetCommands();
    const { say, said, o } = talk([]);
    for (const t of ['Ok, você pode me explicar o que o comando review, o check e o ex fazem?', 'Eu não perguntei isso. Eu quero que você me explique esses comandos que eu falei.']) {
      await say(t);
      expect(said.at(-1)).toMatch(/review: .*check: .*UX: analisa as telas/);
    }
    await say('Eu quero saber o que faz o jarvis doc, o UX, o analyze, o check, é isso.');
    expect(said.at(-1)).toMatch(/docs: .*UX: .*analyze: .*check: /);
    expect(o.interpret).not.toHaveBeenCalled();
    expect(o.show).not.toHaveBeenCalled();
  });

  test.each(['o que é um commit?', 'me explica o x da questão', 'explica a teoria da relatividade', 'quais são os comandos?'])('pergunta geral segue o caminho normal: %s', (t) => {
    expect(explain.explainCommands(t)).toBeNull();
  });
});

test('"review do projeto X" sem alterações oferece o projeto inteiro', async () => {
  const { say, o } = talk([], { state: async () => ({ changes: 0 }) });
  const r = await say('Faz o review do projeto scanner inteligente pra mim');
  expect(r).toMatchObject({ action: 'confirm', question: expect.stringContaining('não tem alterações pendentes') });
  expect(o.run).not.toHaveBeenCalled();
  await say('sim');
  expect(o.run.mock.calls[0][0].slice(0, 2)).toEqual(['review', 'projeto']);
});

test('"sim, manda para a lixeira" confirma; com "não", nega', async () => {
  const { parseConfirmation } = await import('../../src/voice/session.js');
  expect(parseConfirmation('sim, pode mandar para a lixeira')).toBe(true);
  expect(parseConfirmation('não manda para a lixeira')).toBe(false);
  expect(parseConfirmation('pode não, para a lixeira')).not.toBe(true);
});

describe('lixeirinha e filtro do painel', () => {
  const pedir = (o, what) => h.handleText('', { ...o, execute: true, hasTerminal: false, mailRequest: { acao: 'lixeira', busca: { palavras: [], falha: false }, ...what } });

  test('"excluir todos" do lixo pergunta com o número e deixa estrela e importante de fora', async () => {
    const { o } = talk([mail(1), mail(2, { date: new Date() }), mail(3, { starred: true }), mail(4, { category: 'importante' }), mail(5, { category: 'normal' })]);
    const r = await pedir(o, { grupo: 'lixo' });
    expect(r.action).toBe('confirm');
    expect(r.question).toMatch(/2 e-mails do filtro lixo.*1 com estrela fica de fora/);
    expect(r.match.run).toMatchObject({ tipo: 'lixeira', ids: ['<m1>', '<m2>'], uids: [1, 2], de: 'entrada' });
  });

  test('um e-mail: os iguais vão juntos, mas importante vai sempre sozinho', async () => {
    const { o } = talk([mail(1), mail(2), mail(7, { category: 'importante', subject: 'Conta 1' }), mail(8, { category: 'importante', subject: 'Conta 2' })]);
    expect((await pedir(o, { uid: 2 })).match.run.ids).toEqual(['<m1>', '<m2>']);
    const importante = await pedir(o, { uid: 7 });
    expect(importante.question).toMatch(/parece importante/);
    expect(importante.match.run).toMatchObject({ ids: ['<m7>'], escolhido: true });
  });
});

test('aceitar um acesso: escolhe o e-mail que tem o botão, pergunta e só então abre', async () => {
  const from = { from: 'noreply@discord.com', fromName: 'Discord', category: 'importante' };
  const { say, said, o } = talk([mail(70, { ...from, subject: 'Novidades do Discord', date: new Date() }), mail(71, { ...from, subject: 'Verificar o acesso do Discord de uma nova localização', date: new Date(Date.now() - 6e4) })]);
  o.mail.link = (uid) => (uid === 71 ? { url: 'https://click.discord.com/segredo', site: 'click.discord.com', botao: 'Verificar acesso' } : { motivo: 'Não achei um botão.' });
  o.mail.openLink = jest.fn(async () => true);
  expect((await say('aceita o login do Discord')).action).toBe('confirm');
  expect(o.mail.openLink).not.toHaveBeenCalled();
  await say('sim');
  expect(o.mail.openLink).toHaveBeenCalledWith('https://click.discord.com/segredo');
  expect(said.join(' ')).not.toContain('segredo');
  o.mail.link = () => ({ motivo: 'Não vou abrir: pode ser golpe.' });
  expect((await say('aceita o login do Discord')).action).not.toBe('confirm');
  expect(o.interpret).not.toHaveBeenCalled();
});
