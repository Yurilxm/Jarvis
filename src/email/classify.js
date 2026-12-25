import { DEFAULT_RULES } from './rules.js';

/**
 * Classificador local de e-mails. Só lê os campos já extraídos dos
 * cabeçalhos: nada é enviado para fora e nada é alterado.
 *
 * Ordem: regras da pessoa → aviso de segurança ou financeiro → sinais de
 * envio em massa. Na dúvida fica "normal", nunca "lixo".
 */

export const CATEGORIES = ['importante', 'normal', 'lixo'];
export const CATEGORY_LABELS = { importante: 'importantes', normal: 'normais', lixo: 'lixo / envio em massa' };

/** Minúsculas e sem acento, para comparar "Fatura" com "fatura". */
export const simplify = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');

const SECURITY = new RegExp([
  'codigo de (verificacao|seguranca|acesso|confirmacao)', 'verification code', 'security (alert|code|notice)', 'alerta de seguranca',
  '(redefin|alter|troc|recuper)\\w* (a |de |sua )*senha', 'password (reset|changed)', 'reset your password', 'senha (foi )?(alterada|redefinida)',
  'nov[oa] (login|acesso|dispositivo)', '(unrecognized|unknown) (device|login)', 'signed in to your', 'new (login|sign-?in|device)', 'tentativa de (login|acesso)', 'atividade (suspeita|incomum)', 'unusual activity',
  'access token', 'api key', 'chave de api', 'secret (detected|exposed|leaked)', 'exposed', 'incidents? (detected|found)', 'vulnerabilit',
  'verifi(que|car) (seu|o) e-?mail', 'verify your (email|account)', 'dados da sua conta', 'files were .{0,20}deleted',
  // mudanças na conta: quem não as fez precisa saber
  'duas etapas', 'two-factor', 'chave de acesso (gerada|removida|adicionada|criada)', 'habilitacao de seguranca', 'mudanca de senha', 'senha .{0,30}foi (alterada|redefinida|trocada)',
  'endereco de e-?mail (foi )?(adicionad|alterad|removid)', 'email address was (added|removed|changed)', 'public key was added', 'application has been added', 'informacoes de conta foram alteradas', 'mudancas nas suas configuracoes',
  'nov[oa] (inicio de sessao|localizacao)', 'dispositivo autorizado', 'entrada na (sua )?conta', 'seu codigo \\d{4,}',
  'conta .{0,40}(foi recuperada|sera (excluida|encerrada|apagada)|foi (excluida|encerrada|bloqueada))', 'account is (being deleted|no longer recoverable)', 'sign in to your .{0,20}account',
].join('|'));

const MONEY = new RegExp([
  '\\bfatura', '\\bboleto', '\\bvenc(e|imento|ida)\\b', 'comprovante', 'nota fiscal', '\\bnf-?e\\b', 'cobranca', 'invoice', '\\breceipt', 'recibo',
  'pagamento .{0,60}\\b(recebido|aprovado|recusado|confirmado|pendente|nao)', 'seu cartao .{0,25}(chegou|a caminho|entregue|bloqueado)', 'payment (failed|received|due)', 'pix (recebido|enviado)', 'transferencia (recebida|enviada)',
  'assinatura .{0,40}(cancelad|suspens|expir|renovad)', 'subscription .{0,40}(cancel|expir|renew|end)', 'estorno', 'reembolso', 'refund',
  'subscription .{0,20}deactivated', 'assinatura .{0,40}desativad', 'recurring billing', 'payment details to keep', 'informe de rendimentos', 'project has been paused', 'database (has expired|expires soon)',
].join('|'));

const LIFE = new RegExp([
  'entrevista', 'interview', 'processo seletivo', 'proposta de (emprego|estagio|trabalho)', '\\bcontrato\\b', 'matricula', '\\bprova\\b', 'consulta (medica|marcada|confirmada)',
  'intimacao', 'imposto', 'convite para (a )?reuniao', 'prazo (final|termina|encerra)', 'preenchimento obrigatorio',
].join('|'));

const PROMO = new RegExp([
  '\\d+ ?% ?(off|de desconto)', '\\boff\\b', 'desconto', 'cupom', 'oferta', 'promoc', 'frete gratis', 'imperdivel', 'ultim[ao]s? (chance|dias?|horas?|unidades)',
  'black friday', 'cyber monday', '\\bsale\\b', 'liquida', 'cashback', 'ganhe\\b', 'gratis\\b', 'aproveite', 'so hoje', 'exclusiv[oa]', 'sorteio', 'premios?\\b', 'limite de credito', 'pre-?aprovado', '\\bbonus\\b',
  '\\b(emita|cobre|gere|venda) .{0,25}boleto', '\\[[^\\]]*\\bnews(letter)?\\]',
].join('|'));

/** Basta o assunto, mesmo sem descadastro nem remetente de campanha. */
const OBVIOUS_PROMO = /\d+ ?% ?(off|de desconto|de bolsa|\+ desconto)|desconto (de \d|liberado|extra)|descontos que|em promocao|\bcupom|frete gratis|black friday/;
/** Fala de fatura ou pagamento para ensinar, não para cobrar. */
const LESSON = /\bsaiba tudo\b|\bdicas (para|de)\b/;
/** Vem em massa, mas a pessoa pode precisar: nunca é lixo. */
const STUDY = /\brematricula|calendario academico|atividades complementares/;
const BROKEN_RUN = /\b(run|build|deploy(ment)?|pipeline|workflow) failed\b|falh(a|ou) (no|na|o|a)? ?(deploy|build|pipeline)/;

