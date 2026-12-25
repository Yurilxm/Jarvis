import { describe, test, expect, beforeEach, afterEach } from '@jest/globals';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { classify, classifyAll, groupRepeated } from '../../src/email/classify.js';
import { createRulesFile, loadRules } from '../../src/email/rules.js';

const mail = (from, subject, extra = {}) => ({ from, subject, ...extra });
const bulk = { listUnsubscribe: true };

describe('classificação automática', () => {
  test.each([
    ['importante', mail('noreply@github.com', 'A personal access token (classic) has been regenerated')],
    ['importante', mail('no-reply@onedrive.com', 'Many files were recently deleted from your OneDrive')],
    ['importante', mail('a@accounts.google.com', 'Você compartilhou alguns dados da sua Conta do Google', bulk)],
    ['importante', mail('no-reply@servico.com', 'Sua assinatura do Plano Pro foi cancelada')],
    ['importante', mail('cobranca@internet.com.br', 'Sua fatura vence amanhã')],
    ['importante', mail('ana.silva@gmail.com', 'Fotos do fim de semana')],
    ['normal', mail('noreply@github.com', 'Re: [org/repo] Ajuste no layout', bulk)],
    ['normal', mail('jira@empresa.atlassian.net', 'Fulano comentou em ABC-1', bulk)],
    ['normal', mail('contato@escola.br', 'Calendário do semestre')],
    ['lixo', mail('banco@campanhasbanco.com.br', 'Mais limite de crédito para você?', bulk)],
    ['lixo', mail('shop@mail.market.loja.com', 'Tudo para combinar com o seu estilo', bulk)],
    ['lixo', mail('loja@mkt.loja.com', 'Só hoje: 50% OFF')],
    ['lixo', mail('news@email-loja.com.br', 'Fatura do cartão com desconto', bulk)],
  ])('%s: %o', (category, m) => expect(classify(m).category).toBe(category));

  test.each([
    ['importante', mail('a@openrouter.ai', 'Unrecognized device signed in to your OpenRouter account', bulk)],
    ['importante', mail('a@stripe.com', 'Seu pagamento Stripe de R$ 66,01 foi confirmado!')],
    ['importante', mail('a@itau.com.br', 'Seu cartão chegou! Desbloqueie')],
    ['importante', mail('notifications@github.com', '[x/y] Run failed: Tests - main', bulk)],
    ['lixo', mail('a@dio.me', 'Iglá da DIO: como ela venceu a insegurança', bulk)],
    ['lixo', mail('a@ngrok.com', '[ngrok news] your receipt for the year', bulk)],
    ['lixo', mail('a@nubank.com.br', 'Emita quantos boletos quiser', bulk)],
    ['lixo', mail('xbox@microsoft.com', '2 jogos da sua lista estão em promoção')],
  ])('caso real, %s: %o', (category, m) => expect(classify(m).category).toBe(category));

  test('avisos repetidos viram um só, com a contagem', () => {
    const list = groupRepeated([mail('a@x.com', 'Alerta 1'), mail('a@x.com', 'Alerta 2'), mail('b@x.com', 'Alerta 1')]);
    expect(list.map((m) => m.repeated)).toEqual([2, 1]);
  });

  test('remetente não confirmado nunca é importante, nem por regra', () => {
    const fake = mail('aviso@banco.com.br', 'Alerta de segurança: redefinir senha', { authFailed: true });
    expect(classify(fake)).toMatchObject({ category: 'normal', reason: expect.stringContaining('não confirmado') });
    expect(classify(fake, { importante: { remetentes: ['banco.com.br'] } }).category).toBe('normal');
  });

  test('campos vazios não quebram; contagem fecha', () => {
    const { items, counts } = classifyAll([mail('', ''), mail('x@y.com', 'Cupom', bulk)]);
    expect(items).toHaveLength(2);
    expect(counts).toEqual({ importante: 0, normal: 1, lixo: 1 });
  });
});

