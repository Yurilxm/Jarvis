import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { checkDependencies, cleanEnv, checkHealth, checkPhrases, checkTests, runAudit, testWorkers } from '../src/audit.js';
import { dataPath } from '../src/config/paths.js';
import { PanelHub } from '../src/painel/hub.js';
import { calendarCorrection, calendarRequest, runCalendar } from '../src/pc/calendar.js';
import { dueEvents, rememberEvent, withOwn } from '../src/pc/calendar-watch.js';
import { deleteEvent } from '../src/pc/calendar-write.js';
import { chatRequest, forgetChat, runChat } from '../src/pc/chat.js';
import { nickOf } from '../src/pc/contacts.js';
import { rememberOpen, pcRequest } from '../src/pc/requests.js';
import { listScheduled, schedule, sendDue, cancelScheduled } from '../src/pc/scheduled-messages.js';
import { forgetSubject, setSubject } from '../src/pc/subject.js';
import { runNotion } from '../src/notion/requests.js';
import { clearFailures, listFailures, watchPhrase } from '../src/voice/failures.js';
import { localAction } from '../src/voice/local.js';
import { pcAction } from '../src/voice/pc.js';
import { isHallucination } from '../src/voice/whisper.js';

const EVE = new Date(2026, 11, 24, 22).getTime();
const XMAS = new Date(2026, 11, 25).getTime();
const DENTIST = { titulo: 'Eu tenho que ir em uma consulta do dentista', inicio: XMAS, fim: XMAS + 864e5, diaTodo: true, local: '' };
beforeEach(() => { forgetSubject(); forgetChat(); clearFailures(); cancelScheduled(); });

describe('agenda: apagar e mudar o aviso', () => {
  const events = async () => [DENTIST];
  test('a conversa de 24/12: avisa às 6, apaga com pergunta e some da leitura', async () => {
    rememberEvent(DENTIST, EVE);
    setSubject('agenda', DENTIST, EVE);
    const notice = calendarRequest('Quero que na verdade você me avise 6 horas da manhã.', EVE);
    expect(await runCalendar(notice, { events, now: EVE })).toMatch(/^Certo, aviso sexta-feira, 25 de dezembro, às 06:00/);
    const due = (h) => dueEvents({ now: new Date(2026, 11, 25, h, 1).getTime(), events, uids: async () => null });
    expect(await due(5)).toEqual([]);
    expect(await due(6)).toHaveLength(1);
    expect(await due(8)).toEqual([]);

    const erase = jest.fn(async () => 'ok');
    const r = calendarRequest('Tá, eu quero que você apague ela. Exclui.', EVE);
    const asked = await runCalendar(r, { events, erase, now: EVE });
    expect(asked.pergunta).toMatch(/^Apago “.*dentista”, sexta-feira, 25 de dezembro/);
    expect(erase).not.toHaveBeenCalled();
    expect(await runCalendar(asked.pedido, { events, erase, now: EVE, confirmed: true })).toMatch(/^Apaguei/);
    expect(withOwn([DENTIST], XMAS, XMAS + 864e5, EVE)).toEqual([]);
  });
  test('falha ao apagar nunca diz que apagou; vários perguntam qual', async () => {
    const r = calendarRequest('apaga o compromisso de amanhã da agenda', EVE);
    expect(await runCalendar({ ...r, evento: DENTIST }, { erase: async () => 'nao-achou', now: EVE, confirmed: true })).toMatch(/Não apaguei nada/);
    const outro = { ...DENTIST, titulo: 'Almoço na avó' };
    expect(await runCalendar(r, { events: async () => [{ ...DENTIST, titulo: 'Consulta' }, outro], now: EVE })).toMatch(/^Achei 2/);
    expect(calendarRequest('o segundo', EVE).evento).toBe(outro);
  });
  test('"cancela" sozinho é desistir, e "apaga ela" só vale se o assunto é a agenda', () => {
    setSubject('agenda', DENTIST, EVE);
    expect(calendarRequest('cancela', EVE)).toBeNull();
    setSubject('email', undefined, EVE);
    expect(calendarRequest('apaga ela', EVE)).toBeNull();
  });
  test('a hora dita na pergunta aberta entra no compromisso', () => {
    const r = calendarRequest('adiciona na minha agenda que amanhã eu tenho que ir em uma consulta do dentista', EVE);
    expect(r.titulo).toBe('Consulta do dentista');
    expect(calendarCorrection('às 3 da tarde', r, EVE)).toMatchObject({ diaTodo: false, inicio: new Date(2026, 11, 25, 15).getTime() });
    expect(calendarCorrection('sim', r, EVE)).toBeNull();
  });
  test('procura pelo dia escrito como a página mostra', async () => {
    const run = jest.fn(async () => 'ok');
    await deleteEvent(DENTIST, { run, find: () => 'chrome.exe', config: () => ({ navegadorAgenda: 'chrome' }) });
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ url: expect.stringMatching(/\/day\/2026\/12\/25$/), exe: 'chrome.exe' }));
    expect(run).toHaveBeenCalledWith(expect.objectContaining({ data: '25 de dezembro de 2026', titulo: DENTIST.titulo }));
  });
});