/** Subdomínio ou domínio próprio de campanha: "mkt.loja.com", "email-loja.com.br". */
const MARKETING_HOST = /(^|\.)(mkt|marketing|market|news|newsletter|edm|e|em|email|emails|campanhas?|promo|ofertas?|novidades|info|contato|contatos|updates|learn|t|mc)\.[^.]+\.|^(email-|campanhas|contatovoude|news-)|email\.com(\.br)?$/;
/** Avisos de ferramentas de trabalho trazem link de descadastro, mas não são propaganda. */
const WORK_HOST = /(^|\.)(github\.com|gitlab\.com|atlassian\.net|sentry\.io|codacy\.com|render\.com|supabase\.com)$/;
const PERSONAL_HOST = /^(gmail|hotmail|outlook|live|icloud|yahoo|bol|uol|terra|proton|protonmail)\.(com|com\.br|me)$/;
const ROBOT = /^(no-?reply|nao-?responda|noreply|notifications?|notificacoes|mailer|newsletter|marketing|news|info|contato)\b/;

/** "loja.com" vale também para "mkt.loja.com"; "a@b.com" só para o endereço exato. */
function senderMatches(from, rule) {
  const r = simplify(rule).trim().replace(/^\*?@/, '');
  if (!r) return false;
  if (r.includes('@')) return from === r;
  const host = from.split('@')[1] ?? '';
  return host === r || host.endsWith('.' + r);
}

function fromRules(from, subject, rules) {
  for (const category of CATEGORIES) { // "importante" vence se houver conflito
    const rule = rules[category];
    const sender = rule?.remetentes?.find((r) => senderMatches(from, r));
    if (sender) return { category, reason: `sua regra: remetente ${sender}` };
    const text = rule?.assuntos?.find((s) => simplify(s).trim() && subject.includes(simplify(s).trim()));
    if (text) return { category, reason: `sua regra: assunto "${text}"` };
  }
  return null;
}

/**
 * @param {{ from: string, subject: string, listUnsubscribe?: boolean, bulk?: boolean, authFailed?: boolean }} message
 * @param {object} [rules] - ver rules.js
 * @returns {{ category: 'importante'|'normal'|'lixo', reason: string }}
 */
export function classify(message, rules = DEFAULT_RULES) {
  const from = simplify(message.from);
  const subject = simplify(message.subject);
  const [user, host = ''] = from.split('@');
  const massive = Boolean(message.listUnsubscribe || message.bulk);

  // Remetente que não passou na verificação do Yahoo pode ser falso: nem a
  // regra da pessoa o torna importante.
  const ruled = fromRules(from, subject, rules);
  if (message.authFailed && (!ruled || ruled.category === 'importante')) {
    return { category: 'normal', reason: 'remetente não confirmado, confira antes de clicar' };
  }
  if (ruled) return ruled;

  const promo = PROMO.test(subject);
  const campaign = MARKETING_HOST.test(host);
  if (SECURITY.test(subject) && !promo) return { category: 'importante', reason: 'segurança da conta' };
  if (MONEY.test(subject) && !promo && !LESSON.test(subject) && !(massive && campaign)) return { category: 'importante', reason: 'pagamento ou assinatura' };
  if (LIFE.test(subject) && !promo && !massive) return { category: 'importante', reason: 'compromisso ou prazo' };
  if (PERSONAL_HOST.test(host) && !massive && !ROBOT.test(user)) return { category: 'importante', reason: 'pessoa' };

  if (WORK_HOST.test(host) && BROKEN_RUN.test(subject)) return { category: 'importante', reason: 'automação falhou' };
  if (WORK_HOST.test(host) && !promo) return { category: 'normal', reason: 'ferramenta de trabalho' };
  if (massive && !promo && STUDY.test(subject)) return { category: 'normal', reason: 'vida acadêmica' };
  if (massive) return { category: 'lixo', reason: promo ? 'promoção' : 'envio em massa' };
  if (promo && (campaign || ROBOT.test(user))) return { category: 'lixo', reason: 'promoção' };
  if (OBVIOUS_PROMO.test(subject) && !PERSONAL_HOST.test(host)) return { category: 'lixo', reason: 'promoção' };
  if (campaign) return { category: 'lixo', reason: 'endereço de campanha' };
  return { category: 'normal', reason: 'sem sinal especial' };
}

/**
 * @param {object[]} messages
 * @param {object} [rules]
 * @returns {{ items: object[], counts: Record<string, number> }} mensagens com `category` e `reason`
 */
export function classifyAll(messages, rules = DEFAULT_RULES) {
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
  const items = messages.map((m) => {
    const result = classify(m, rules);
    counts[result.category] += 1;
    return { ...m, ...result };
  });
  return { items, counts };
}

/**
 * Junta avisos repetidos (mesmo remetente e assunto, fora os números) para um
 * só não ocupar a lista inteira. Fica o primeiro de cada grupo, com `repeated`.
 * @param {object[]} items
 * @param {{ members?: boolean }} [opts] - com `members`, cada grupo lista os seus e-mails
 */
export function groupRepeated(items, { members = false } = {}) {
  const groups = new Map();
  for (const m of items) {
    const key = `${m.from}|${simplify(m.subject).replace(/\d+/g, '#').trim()}`;
    const group = groups.get(key);
    if (group) { group.repeated += 1; group.members?.push(m); }
    else groups.set(key, { ...m, repeated: 1, ...(members ? { members: [m] } : {}) });
  }
  return [...groups.values()];
}
