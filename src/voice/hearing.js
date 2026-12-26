import { updateVoiceConfig } from './config.js';
import { normalize, stripWakeWord } from './intentMatcher.js';

/** "Está captando muito bagulho": passa a considerar só quem fala perto do microfone (`vozDePerto` no voice.json, lido em session.js). */
const TOO_MUCH = /\b(?:capt|peg|ouv|escut)\w* (?:muit\w+|tudo|demais|barulho|ruidos?|coisas? demais|(?:a )?(?:conversa|voz) d[eoa]s? (?:fundo|outr\w+|tv|televisao))\b|\b(?:muito|melhor\w+|diminu\w+|reduz\w*|tir\w+|cort\w+|filtr\w+)(?: \w+){0,3} (?:ruidos?|barulhos?)\b.*\b(?:microfone|mic|escuta|audio)\b|\b(?:ouve|ouca|escuta|escute) (?:so |mais )(?:de perto|perto|quem (?:fala|esta|ta) perto|eu|a mim)\b/;
const TOO_LITTLE = /\b(?:ouve|ouca|escuta|escute|capta|capte) (?:mais )?(?:de )?(?:longe|alto)\b|\b(?:escuta|microfone|sensibilidade) (?:mais sensivel|normal)\b|\b(?:nao|parou de) (?:esta |ta )?(?:me )?(?:ouv|escut)\w* (?:direito|bem|de longe)\b/;
const OTHER = /\b(musica|video|jogo|e ?mails?|commit\w*|projeto|celular|telefone|tv|televisao|mensage\w+|volume|vizinh\w+)\b/;

/** @returns {{ acao: 'perto'|'longe' }|null} */
export function hearingRequest(text) {
  const t = normalize(stripWakeWord(String(text))).replace(/[.,!?;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.split(' ').length > 16) return null;
  if (TOO_LITTLE.test(t)) return { acao: 'longe' };
  return TOO_MUCH.test(t) && (!OTHER.test(t) || /fundo/.test(t)) ? { acao: 'perto' } : null;
}

export function setHearing({ acao }, { save = updateVoiceConfig } = {}) {
  save({ vozDePerto: acao === 'perto' });
  return acao === 'perto'
    ? 'Certo, agora só considero quem fala perto do microfone. Se eu deixar de ouvir você, diga: ouve mais longe.'
    : 'Certo, voltei a ouvir também de mais longe.';
}