describe('WhatsApp: "minha mãe" e hora marcada', () => {
  const drive = jest.fn(async (app, o) => ({ estado: 'ok', nomes: o.termos?.includes('Marisa') ? ['Marisa'] : [] }));
  const go = (r, x) => runChat(r, { drive, windows: true, ...x });
  test('o nome dito depois vale, e fica guardado', async () => {
    const said = 'Abre o whatsapp. Na verdade o whatsapp já tá aberto, né? Manda mensagem pra minha mãe. O nome do contato é Marisa. Manda, fala: Oi, sou o Jarvis, testando.';
    expect(chatRequest(said)).toMatchObject({ nome: 'Marisa', apelido: 'mae', texto: 'Oi, sou o Jarvis, testando.' });
    expect((await go(chatRequest('manda mensagem pra minha mãe no WhatsApp dizendo oi'))).fala).toMatch(/Como essa pessoa está salva/);
    const asked = await go(chatRequest('O nome dela é Marisa.'));
    expect(asked.pergunta).toBe('Envio para Marisa, no WhatsApp: “Oi”?');
    await go(asked.pedido, { confirmed: true });
    expect(nickOf('mãe')).toBe('Marisa');
  });
  test('"a mensagem que eu falei" é o recado de antes, não o texto "eu falei"', async () => {
    await go(chatRequest('manda mensagem pra Bia no WhatsApp dizendo bom dia'));
    expect(chatRequest('Você não enviou a mensagem. Abre lá o contato dela Marisa e manda a mensagem que eu falei.')).toMatchObject({ nome: 'Marisa', texto: 'Bom dia' });
  });
  test('depois de não achar, outro assunto não vira nome', async () => {
    await go(chatRequest('manda mensagem pra Bia no WhatsApp dizendo bom dia'));
    expect(chatRequest('que horas são')).toBeNull();
    expect(chatRequest('abre o Notion')).toBeNull();
  });
  test('hora no recado não agenda; fora dele, agenda, pergunta e só envia na hora', async () => {
    expect(chatRequest('manda no zap pra Ana dizendo que chego às 9', EVE).em).toBeUndefined();
    const r = chatRequest('agenda uma mensagem no WhatsApp para a Ana amanhã às 9 dizendo bom dia', EVE);
    expect(r).toMatchObject({ nome: 'Ana', texto: 'Bom dia', em: new Date(2026, 11, 25, 9).getTime() });
    const asked = await go({ ...r, certo: true });
    expect(asked.pergunta).toMatch(/^Agendo para sexta-feira/);
    drive.mockClear();
    await go(asked.pedido, { confirmed: true });
    expect(drive).not.toHaveBeenCalled();
    expect(listScheduled()).toHaveLength(1);
    expect(await sendDue({ now: r.em - 1, drive })).toEqual([]);
    expect(await sendDue({ now: r.em + 1000, drive })).toEqual(['Enviei a mensagem agendada para Ana.']);
    expect(await sendDue({ now: r.em + 2000, drive })).toEqual([]); // nunca duas vezes
    drive.mockClear();
    schedule({ em: r.em, app: 'whatsapp', nome: 'Ana', texto: 'x' });
    expect((await sendDue({ now: r.em + 36e5, drive }))[0]).toMatch(/^Não enviei/);
    expect(drive).not.toHaveBeenCalled();
    // Parou antes de enviar: tenta de novo. Talvez tenha saído: nunca repete
    const tries = async (...states) => { const d = jest.fn(async () => ({ estado: states.shift() })); schedule({ em: r.em, app: 'whatsapp', nome: 'Ana', texto: 'x' }); await sendDue({ now: r.em, drive: d, waitMs: 0 }); return d.mock.calls.length; };
    expect(await tries('foco', 'sumiu', 'ok')).toBe(3);
    expect(await tries('nao-confirmou', 'ok')).toBe(1);
    expect(await tries('erro', 'ok')).toBe(1);
  });
});

describe('programa instalado ganha do site', () => {
  const notion = { nome: 'Notion', appId: 'com.electron.notion' };
  test('Notion abre no computador; "na internet" abre o site', async () => {
    const launch = jest.fn(async () => true); const open = jest.fn(async () => true);
    expect(await runNotion({ acao: 'abrir' }, { launch, open, program: async () => notion })).toEqual({ fala: 'Abri o Notion.' });
    expect(launch).toHaveBeenCalledWith(notion);
    expect(open).not.toHaveBeenCalled();
    rememberOpen('Notion');
    expect(pcRequest('É o desktop. Não tem como você abrir ele, porque eu já baixei ele aqui no PC já.')).toMatchObject({ acao: 'abrir', tipo: 'app', alvo: 'Notion' });
    expect(pcRequest('Você abrir ele no na internet. Tem como?')).toMatchObject({ tipo: 'site', claro: true });
  });
  test('"quero baixar" confere antes se já tem', async () => {
    const said = []; const openUrl = jest.fn(async () => true);
    const pc = { windows: true, listApps: async () => [notion], openUrl };
    await pcAction(pcRequest('Eu quero baixar o Notion pro computador.'), { speak: async (t) => said.push(t), pc });
    expect(said[0]).toMatch(/está instalado/);
    expect(openUrl).not.toHaveBeenCalled();
  });
});

