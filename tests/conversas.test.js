import { beforeEach, describe, expect, jest, test } from '@jest/globals';
import { baseDomain, findAccessLink } from '../src/email/access-link.js';
import { chatCorrection, chatRequest, forgetChat, runChat, similarNames } from '../src/pc/chat.js';
import { handleText } from '../src/voice/handlers.js';
import { driveChat } from '../src/pc/chat-window.js';

beforeEach(forgetChat);
const go = (r, drive, extra) => runChat(r, { drive, windows: true, ...extra });

describe('WhatsApp e Discord', () => {
  test('mensagem: acha a pessoa, pergunta com nome e texto, e só envia depois do sim', async () => {
    const drive = jest.fn(async (app, o) => (o.op === 'buscar' ? { estado: 'ok', nomes: ['Felipe Souza'] } : { estado: 'ok' }));
    const first = await go(chatRequest('entra na conversa com o Felipe no WhatsApp e coloca OK pra ele'), drive);
    expect(first.pergunta).toBe('Envio para Felipe Souza, no WhatsApp: “OK”?');
    expect(drive.mock.calls.map((c) => c[1].op)).toEqual(['buscar']);
    expect((await go(first.pedido, drive, { confirmed: true })).fala).toBe('Enviei para Felipe Souza.');
    expect(drive).toHaveBeenLastCalledWith('whatsapp', expect.objectContaining({ op: 'enviar', nome: 'Felipe Souza', texto: 'OK' }));
  });

  test('vários com o mesmo nome: pergunta qual, e entende a escolha', async () => {
    const drive = jest.fn(async () => ({ estado: 'ok', nomes: ['Felipe Souza', 'Felipe Trabalho', 'Grupo do Felipe'] }));
    const r = chatRequest('manda mensagem pro Felipe no WhatsApp dizendo oi');
    expect((await go(r, drive)).fala).toMatch(/^Achei 3: .*Qual deles\?/);
    expect(chatRequest('o segundo')).toMatchObject({ nome: 'Felipe Trabalho', texto: 'Oi', certo: true });
    expect(chatRequest('o do trabalho')).toMatchObject({ nome: 'Felipe Trabalho' });
    expect(chatRequest('nenhum deles')).toMatchObject({ acao: 'desistir' });
    expect((await go(chatRequest('Felipe Souza'), drive)).pergunta).toContain('Felipe Souza');
    // Falado, "Felipe" é igual a "Fellipe": procura outras grafias
    const other = jest.fn(async (app, o) => ({ estado: 'ok', nomes: o.termos.includes('Fe') ? ['Fellipe', 'Fellipe Lima', 'Fernanda', 'Você e Felícia'] : [] }));
    expect((await go(r, other)).pergunta).toBe('Não achei “Felipe” escrito assim; o mais parecido é Fellipe. Há também Fellipe Lima. Envio para Fellipe, no WhatsApp: “Oi”?');
    expect(similarNames(['Vitor Hugo', 'Thiago', 'Ana Paula', 'Mariana'], 'Victor').hits).toEqual(['Vitor Hugo']);
    expect(similarNames(['Ana Paula', 'Mariana'], 'Ana').hits).toEqual(['Ana Paula']);
    // Nome exato entre vários não precisa perguntar
    expect((await go(r, async () => ({ estado: 'ok', nomes: ['Felipe', 'Felipe Souza'] }))).pergunta).toContain('para Felipe,');
  });

  test('sem o texto, pergunta o que escrever; depois de um minuto, esquece', async () => {
    expect((await go(chatRequest('manda mensagem pro Felipe'), jest.fn())).fala).toBe('O que eu escrevo para Felipe?');
    expect(chatRequest('já estou chegando')).toMatchObject({ acao: 'enviar', nome: 'Felipe', texto: 'Já estou chegando' });
    expect(chatRequest('já estou chegando', Date.now() + 61000)).toBeNull();
  });

  test('ligação também pergunta; falha nunca diz que enviou', async () => {
    const found = async () => ({ estado: 'ok', nomes: ['Maria'] });
    expect((await go(chatRequest('faz uma chamada de vídeo com a Maria no WhatsApp'), found)).pergunta).toBe('Faço uma chamada de vídeo para Maria no WhatsApp?');
    for (const estado of ['foco', 'outra-conversa', 'sem-login', 'erro', 'sem-programa']) {
      const { fala } = await go({ acao: 'enviar', app: 'whatsapp', nome: 'Maria', texto: 'x', certo: true }, async () => ({ estado }), { confirmed: true });
      expect(fala).not.toMatch(/^Enviei/);
    }
    expect((await go(chatRequest('liga pra Maria'), async () => ({ estado: 'ok', nomes: [] }))).fala).toMatch(/^Não achei Maria/);
    expect((await go(chatRequest('desloga do Discord'), jest.fn())).pergunta).toMatch(/^Saio da conta/);
    expect((await go({ acao: 'sair', app: 'discord' }, async () => ({ estado: 'ok' }), { confirmed: true })).fala).toMatch(/^Saí da conta/);
  });

  test('sem dizer para quem, pergunta; "norte zx" acha nortezx no outro aplicativo', async () => {
    const r = chatRequest('abrir o meu discord e mandar um oi pro... pro... pra uma pessoa');
    expect((await go(r, jest.fn())).fala).toMatch(/^Para quem, no Discord/);
    expect(chatRequest('é o nortezx')).toMatchObject({ app: 'discord', nome: 'nortezx', texto: 'Oi' });
    const drive = jest.fn(async (app) => ({ estado: 'ok', nomes: app === 'discord' ? ['nortezx', 'mateus'] : ['Ana'] }));
    forgetChat();
    expect((await go(chatRequest("está vendo esse 'norte zx'? mande um 'oi' para ele"), drive)).pergunta).toBe('Envio para nortezx, no Discord: “Oi”?');
  });

  test('corrigir o nome não perde a pergunta', async () => {
    const pedido = { acao: 'ligar', app: 'whatsapp', nome: 'Fellipe', certo: true };
    expect(chatCorrection("É Filipe com dois L's", pedido)).toEqual({ pedido, mesmo: true });
    expect(chatCorrection('não, é a Ana', pedido)).toEqual({ pedido: { ...pedido, nome: 'Ana', certo: false } });
    expect(chatCorrection('sim', pedido)).toBeNull();
    const asked = { local: { tipo: 'conversa', pedido }, pergunta: 'Ligo?' };
    expect(await handleText("É Filipe com dois L's", { pending: asked })).toEqual({ action: 'confirm', question: 'Ligo?', match: asked });
  });

  test('imagem: pergunta antes de tirar, e sem imagem não envia', async () => {
    const drive = jest.fn(async () => ({ estado: 'ok', nomes: ['Felipe'] }));
    const capture = jest.fn(async () => 'C:/a.jpg');
    const r = await go(chatRequest('tira um print da interface do jarvis e manda para o Felipe no WhatsApp'), drive, { capture });
    expect(r.pergunta).toMatch(/imagem do painel.*para Felipe no WhatsApp/);
    expect(capture).not.toHaveBeenCalled();
    await go(r.pedido, drive, { capture, confirmed: true });
    expect(drive).toHaveBeenLastCalledWith('whatsapp', expect.objectContaining({ op: 'imagem', nome: 'Felipe', imagem: 'C:/a.jpg' }));
    drive.mockClear();
    expect((await go(r.pedido, drive, { capture: async () => null, confirmed: true })).fala).toMatch(/Não consegui/);
    expect(drive).not.toHaveBeenCalled();
  });

  test('nome e texto vão ao PowerShell só por variável de ambiente', async () => {
    const run = jest.fn(async () => '{"estado":"ok","nomes":"Ana"}');
    const nome = "x'; Remove-Item C:\\ #";
    expect(await driveChat('whatsapp', { op: 'buscar', nome }, { run })).toEqual({ estado: 'ok', nomes: ['Ana'] });
    expect(run.mock.calls[0][0]).not.toContain('Remove-Item');
    expect(JSON.parse(run.mock.calls[0][1].JARVIS_CONVERSA).nome).toBe(nome);
  });
});

