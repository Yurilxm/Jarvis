import { jest } from '@jest/globals';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { askAI } from '../src/ai/client.js';
import { ciStatus } from '../src/github/ci-status.js';
import { openPanel } from '../src/painel/launch.js';
import { launchUri } from '../src/pc/apps.js';
import { createKeepAwake } from '../src/pc/awake.js';
import { fileRequest, runFile, searchFiles } from '../src/pc/files.js';
import { wakeInfo } from '../src/pc/network.js';
import { dueReminders, listReminders, reminderRequest, runReminder } from '../src/pc/reminders.js';
import { drives, runSystem, systemRequest } from '../src/pc/system.js';
import { connectPhone } from '../src/phone/connect.js';
import { phoneAction } from '../src/phone/requests.js';

let home;
const old = process.env.JARVIS_DEV_DIR;
beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-pc-')); process.env.JARVIS_DEV_DIR = home; });
afterEach(() => { if (old === undefined) delete process.env.JARVIS_DEV_DIR; else process.env.JARVIS_DEV_DIR = old; fs.rmSync(home, { recursive: true, force: true }); });

const GB = 1024 ** 3;
describe('informações do computador', () => {
  const disk = (total, livre) => ({ blocks: total, bavail: livre, bsize: GB });
  test('disco: total, em uso, livre e aviso de quase cheio', async () => {
    const d = { drives: () => drives({ windows: true, stat: (r) => { if (r !== 'C:\\') throw new Error('sem disco'); return disk(476, 23); } }) };
    expect((await runSystem({ acao: 'info', assunto: 'disco' }, d)).fala).toMatch(/^476 gigas no total, 453 gigas em uso e 23 gigas livres\. Está quase cheio/);
  });
  test('dois discos: diz a letra de cada um', async () => {
    const d = { drives: () => drives({ windows: true, stat: (r) => { if (!/^[CD]/.test(r)) throw new Error('x'); return disk(2048, 1000); } }) };
    expect((await runSystem({ acao: 'info', assunto: 'disco' }, d)).fala).toMatch(/No disco C: 2,0 terabytes.*No disco D:/);
  });
  test('sem bateria, sem internet e sem disco têm resposta', async () => {
    expect((await runSystem({ acao: 'info', assunto: 'bateria' }, { windows: true, run: async () => '{"c":null}' })).fala).toMatch(/não tem bateria/);
    expect((await runSystem({ acao: 'info', assunto: 'rede' }, { online: async () => false, os: { networkInterfaces: () => ({}) } })).fala).toBe('Estou sem internet.');
    expect((await runSystem({ acao: 'info', assunto: 'disco' }, { drives: () => [] })).fala).toMatch(/Não consegui/);
  });
  test('um só programa aberto também é uma lista', async () => {
    expect((await runSystem({ acao: 'info', assunto: 'abertos' }, { windows: true, run: async () => '"Brave"' })).fala).toBe('Está aberto: Brave.');
  });
});

describe('ajustes', () => {
  test.each(['esvaziar-lixeira', 'suspender'])('%s pergunta antes e só age com o sim', async (acao) => {
    const run = jest.fn(async () => '');
    expect((await runSystem({ acao }, { windows: true, run })).pergunta).toMatch(/\?/);
    expect(run).not.toHaveBeenCalled();
    await runSystem({ acao }, { windows: true, run, confirmed: true });
    expect(run).toHaveBeenCalledTimes(1);
  });
  test('monitor que não aceita brilho por programa explica o motivo', async () => {
    expect((await runSystem({ acao: 'brilho', valor: 'mais' }, { windows: true, run: async () => { throw new Error('x'); } })).fala).toMatch(/botões dele/);
  });
  test('só abre telas da lista: nada de fora chega ao Windows', async () => {
    const run = jest.fn(async () => true);
    expect(await launchUri('ms-settings:bluetooth', { run })).toBe(true);
    for (const bad of ['calc.exe', 'ms-settings:x & calc', 'https://x.com', 'C:\\x.bat']) expect(await launchUri(bad, { run })).toBe(false);
    expect(run).toHaveBeenCalledTimes(1);
  });
  test('"não" e negações não mudam nada', () => {
    for (const t of ['não quero modo escuro', 'não abre as configurações', 'não desliga o monitor']) expect(systemRequest(t)).toBeNull();
  });
  test('fora do Windows, avisa em vez de falhar', async () => {
    expect((await runSystem({ acao: 'tema', valor: 'escuro' }, { windows: false })).fala).toMatch(/só funciona no Windows/);
  });
});