test('limpar a conversa esvazia o painel e as telas', async () => {
  const hub = new PanelHub(); const limpo = jest.fn(); hub.on('limpo', limpo);
  hub.add('voce', 'oi'); hub.clear();
  expect(hub.messages).toEqual([]);
  expect(limpo).toHaveBeenCalled();
  const painel = jest.fn();
  await localAction({ tipo: 'limpar', pedido: { acao: 'limpar' } }, { speak: async () => {}, deps: { painel } });
  expect(painel).toHaveBeenCalledWith(expect.objectContaining({ de: 'limpar' }));
});
test('legenda inventada no silêncio não vira pesquisa', () => {
  expect(isHallucination('A CIDADE NO BRASIL')).toBe(true);
  expect(isHallucination('qual cidade no Brasil é maior')).toBe(false);
});

describe('auditoria', () => {
  test('guarda a frase não entendida e a que recebeu reclamação', async () => {
    watchPhrase('Eu vou ter que tomar outro banho', 'unknown'); // conversa de fundo
    watchPhrase('abre o blabla xis', 'unknown');
    watchPhrase('manda oi pra ela', 'done');
    watchPhrase('Você não enviou a mensagem', 'done');
    expect(listFailures().map((f) => f.frase)).toEqual(['abre o blabla xis', 'manda oi pra ela']);
    const [open] = await checkPhrases({ known: () => false });
    expect(open).toMatchObject({ nivel: 'atencao' });
    expect(open.detalhe).toMatch(/blabla xis/);
  });
  test('com o computador ocupado, menos testes por vez, nunca menos testes', async () => {
    expect(testWorkers({ cpus: 12, freeGb: 16 })).toBe(4);
    expect(testWorkers({ cpus: 12, freeGb: 1 })).toBe(2);
    expect(testWorkers({ cpus: 1, freeGb: 8 })).toBe(1);
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'aud-'));
    const argsFor = async (script) => { let args; fs.writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ scripts: { test: script } })); await checkTests({ cwd, npm: 'npm', exec: async (_, a) => { args = a; return { ok: true, saida: '' }; } }); return args; };
    try {
      for (const s of ['jest', 'node --experimental-vm-modules node_modules/jest/bin/jest.js']) expect(await argsFor(s)).toEqual(['npm', 'test', '--', expect.stringMatching(/^--maxWorkers=[1-4]$/)]);
      // Outro programa de teste, ou quem já escolheu: não mexe
      for (const s of ['node --test', 'vitest run', 'jest --runInBand', 'jest -w 2', 'jest && eslint .', 'node tests/jest-like.js']) expect(await argsFor(s)).toEqual(['npm', 'test']);
    } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
  });
  test('teste falhando é erro com o nome; sem testes é aviso', async () => {
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'aud-'));
    const exec = async () => ({ ok: false, saida: '  ● soma › dá certo\n\nTests: 1 failed' });
    try {
      fs.writeFileSync(path.join(cwd, 'package.json'), '{}');
      expect((await checkTests({ cwd, exec, npm: 'npm' }))[0].nivel).toBe('atencao');
      fs.writeFileSync(path.join(cwd, 'package.json'), '{"scripts":{"test":"jest"}}');
      expect((await checkTests({ cwd, exec, npm: 'npm' }))[0]).toMatchObject({ nivel: 'erro', detalhe: 'soma › dá certo' });
      fs.writeFileSync(path.join(cwd, 'package-lock.json'), '{}');
      expect((await checkDependencies({ cwd, npm: 'npm', exec: async () => ({ saida: 'sem rede' }) }))[0].titulo).toMatch(/Não consegui/); // falha nunca vira "tudo certo"
    } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
  });
  test('os testes do projeto não recebem as credenciais do .env', () => {
    const file = dataPath('.env');
    fs.writeFileSync(file, 'CHAVE_X=segredo\n# nota\nexport OUTRA = 1\n');
    try { expect(cleanEnv({ CHAVE_X: 'segredo', OUTRA: '1', PATH: 'p' })).toEqual({ PATH: 'p' }); } finally { fs.rmSync(file); }
  });
  test('uma parte que quebra aparece como erro e não derruba as outras', async () => {
    expect(await checkHealth({ parts: { A: () => 'ok', B: () => { throw new Error('caiu'); } } })).toEqual([expect.objectContaining({ nivel: 'ok' }), expect.objectContaining({ nivel: 'erro', detalhe: 'caiu' })]);
    const ok = async () => [{ nivel: 'ok', titulo: 'x' }];
    const { resumo } = await runAudit({ cwd: '/outro', checks: { checkTests: async () => { throw new Error('x'); }, checkDependencies: ok, checkSecrets: ok } });
    expect(resumo).toMatch(/^1 problema/);
  });
});