describe('aceitar acesso por e-mail', () => {
  const raw = (links, auth = 'mx.yahoo.com; dmarc=pass header.from=discord.com') => `${auth ? `Authentication-Results: ${auth}\r\n` : ''}From: Discord <noreply@discord.com>\r\nContent-Type: text/html\r\n\r\n${links}`;
  const find = (r, extra = {}) => findAccessLink({ message: { from: 'noreply@discord.com', authFailed: false, ...extra }, raw: r });
  const good = '<a href="https://discord.com/help">Ajuda</a><a class="b" href="https://click.discord.com/v?a=1&amp;b=2"><span>Verificar login</span></a>';

  test('acha o botão do próprio site', () => expect(find(raw(good))).toEqual({ url: 'https://click.discord.com/v?a=1&b=2', site: 'click.discord.com', botao: 'Verificar login' }));

  test('recusa o que parece golpe', () => {
    expect(find(raw(good, null)).motivo).toMatch(/golpe/);
    expect(find(raw(good, 'mx; dmarc=fail')).motivo).toMatch(/golpe/);
    // Uma segunda linha pode ter sido escrita pelo golpista
    expect(find(raw(good, 'mx; dmarc=fail\r\nAuthentication-Results: x; dmarc=pass')).motivo).toMatch(/golpe/);
    expect(find(raw(good), { authFailed: true }).motivo).toMatch(/golpe/);
    for (const url of ['https://discord.com.golpe.example/v', 'https://discord-login.com/v', 'https://discord.com@golpe.example/v']) expect(find(raw(`<a href="${url}">Verificar login</a>`)).motivo).toMatch(/outro site|Não achei/);
    for (const url of ['http://discord.com/v', 'javascript:alert(1)', 'https://discord.com:8443/v']) expect(find(raw(`<a href="${url}">Verificar login</a>`)).motivo).toMatch(/Não achei/);
    expect(find(raw('<a href="https://discord.com/x">Não fui eu, confirmar</a>')).motivo).toMatch(/Não achei/);
  });

  test('domínio de quem mandou', () => {
    expect(baseDomain('mail.loja.com.br')).toBe('loja.com.br');
    expect(baseDomain('a.b.discord.com')).toBe('discord.com');
    expect(baseDomain('localhost')).toBeNull();
  });
});

(process.platform === 'win32' ? test : test.skip)('o código das janelas compila no PowerShell do Windows', async () => {
  const { powershell } = await import('../src/pc/apps.js');
  const { CODE } = await import('../src/pc/chat-window.js');
  // Só compila: não procura nem mexe em janela nenhuma. Por isso pode passar pela trava
  delete process.env.JARVIS_SEM_JANELAS;
  expect(String(await powershell(`${CODE}\n[JarvisConversa.C].Name; Simples 'João  D''Ávila'`, { JARVIS_CONVERSA: '{}' }, 20000)).trim().split(/\r?\n/)).toEqual(['C', 'joao d avila']);
}, 20000);
afterEach(() => { process.env.JARVIS_SEM_JANELAS = '1'; });
