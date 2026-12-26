import { nickOf, shownNick } from '../pc/contacts.js';
import { editDistance, normalize } from '../voice/intentMatcher.js';

/**
 * As notificações que o aplicativo do celular mandou, com o texto delas (decisão
 * do usuário). Só viram fala e cartões na conversa, na memória: nunca vão a log,
 * a disco nem à IA. Códigos de confirmação nem saem do celular.
 */
export const MARK = '@avisos ';
const BRANDS = { 'com.whatsapp': 'whatsapp', 'com.whatsapp.w4b': 'whatsapp', 'com.google.android.youtube': 'youtube', 'com.instagram.android': 'instagram', 'com.google.android.gm': 'gmail', 'com.discord': 'discord', 'com.facebook.katana': 'facebook', 'com.linkedin.android': 'linkedin', 'com.nu.production': 'nubank', 'com.mercadopago.wallet': 'mercadopago', 'com.spotify.music': 'spotify', 'com.netflix.mediaclient': 'netflix', 'com.ubercab': 'uber', 'br.com.brainweb.ifood': 'ifood', 'com.zhiliaoapp.musically': 'tiktok', 'com.twitter.android': 'x', 'tv.twitch.android.app': 'twitch', 'com.reddit.frontpage': 'reddit' };
const FAMILY = ['pai', 'mae', 'irmao', 'irma', 'avó', 'avô', 'vó', 'vô', 'tio', 'tia', 'esposa', 'marido', 'namorada', 'namorado'];
const clean = (s, max) => String(s ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** @returns {{ app: string, marca: string|null, de: string, texto: string, em: number }[]|null} null se não é uma lista (versão antiga do aplicativo, ou um aviso) */
export function parseNotifications(answer) {
  if (!String(answer ?? '').startsWith(MARK)) return null;
  try {
    const list = JSON.parse(answer.slice(MARK.length));
    return list.slice(0, 20).map((n) => ({ app: clean(n.app, 40) || 'Aplicativo', marca: Object.hasOwn(BRANDS, n.pacote) ? BRANDS[n.pacote] : null, de: clean(n.de, 80), texto: clean(n.texto, 400), em: Number(n.em) || 0 }));
  } catch { return null; }
}

/** "Carlos" → "seu pai", se a pessoa já contou quem é. */
function kin(name) {
  const said = normalize(name);
  const nick = said && FAMILY.find((f) => { const saved = nickOf(f); return saved && normalize(saved) === said; });
  return nick ? `${/^(mae|irma|avó|vó|tia|esposa|namorada)$/.test(nick) ? 'sua' : 'seu'} ${shownNick(nick)}` : '';
}
const spoken = (s) => s.replace(/https?:\/\/\S+/g, 'um link').replace(/[\p{Extended_Pictographic}\u{1F3FB}-\u{1F3FF}]+/gu, ' ').replace(/\s+/g, ' ').trim();
const end = (s) => (/[.!?…]$/.test(s) ? s : `${s}.`);
const cut = (s, max) => (s.length > max ? `${s.slice(0, max).replace(/\s+\S*$/, '')}…` : s);

function sayOne(n, max) {
  const de = spoken(n.de);
  const texto = cut(spoken(n.texto), max);
  const quem = [de, kin(n.de)].filter(Boolean).join(', ');
  if (n.marca === 'whatsapp') return texto ? `No WhatsApp, ${quem || 'alguém'}${kin(n.de) ? ',' : ''} escreveu: ${end(texto)}` : `No WhatsApp há mensagem de ${end(quem || 'alguém')}`;
  return `${n.app}: ${end([quem, texto].filter(Boolean).join(': ') || 'uma notificação')}`;
}

/** A pergunta fala de alguma delas? "Essa do Buser" → só as do Buser. */
export function about(list, text) {
  const said = normalize(text).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3);
  const names = (n) => normalize(`${n.app} ${n.de}`).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 3 && !/^(com|dos?|das?|para|seu|sua)$/.test(w));
  const hit = list.filter((n) => names(n).some((w) => said.some((s) => s === w || (w.length >= 5 && s.length >= 4 && editDistance(s, w) <= 2))));
  return hit.length ? hit : list;
}

/** Só as que esta pessoa mandou: "meu pai" vale pelo nome salvo. */
export function fromPerson(list, who) {
  const words = normalize(nickOf(who) ?? who).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2);
  return list.filter((n) => { const de = normalize(n.de).split(/[^\p{L}\p{N}]+/u); return words.length && words.every((w) => de.some((d) => d === w || (w.length >= 5 && editDistance(d, w) <= 1))); });
}

const COUNT = ['', 'uma', 'duas', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez'];
const many = (n, um, varios) => `${COUNT[n] ?? n} ${n === 1 ? um : varios}`;
const join = (l) => (l.length > 1 ? `${l.slice(0, -1).join(', ')} e ${l.at(-1)}` : l[0] ?? '');
const SYSTEM = /^(gerenciamento|sistema|android|configurac|system|google play|servicos|play store)/;

/** "Duas mensagens no WhatsApp, de Bruno e do seu pai. YouTube: canal tal." O texto fica nos cartões. */
function summary(list) {
  const groups = new Map();
  for (const n of list) { const key = SYSTEM.test(normalize(n.app)) ? '' : n.app; groups.set(key, [...(groups.get(key) ?? []), n]); }
  const chat = (n) => /^(whatsapp|discord|telegram|messenger|instagram)$/.test(n.marca ?? '') || /\b(mensagens|telegram|sms)\b/.test(normalize(n.app));
  const parts = [...groups].filter(([app]) => app).sort((a, b) => chat(b[1][0]) - chat(a[1][0])).map(([app, l]) => {
    if (chat(l[0])) {
      const names = [...new Set(l.map((n) => (kin(n.de) ? kin(n.de).replace(/^seu /, 'do seu ').replace(/^sua /, 'da sua ') : cut(spoken(n.de), 40) && `de ${cut(spoken(n.de), 40)}`)).filter(Boolean))];
      return `${many(l.length, 'mensagem', 'mensagens')} no ${app}${names.length ? `, ${join(names.slice(0, 4))}${names.length > 4 ? ' e outros' : ''}` : ''}`;
    }
    const what = cut(spoken(l[0].de || l[0].texto), 50);
    return l.length > 1 ? `${many(l.length, 'notificação', 'notificações')} do ${app}` : `${app}${what ? `: ${what}` : ''}`;
  });
  const shown = parts.slice(0, 5);
  const system = (groups.get('')?.length ?? 0) + parts.length - shown.length;
  if (system) shown.push(shown.length ? `e mais ${many(system, 'aviso', 'avisos').replace(/^uma/, 'um').replace(/^duas/, 'dois')}` : `só ${many(system, 'aviso', 'avisos').replace(/^uma/, 'um').replace(/^duas/, 'dois')} do sistema`);
  return shown.map((s) => end(s.replace(/^./u, (c) => c.toUpperCase()))).join(' ');
}

/** Resumo por aplicativo; com `detalhe`, lê o texto. @param {{ detalhe?: boolean }} [opts] */
export function sayNotifications(list, { soWhatsApp = false, detalhe = false } = {}) {
  if (!list.length) return soWhatsApp ? 'Nenhuma mensagem pendente no WhatsApp do celular.' : 'Não há notificações no celular.';
  if (!detalhe) return summary(list);
  const first = list.slice(0, 6);
  const rest = list.length - first.length;
  return `${first.map((n) => sayOne(n, 260)).join(' ')}${rest ? ` E mais ${rest}, nos cartões da conversa.` : ''}`;
}
