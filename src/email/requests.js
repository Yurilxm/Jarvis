import { normalize, stripWakeWord } from '../voice/intentMatcher.js';

/**
 * Pedidos sobre e-mail em linguagem natural: o que fazer e com quais. Tudo
 * local: nem a busca nem o e-mail passam pela IA.
 */

const TRASH = /\b(apag\w*|exclu\w*|delet\w*|esvazi\w*|jog\w*\b.*\bfora|lixeira|(para o|no|pro) lixo)\b/;
const AWAY = /\b(tir\w+|remov\w+|retir\w+|arquiv\w+|limp\w+|mov\w+|mand\w+|coloc\w+|bot\w+|poe|joga\w*)\b/;
const UNDO = /\b(desfaz\w*|desfac\w*|devolv\w*|restaur\w*|recuper\w*|(traz|traga|trazer|volta|voltar|bota|coloca|poe) .*de volta)\b/;
const AGENT = /\b(agente|claude|codar|coding|programar|codando)\b/;
const READ = /\b(le|leia|ler|lendo|leu|o que (diz|fala|ta escrito|esta escrito)|do que (fala|se trata)|resume|resuma)\b/;
const FIND = /\b(ach\w+|encontr\w+|procur\w+|busc\w+|localiz\w+|cade|onde|mostr\w+|abr\w+|abre|tem|tenho|vendo|ve|ver|viu|recebi|chegou|veio)\b/;
const NOT = /\bnao (precisa )?(apag|exclu|delet|tir|mov|arquiv|mex)\w*/;
const FAILURE = /\b(erros?|falh\w+|quebr\w+|deu errado|workflow)\b/;
const OTHER_WORK = /\b(branch(es)?|commits?|tasks?|tarefas?|issues?|jira|prs?|arquivos?|pastas?|projetos?|repositorios?)\b/;
/** "Aceita o login do Discord", "clica no link pra confirmar" */
const ACCESS = /\b(aceit\w+|confirm\w+|autoriz\w+|verific\w+|valid\w+|clic\w+)\b.*\b(login|logar|acesso|conta|link|entrada|cadastro|localizacao|botao)\b/;
const ACCESS_WORD = /^(aceit|confirm|autoriz|verific|valid|clic|faz|login|logar|acesso|conta|link|entrada|cadastro|localizacao|botao)\w*$/;
const TRANSLATE = /\b(traduz\w*|traduc\w*|em portugues)\b/;
const LATEST = /\b(ultim[oa]s?|mais (recente|novo))\b/;
/** "...pra gente corrigir": diz para quê, não qual e-mail. */
const PURPOSE = /\b(para|pra) (?:(?:a )?gente |nos |eu |ele |ela |voce )?(?:(?:poder|comecar a|ir) )?(corrig|consert|arrum|resolv|codar|analis|olhar|investig|mex|trabalh)\w*.*$/;
const COMPOSE = /\b(respond\w+|escrev\w+|envi\w+)\b/;
const MAIL = /\b(emails?|quarentena|lixeira|spams?|propagandas?|promocoes|newsletters?)\b/;
const MANY = /\b(emails|tudo|todos|todas|esses|spams?|propagandas?|promocoes|newsletters?|os lixos?|o lixo|de lixo)\b/;
const THIS = /\b(esse|este|desse|deste|nesse|ele|dele|isso|aquele)\b/;