describe('casos reais que estavam no lugar errado', () => {
  test.each([
    ['no-reply@accounts.google.com', 'Sua Conta do Google foi recuperada'], ['no-reply@accounts.google.com', 'Your Google Account is being deleted'],
    ['no-reply@cc.yahoo.com', 'Método de verificação em duas etapas alterado para sua conta Yahoo'], ['no-reply@cc.yahoo.com', 'Chave de acesso removida de sua  conta Yahoo'],
    ['noreply@github.com', '[GitHub] A new SSH authentication public key was added to your account'], ['noreply@github.com', '[GitHub] An email address was added to your account.'],
    ['noreply@discord.com', 'A senha do Discord foi alterada'], ['noreply@discord.com', 'Verificar o acesso do Discord de uma nova localização'], ['noreply@steampowered.com', 'Novo início de sessão no Steam'],
    ['noreply@battle.net', 'Conta Battle.net - Aviso de mudança de senha'], ['x@mkt.pagbank.com.br', 'Yuri, sua habilitação de segurança foi concluída com sucesso'],
    ['x@supabase.com', "Your Supabase Project X has been paused.".replace('X', "Ana's Project")], ['x@render.com', 'Your free Render database expires soon: loja-db'],
    ['x@po.atlassian.net', '[AÇÃO NECESSÁRIA] Sua assinatura de Jira vai ser desativada em breve'], ['x@ciee.org.br', 'Portal CIEE - Preenchimento obrigatório do relatório'],
  ])('importante: %s, %s', (from, subject) => expect(classify(mail(from, subject)).category).toBe('importante'));
  test('conta que será excluída é importante mesmo com descadastro', () => expect(classify(mail('x@mail.shopee.com.br', 'Sua conta Shopee será excluída', bulk)).category).toBe('importante'));
  test('rematrícula em massa não vai para o lixo; com desconto, vai', () => {
    expect(classify(mail('x@uva.br', 'Yuri, sua rematrícula para 2027 começa agora!', bulk)).category).toBe('normal');
    expect(classify(mail('x@uva.br', 'Última chance: garanta 20% de desconto na rematrícula', bulk)).category).toBe('lixo');
  });
  test('folheto sobre fatura não é cobrança, e desconto sem descadastro é propaganda', () => {
    expect(classify(mail('noreply@provedor.com.br', 'SAIBA TUDO sobre a Fatura')).category).not.toBe('importante');
    expect(classify(mail('a@faculdade.br', 'FACULDADE COM DESCONTOS QUE VOCÊ NUNCA VIU')).category).toBe('lixo');
    expect(classify(mail('hello@mail.anime.com', 'Receba um desconto de 30% por um ano!')).category).toBe('lixo');
  });
});

describe('regras da pessoa', () => {
  const rules = { importante: { remetentes: ['chefe@empresa.com'], assuntos: ['Rematrícula'] }, normal: { remetentes: ['loja.com'] }, lixo: { remetentes: ['empresa.com'] } };

  test('valem antes da classificação automática, e "importante" vence conflito', () => {
    expect(classify(mail('chefe@empresa.com', 'oi'), rules).category).toBe('importante');
    expect(classify(mail('outro@empresa.com', 'Sua fatura'), rules).category).toBe('lixo');
    expect(classify(mail('x@mkt.loja.com', '50% OFF', bulk), rules).category).toBe('normal');
    expect(classify(mail('x@uni.br', 'SUA REMATRICULA COMEÇA', bulk), rules).category).toBe('importante');
  });

  test('domínio parecido não combina', () => {
    expect(classify(mail('x@falsaempresa.com', 'oi'), rules).category).toBe('normal');
  });

  let dir;
  let file;
  beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-regras-')); file = path.join(dir, 'r.yaml'); });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  test('o modelo é válido e não sobrescreve o que já existe', () => {
    expect(loadRules(file)).toEqual({ importante: {}, normal: {}, lixo: {} });
    expect(createRulesFile(file)).toBe(true);
    expect(loadRules(file)).toEqual({ importante: {}, normal: {}, lixo: {} });
    fs.writeFileSync(file, 'lixo:\n  remetentes:\n    - loja.com\n');
    expect(createRulesFile(file)).toBe(false);
    expect(loadRules(file).lixo).toEqual({ remetentes: ['loja.com'] });
  });

  test.each([
    ['spam:\n  remetentes: [a]\n', 'categoria desconhecida'],
    ['lixo:\n  dominio: [a]\n', 'dominio'],
    ['lixo:\n  remetentes: a.com\n', 'lista'],
    ['lixo: [\n', 'Erro em'],
    ['- a\n', 'categorias'],
  ])('erro no arquivo é apontado: %j', (text, message) => {
    fs.writeFileSync(file, text);
    expect(() => loadRules(file)).toThrow(message);
  });
});
