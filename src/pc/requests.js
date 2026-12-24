import { normalize, stripPoliteness, stripWakeWord } from '../voice/intentMatcher.js';

/** "Abre o Chrome", "aumenta o volume", "bloqueia o PC": o que fazer no computador. */

const SITES = {
  youtube: 'https://www.youtube.com', gmail: 'https://mail.google.com', google: 'https://www.google.com', github: 'https://github.com', netflix: 'https://www.netflix.com', instagram: 'https://www.instagram.com', facebook: 'https://www.facebook.com',
  twitch: 'https://www.twitch.tv', twitter: 'https://x.com', linkedin: 'https://www.linkedin.com', chatgpt: 'https://chatgpt.com', yahoo: 'https://mail.yahoo.com', drive: 'https://drive.google.com', 'google drive': 'https://drive.google.com', 'whatsapp web': 'https://web.whatsapp.com',
};
const COMPUTER = '(?:o |a |meu |esse |este |do |da )*(?:computador|pc|maquina|windows|tela do (?:computador|pc))';
const TAIL = /\s*\b(por favor|(ai )?(para|pra) (mim|eu (ver|usar|jogar))|agora|ai|aqui|no (meu )?(computador|pc)|no windows|entendeu|ta)\s*$/;
/** Isto é do Jarvis, do git ou do e-mail, não um programa. */
const NOT_APP = /\b(emails?|branch(es)?|commits?|prs?|pull|tasks?|tarefas?|issues?|jira|readme|comandos?|resumo|relatorio|painel|agente|quarentena|contexto|servidor|projetos?|janela|tela|sessao|escuta|microfone|isso|ele|ela|esse|essa|extensao|site)\b/;

const clean = (s) => { let t = s.trim(); for (let p = ''; p !== t;) { p = t; t = t.replace(TAIL, '').trim(); } return t; };

/** @returns {{ acao: string, alvo?: string, tipo?: 'pasta'|'jogo'|'app', url?: string, valor?: number, claro?: boolean }|null} */
export function pcRequest(text) {
  const t = normalize(stripPoliteness(stripWakeWord(text)) || text).replace(/^(voce )?(consegue|pode|poderia|quero que voce|quero que|eu quero|quero)\s+/, '').replace(/^(me )?(ai )?/, '');
  if (/\bnao\b/.test(t)) return null;

  if (/\bvolume\b|\b(som|audio)\b/.test(t)) {
    const level = Number(t.match(/\b(\d{1,3})\b/)?.[1]);
    if (/\bvolume\b/.test(t) && level <= 100 && /\b(em|para|a|no|na)\s+\d/.test(t)) return { acao: 'volume', valor: level };
    if (/\b(aument\w+|sobe|subir|suba|mais alto)\b/.test(t)) return { acao: 'mais' };
    if (/\b(abaix\w+|diminu\w+|baixa\w*|desce|mais baixo)\b/.test(t)) return { acao: 'menos' };
    if (/\b(mut\w+|tira\w*|corta|desliga\w*|silenci\w+|volta\w*|liga)\b.*\b(som|audio|volume)\b/.test(t)) return { acao: 'mudo' };
  }
  if (/\b(musica|video|faixa)\b/.test(t) && t.split(' ').length <= 6) {
    if (/\b(proxim\w+|pula\w*|passa\w*|avanca)\b/.test(t)) return { acao: 'proxima' };
    if (/\b(anterior|volta a musica|musica de antes)\b/.test(t)) return { acao: 'anterior' };
    if (/^(paus\w+|para|pare|continua\w*|despausa|toca|retoma)\b/.test(t)) return { acao: 'tocar' };
  }
  if (new RegExp(`^(bloque\\w+|trav\\w+|tranc\\w+) ${COMPUTER}`).test(t)) return { acao: 'bloquear' };
  if (/\b(cancela\w*|desist\w*|nao)\b.*\b(desligamento|reinicio|de desligar|reinicializacao)\b/.test(t)) return { acao: 'nao-desligar' };
  if (new RegExp(`^(desliga\\w*) ${COMPUTER}`).test(t)) return { acao: 'desligar' };
  if (new RegExp(`^(reinicia\\w*) ${COMPUTER}`).test(t)) return { acao: 'reiniciar' };
  if (/^(minimiza\w* (tudo|as janelas|todas)|mostra\w* a area de trabalho)/.test(t)) return { acao: 'minimizar' };

  const m = t.match(/^(abre|abrir|abra|abri|inicia|iniciar|executa|executar|joga|jogar|entra|entrar|fecha|fechar|feche|encerra|encerrar)\s+(?:(?:n[oa]|em)\s+)?(?:(?:o|a|os|as|um|uma|meu|minha|meus|minhas)\s+)*(.+)$/);
  if (!m) return null;
  const closing = /^(fech|encerr)/.test(m[1]);
  let rest = clean(m[2]);
  const kind = rest.match(/^(pasta|jogo|programa|aplicativo|app|site|navegador)(?:\s+(?:d[aeo]s?|chamad[oa]))?\s+(.+)$/);
  const tipo = kind && (kind[1] === 'pasta' ? 'pasta' : kind[1] === 'jogo' ? 'jogo' : kind[1] === 'site' ? 'site' : 'app');
  if (kind) rest = clean(kind[2].replace(/^(?:o|a|os|as|meus?|minhas?)\s+/, ''));
  if (/^(pasta de )?(explorar|exploracao|explorador)$/.test(rest) || (tipo === 'pasta' && /^explora/.test(rest))) return { acao: 'abrir', tipo: 'app', alvo: 'explorador de arquivos', claro: true };
  if (/^(pasta|jogo|programa|aplicativo|app|site)$/.test(rest)) return { acao: 'qual', tipo: rest };
  if (!rest || rest.split(' ').length > 6 || (!kind && NOT_APP.test(rest))) return null;
  if (closing) return tipo === 'pasta' || tipo === 'site' ? null : { acao: 'fechar', alvo: rest, claro: Boolean(kind) };
  if (Object.hasOwn(SITES, rest) && (!tipo || tipo === 'site')) return { acao: 'abrir', tipo: 'site', alvo: rest, url: SITES[rest] };
  return { acao: 'abrir', alvo: rest, ...(tipo && tipo !== 'site' ? { tipo } : {}), claro: Boolean(kind) };
}