/** Palavras que não ajudam a achar um e-mail. */
const FILLER = new Set(`a o as os um uma uns umas de do da dos das d e em no na nos nas para por com sem que qual quais quem me mim meu minha meus minhas eu voce vc ele ela eles isso isto esse essa este esta esses essas aquele aquela
ai aqui la ali ta to esta estao estou tava foi ser sao era deu dar da pode poderia consegue conseguir quero queria favor jarvis agora ja so mais outro outra tudo todo todos toda todas tambem entao assim mesmo sim nao tipo ne oi ei bom cara
email emails caixa entrada mensagem mensagens lixo lixeira spam quarentena propaganda propagandas promocoes promocao newsletter newsletters fora volta importante importantes lido lidos ler ultimo ultimos novo novos recente recentes primeiro dois duas tres quatro cinco chegar chegaram
dizendo falando fala falar dizer diga conta contar explica explicar dele dela sobre veio vieram mandou mandaram chegou recebi tem tenho vendo ve ver viu cade onde le leia lendo leu resume resuma escrito trata se como tela painel conversa chat voz alto alta depois
acesso acabou acabei fale perfeito obrigado obrigada legal beleza verdade traduz traduzir traduza portugues ingles porque como
algum alguma alguns algumas quantos quantas quanto traz traga trazer desfaz devolve leva levar leve realmente pro pra lixos serio certeza
agente claude codar coding programar codigo projeto aplicativo app site repositorio comeca comecar gente abre abrir abra acha achar ache encontra encontrar encontre procura procurar procure busca buscar busque localiza mostra mostrar mostre
apaga apagar apague exclui excluir exclua deleta deletar delete esvazia esvaziar joga jogar jogue tira tirar tire remove remover remova retira retirar arquiva arquivar limpa limpar limpe move mover mova manda mandar mande coloca colocar coloque bota botar poe`.split(/\s+/));
const NUMBERS = { dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10, quinze: 15, vinte: 20, trinta: 30, cinquenta: 50, cem: 100 };
const COUNTED = new RegExp(`\\b(${Object.keys(NUMBERS).join('|')})\\b(?= (?:(?:primeiros|ultimos) )?(?:e ?mails|mensagens|propagandas|promocoes))`);
/** O filtro "lixo" do painel. "Joga no lixo" é o destino, e não de onde tirar. */
const JUNK = /\b(?:do|de|filtro|pasta|(?:esta\w*|tao|ta) no) (?:filtro )?lixo\b/;
const FAILURE_WORD = /^(erros?|falh\w*|quebr\w*|errado|workflow)$/;

/** "Tá bom, já li, então apaga": resposta a quem acabou de ouvir um e-mail. */
const DONE = /^(?:(?:ah|ta|ta bom|ta certo|ok|beleza|certo|entendi|pronto|para|(?:eu |voce )?ja (?:li|vi|ouvi|sei|entendi|fez|leu|falou)(?: (?:tudo|isso|ele))*(?: com o e ?mail)?|entao|ai|agora|e)\s+)*(?:pode |quero que (?:voce )?)?(?:apag|exclu|delet)\w+(?: (?:ele|isso|esse|esse e ?mail|o e ?mail))?(?: (?:entao|pra mim|para mim|por favor))?$/;

/**
 * @param {string} text
 * @param {{ recent?: boolean, project?: { name: string } }} [ctx] - `recent`: um e-mail é o assunto da conversa
 * @returns {{ acao: 'achar'|'ler'|'quarentena'|'lixeira'|'desfazer'|'agente'|'estado'|'acesso', varios: boolean, atual: boolean, naQuarentena?: boolean, limite?: number, busca: object }|null}
 */
