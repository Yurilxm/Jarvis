import { decodeEntities, htmlToText, mailParts } from './body.js';
import { normalize } from '../voice/intentMatcher.js';

/**
 * O botão "confirmar acesso" de um e-mail. É o alvo preferido de golpe, então
 * só vale com o remetente confirmado pelo provedor, HTTPS e um endereço do
 * mesmo domínio de quem mandou. Abrir é no navegador, depois do "sim".
 */
const ACTION = /\b(verif\w+|confirm\w+|autoriz\w+|authoriz\w+|aprov\w+|approve|aceit\w+|accept|log ?in|sign ?in|entrar|valid\w+|ativ\w+|activate)\b/;
const REFUSE = /\b(unsubscribe|descadastr\w+|cancelar inscricao|privacidade|privacy|termos|terms|ajuda|help|suporte|support|nao fui eu|wasn t me|not me|alterar senha|change password|reset)\b/;
const SECOND = new Set(['com', 'co', 'org', 'net', 'gov', 'edu']);

/** "click.discord.com" → "discord.com"; "loja.com.br" → "loja.com.br" */
export function baseDomain(host) {
  const parts = String(host).toLowerCase().replace(/\.$/, '').split('.');
  if (parts.length < 2 || parts.some((p) => !/^[a-z0-9-]+$/.test(p))) return null;
  return parts.slice(parts.length > 2 && parts.at(-1).length === 2 && SECOND.has(parts.at(-2)) ? -3 : -2).join('.');
}

/** Só a primeira linha vale: é a do provedor de quem recebeu; as de baixo o remetente pode inventar. */
export function senderConfirmed(raw) {
  const head = raw.slice(0, Math.max(0, raw.search(/\r?\n\r?\n/))).replace(/\r?\n[ \t]+/g, ' ');
  const first = head.match(/^authentication-results:(.*)$/im)?.[1] ?? '';
  return /\bdmarc=pass\b/i.test(first);
}

function links(html) {
  const lower = html.toLowerCase();
  const out = [];
  for (let at = lower.indexOf('<a '); at >= 0 && out.length < 200; at = lower.indexOf('<a ', at + 3)) {
    const close = html.indexOf('>', at);
    if (close < 0) break;
    const href = html.slice(at, Math.min(close, at + 8192)).match(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i);
    const end = lower.indexOf('</a', close);
    if (href) out.push({ url: decodeEntities(href[1] ?? href[2] ?? href[3]).trim(), label: htmlToText(html.slice(close + 1, end < 0 ? close + 400 : Math.min(end, close + 4000))).replace(/\s+/g, ' ').trim().slice(0, 80) });
  }
  return out;
}

/** @returns {{ url: string, site: string, botao: string }|{ motivo: string }} */
export function findAccessLink({ message, raw }) {
  if (message.authFailed || !senderConfirmed(raw)) return { motivo: 'Não vou abrir: o Yahoo não confirmou que esse e-mail veio mesmo de quem diz. Pode ser golpe.' };
  const from = baseDomain(String(message.from).split('@').pop());
  const found = links(mailParts(raw).html.join('\n')).map(({ url, label }) => {
    try {
      const u = new URL(url);
      return { u, label, words: normalize(label) };
    } catch { return null; }
  }).filter((l) => l && l.u.protocol === 'https:' && !l.u.username && !l.u.port && ACTION.test(l.words) && !REFUSE.test(l.words));
  const own = found.filter((l) => from && baseDomain(l.u.hostname) === from);
  if (!own.length) return { motivo: found.length ? 'Não vou abrir: o botão desse e-mail leva para outro site, diferente de quem mandou.' : 'Não achei um botão de confirmar nesse e-mail. Ele está aberto no painel para você ver.' };
  return { url: own[0].u.href, site: own[0].u.hostname, botao: own[0].label };
}