describe('arquivos', () => {
  const put = (rel, em) => { const f = path.join(home, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x'); if (em) fs.utimesSync(f, em, em); };
  test('acha sem acento, em subpasta, e ignora node_modules', async () => {
    put('Documents/casa/Orçamento_final.pdf'); put('Documents/node_modules/orcamento.txt');
    expect((await searchFiles({ palavras: ['orcamento'] }, { home })).map((f) => f.nome)).toEqual(['Orçamento_final.pdf']);
  });
  test('o último é o mais recente do tipo pedido', async () => {
    put('Downloads/velho.pdf', 1000); put('Downloads/novo.pdf', 2000); put('Downloads/maisnovo.txt', 3000);
    expect((await searchFiles({ palavras: [], tipo: 'pdf', ultimo: true }, { home }))[0].nome).toBe('novo.pdf');
  });
  test('programa e script nunca são abertos: só mostrados na pasta', async () => {
    const run = jest.fn(async () => true);
    const search = (nome) => async () => [{ nome, caminho: `C:\\x\\${nome}`, em: 1 }];
    await runFile({ acao: 'abrir', palavras: ['x'] }, { windows: true, run, search: search('x.exe') });
    expect(run).toHaveBeenLastCalledWith([expect.stringMatching(/^\/select,/)]);
    await runFile({ acao: 'abrir', palavras: ['x'] }, { windows: true, run, search: search('x.pdf') });
    expect(run).toHaveBeenLastCalledWith(['"C:\\x\\x.pdf"']);
  });
  test('não achou: diz o que procurou', async () => {
    expect(await runFile(fileRequest('acha o arquivo unicornio azul'), { windows: true, search: async () => [] })).toMatch(/unicornio azul/);
  });
});

describe('lembretes', () => {
  const NOW = new Date(2026, 11, 24, 14, 0).getTime();
  const at = (d, h, m = 0) => new Date(2026, 11, d, h, m).getTime();
  test.each([
    ['me lembra em 10 minutos de tirar o bolo', NOW + 600000, 'tirar o bolo'],
    ['me avisa daqui a meia hora', NOW + 1800000, undefined],
    ['me avisa em uma hora e meia de sair', NOW + 5400000, 'sair'],
    ['coloca um timer de cinco minutos', NOW + 300000, undefined],
    ['me lembra às 15h30 de ligar para o dentista', at(24, 15, 30), 'ligar para o dentista'],
    ['me lembra às 3 de tomar água', at(24, 15), 'tomar água'],
    ['me lembra às 8 da noite de ver o jogo', at(24, 20), 'ver o jogo'],
    ['me acorda às 7 da manhã', at(25, 7), undefined],
    ['me lembra amanhã às nove da manhã de pagar a conta', at(25, 9), 'pagar a conta'],
  ])('%s', (frase, em, texto) => { expect(reminderRequest(frase, NOW)).toEqual({ acao: 'criar', em, ...(texto ? { texto } : {}) }); });

  test('sem hora, pergunta; guarda, avisa uma vez e cancela', () => {
    expect(runReminder(reminderRequest('me lembra de comprar pão', NOW), NOW)).toMatch(/Quando\?/);
    runReminder({ acao: 'criar', em: NOW + 1000, texto: 'pão' }, NOW);
    runReminder({ acao: 'criar', em: NOW + 90000 }, NOW);
    expect(dueReminders(NOW)).toEqual([]);
    expect(dueReminders(NOW + 2000)).toEqual(['Lembrete: pão.']);
    expect(dueReminders(NOW + 2000)).toEqual([]);
    expect(listReminders()).toHaveLength(1);
    expect(runReminder({ acao: 'cancelar' }, NOW)).toMatch(/Cancelei/);
    expect(listReminders()).toEqual([]);
  });
  test('computador estava desligado na hora: avisa depois e diz a hora certa', () => {
    runReminder({ acao: 'criar', em: NOW, texto: 'pão' }, NOW - 1000);
    expect(dueReminders(NOW + 3600000)[0]).toMatch(/Era às 14:00/);
  });
});

describe('situação dos testes no GitHub', () => {
  const run = (name, conclusion, extra = {}) => ({ name, conclusion, status: 'completed', head_branch: 'main', updated_at: '2026-12-20T12:00:00Z', ...extra });
  const api = (runs) => ({ actions: { listWorkflowRunsForRepo: jest.fn(async () => ({ data: { workflow_runs: runs } })) } });
  const ask = (runs, git = async () => 'git@github.com:eu/chess.git\n') => ciStatus({ projeto: { name: 'Chess', path: '/x' } }, { git, api: api(runs) });
  test('só o mais recente de cada fluxo conta', async () => {
    expect(await ask([run('CI', 'success'), run('CI', 'failure')])).toMatch(/Está tudo certo no chess/);
    expect(await ask([run('CI', 'failure'), run('Deploy', 'success'), run('CI', 'success')])).toMatch(/Ainda não: no chess, está falhando CI.*O outro passou/);
  });
  test('falha em outra branch não acusa a principal', async () => {
    expect(await ask([run('CI', 'failure', { head_branch: 'teste' }), run('CI', 'success')])).toMatch(/tudo certo/);
  });
  test('rodando, sem testes, sem GitHub e sem acesso', async () => {
    expect(await ask([run('CI', null, { status: 'in_progress' })])).toMatch(/rodando agora/);
    expect(await ask([])).toMatch(/não tem testes automáticos/);
    expect(await ask([], async () => { throw new Error('sem remoto'); })).toMatch(/não está ligado ao GitHub/);
    const denied = { actions: { listWorkflowRunsForRepo: async () => { throw Object.assign(new Error('x'), { status: 404 }); } } };
    expect(await ciStatus({ falha: { dono: 'eu', repo: 'chess' } }, { api: denied })).toMatch(/não tem acesso/);
  });
});

describe('celular', () => {
  const quiet = { waitMs: 20, connected: async () => 1, show: jest.fn(async () => {}) };
  test('conectado: repete o que o celular contou', async () => {
    expect(await phoneAction({ acao: 'abrir', alvo: 'YouTube' }, { send: async () => 'Abri YouTube no celular.' })).toBe('Abri YouTube no celular.');
  });
  test('fechado, com cabo: traz o aplicativo para a frente e pede de novo', async () => {
    const send = jest.fn().mockResolvedValueOnce(null).mockResolvedValueOnce('Abri.');
    expect(await phoneAction({ acao: 'abrir', alvo: 'x' }, { ...quiet, send, devices: async () => [{ serial: 'A', estado: 'device' }] })).toBe('Abri.');
    expect(quiet.show).toHaveBeenCalledWith('A');
  });
  test('sem cabo, não finge que abriu', async () => {
    const devices = async () => [];
    expect(await phoneAction({ acao: 'abrir' }, { ...quiet, devices, send: async () => null })).toMatch(/Abra o aplicativo nele/);
    expect(await phoneAction({ acao: 'abrir' }, { ...quiet, devices, send: async () => '@fundo' })).toMatch(/Android não deixa/);
  });
  test('já pareado: reabre sem criar outro código', async () => {
    const pair = jest.fn();
    expect(await connectPhone({ devices: async () => [{ serial: 'A', estado: 'device' }], known: () => true, hasApp: async () => true, link: async () => 1, useCable() {}, show: async () => {}, phones: async () => 1, againMs: 10, pair })).toEqual({ estado: 'conectado' });
    expect(pair).not.toHaveBeenCalled();
  });
  test('dados para ligar pela rede: a placa de verdade, não as virtuais', () => {
    const v4 = (address, mac, netmask = '255.255.255.0') => [{ family: 'IPv4', internal: false, address, mac, netmask }];
    expect(wakeInfo({ 'vEthernet (WSL)': v4('172.20.0.1', '00:15:5d:00:00:01'), Tailscale: v4('100.64.0.1', '00:00:00:00:00:00'), Ethernet: v4('192.168.18.5', 'aa:bb:cc:dd:ee:ff') })).toEqual({ mac: 'aa:bb:cc:dd:ee:ff', difusao: '192.168.18.255' });
    expect(wakeInfo({ Tailscale: v4('100.64.0.1', 'aa:bb:cc:dd:ee:ff') })).toBeNull();
  });
  test('mantém o computador acordado só enquanto há celular', () => {
    const child = Object.assign(new EventEmitter(), { kill: jest.fn() });
    const run = jest.fn(() => child);
    const awake = createKeepAwake({ run, windows: true });
    awake.phones(1); awake.phones(2);
    expect(run).toHaveBeenCalledTimes(1);
    awake.phones(0);
    expect(child.kill).toHaveBeenCalledTimes(1);
  });
});

describe('painel em segundo plano', () => {
  const link = { url: 'http://127.0.0.1:1/?chave=x' };
  test('reabrir pelo atalho religa a escuta; sem --voz, não', async () => {
    const listen = jest.fn(async () => {});
    const deps = { find: async () => link, outdated: () => false, openWindow: async () => true, listening: () => false, listen };
    await openPanel({ ...deps, flags: [] });
    expect(listen).not.toHaveBeenCalled();
    await openPanel({ ...deps, flags: ['--voz'] });
    expect(listen).toHaveBeenCalledTimes(1);
  });
});

describe('IA para textos longos', () => {
  let log;
  beforeEach(() => { log = jest.spyOn(console, 'log').mockImplementation(() => {}); });
  afterEach(() => log.mockRestore());
  const base = { config: { baseUrl: 'http://127.0.0.1:8082/v1', model: '', key: '' }, fcc: true, start: async () => 'ja-estava', hasGemini: true };
  test('passa ao próximo modelo do proxy e não gasta o Gemini direto', async () => {
    const gemini = jest.fn();
    const local = jest.fn().mockRejectedValueOnce(new Error('429')).mockResolvedValueOnce('análise');
    expect(await askAI('x', { ...base, local, gemini })).toBe('análise');
    expect(local.mock.calls[0][1].config.model).not.toBe(local.mock.calls[1][1].config.model);
    expect(gemini).not.toHaveBeenCalled();
  });
  test('proxy fora do ar: usa o Gemini; sem Gemini, diz o motivo', async () => {
    const start = async () => { throw new Error('não está instalado'); };
    expect(await askAI('x', { ...base, start, gemini: async () => 'ok' })).toBe('ok');
    await expect(askAI('x', { ...base, start, hasGemini: false })).rejects.toThrow(/não está instalado/);
  });
  test('sem servidor local, continua como antes; servidor de outro tipo usa o próprio modelo', async () => {
    expect(await askAI('x', { config: null, gemini: async () => 'g' })).toBe('g');
    const local = jest.fn(async () => 'l');
    expect(await askAI('x', { ...base, fcc: false, local })).toBe('l');
    expect(local).toHaveBeenCalledTimes(1);
  });
});