export function mailRequest(text, { recent = false, project } = {}) {
  if (recent && DONE.test(normalize(stripWakeWord(text)).replace(/[^a-z0-9]+/g, ' ').trim())) return { acao: 'lixeira', varios: false, atual: true, busca: { palavras: [], falha: false }, naQuarentena: false };
  const t = normalize(text);
  const about = MAIL.test(t);
  if (NOT.test(t) || extensionRequest(text)) return null;
  const failure = FAILURE.test(t);
  const accepts = !TRASH.test(t) && (about || recent || /\b(login|acesso)\b/.test(t)) && ACCESS.test(t) && !/\b(verifi|confer|confir|olha|ve|veja)\w* se\b/.test(t);
  if (!accepts && !about && !(recent && (THIS.test(t) || TRANSLATE.test(t) || /\b(tudo|erro)\b/.test(t)) && !/\b(branch(es)?|commits?|tasks?|tarefas?|issues?|jira|prs?)\b/.test(t))) return null;

  const words = (AGENT.test(t) ? t.replace(PURPOSE, '') : t).split(' ').filter((w) => w.length > 1 && !FILLER.has(w) && !/^\d+$/.test(w) && !FAILURE_WORD.test(w));
  const sender = [...t.matchAll(/\b(?:emails?|propagandas?|tudo|todos|promocoes|newsletters?) (?:que (?:veio|vieram|chegou) )?(?:d[aeo]s?|pel[ao]) (?:(?:o|a) )?([\p{L}\p{N}]+)/gu)].map((m) => m[1]).find((w) => words.includes(w));
  const busca = { palavras: words, falha: failure, ...(sender ? { remetente: sender } : {}), ...(project ? { projeto: project.name } : {}) };
  const some = words.length > 0 || failure || Boolean(project);
  const varios = MANY.test(t) && !/\b(esse|este|desse|o) email\b/.test(t);
  const request = (acao, extra = {}) => ({ acao, varios, atual: !some || (THIS.test(t) && !words.length && !project && !failure), busca, ...extra });
  const limite = Number(t.match(/\b(\d{1,4})\b/)?.[1]) || NUMBERS[t.match(COUNTED)?.[1]] || undefined;

  if (accepts) return request('acesso', { atual: recent && !sender, busca: { ...busca, palavras: words.filter((w) => !ACCESS_WORD.test(w)) } });
  if (UNDO.test(t)) return request('desfazer');
  if (TRANSLATE.test(t)) return request('traduzir', { atual: recent || !some });
  // "Leva esse erro para o agente": é o da conversa, mesmo que sobre alguma palavra na frase
  if (AGENT.test(t)) return request('agente', recent && THIS.test(t) && !project && !sender ? { atual: true } : {});
  if (TRASH.test(t) && about && !some && !/\bquarentena\b/.test(t) && (JUNK.test(t) || (limite && /\bultimos\b/.test(t)))) return request('lixeira', { varios: true, atual: false, limite, ...(JUNK.test(t) ? { grupo: 'lixo' } : { recentes: true }) });
  if (TRASH.test(t)) return request('lixeira', { limite, naQuarentena: /\bquarentena\b/.test(t) });
  if (about && COMPOSE.test(t)) return null;
  if (/\bquarentena\b/.test(t) && !AWAY.test(t) && /\b(como|quantos|status|tem|esta)\b/.test(t)) return request('estado');
  if (AWAY.test(t) && (about || recent) && !(OTHER_WORK.test(t) && !about) && !/\b(tela|conversa|chat|terminal)\b/.test(t)) return request('quarentena', { limite });
  const latest = about && !varios && LATEST.test(t);
  if (recent && latest && some && READ.test(t)) return request('ler', { atual: false });
  if (latest && !some) return request(READ.test(t) && !/\bqual\b/.test(t) ? 'ler' : 'achar', { ultimo: true, atual: false });
  if (READ.test(t) && !varios && (some || recent || THIS.test(t) || /\bultimo\b/.test(t))) return request('ler');
  if (about && some && FIND.test(t)) return request('achar');
  return null;
}

/**
 * Assunto é a própria extensão, não os e-mails: "já instalei, vê se deu certo",
 * "tem como excluir o arquivo jarvis-quarentena?".
 * @returns {'extension-status'|'extension-files'|null}
 */
export function extensionRequest(text) {
  const t = normalize(stripWakeWord(text));
  if (!/\b(extensao|extensoes|xpi|complemento)\b|\bjarvis[-_ .]quarentena\b/.test(t)) return null;
  if (/\b(verific\w*|confer\w*|confir\w*|(ve|ver|veja|olha|sabe|saber) se|instalei|instalhei|instalad[oa]|adicionei|adicionad[oa]|passei|coloquei|arrastei|funcionando|funcionou|deu certo|status|como (esta|ta))\b/.test(t) && !TRASH.test(t)) return 'extension-status';
  return TRASH.test(t) || /\b(arquivos?|pasta|corrompid\w+|xpi|dois|duas)\b|jarvis[-_ .]quarentena/.test(t) ? 'extension-files' : null;
}

const squash = (s) => normalize(s).replace(/[^\p{L}\p{N}]/gu, '');
const FAILED = /\b(fail(ed|ure|ing)?|falh\w+|erro|error)\b/;

/**
 * E-mails que combinam com a busca, do mais parecido ao menos; empate: o mais novo.
 * @param {object[]} items - não lidos, já classificados
 */
export function searchMail(items, { palavras = [], falha = false, remetente, projeto }) {
  return items.map((m) => {
    const from = squash(`${m.fromName} ${m.from}`);
    const subject = normalize(m.subject);
    const flat = squash(m.subject);
    if (remetente && !from.includes(remetente) && !flat.includes(remetente)) return null;
    if (projeto && !flat.includes(squash(projeto))) return null;
    let score = projeto ? 5 : 0;
    if (falha && FAILED.test(subject)) score += 3;
    for (const w of palavras) score += from.includes(w) ? 3 : w.length > 2 && flat.includes(w) ? 2 : 0;
    return score >= 2 ? { m, score } : null;
  }).filter(Boolean).sort((a, b) => b.score - a.score || (b.m.date ?? 0) - (a.m.date ?? 0));
}
