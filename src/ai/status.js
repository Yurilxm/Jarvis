import fs from 'node:fs';
import path from 'node:path';
import { dataPath } from '../config/paths.js';
import { DEEP_MODELS, usesFcc } from './fcc.js';

/**
 * Qual IA responde de verdade. A escuta e o painel são processos separados,
 * então quem usa a IA anota aqui o que aconteceu. Só nomes e horários: nunca a
 * frase nem a resposta.
 */
const file = () => dataPath('ia-estado.json');

function read() {
  try {
    const state = JSON.parse(fs.readFileSync(file(), 'utf-8'));
    return { ultima: state?.ultima ?? null, pausas: state?.pausas ?? {} };
  } catch {
    return { ultima: null, pausas: {} };
  }
}

function change(update) {
  try {
    const state = read();
    update(state);
    fs.mkdirSync(path.dirname(file()), { recursive: true });
    const tmp = `${file()}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state), 'utf-8');
    fs.renameSync(tmp, file());
  } catch { /* é só um indicador: nunca atrapalha a resposta */ }
}

export const noteAnswer = (id, em = Date.now()) => change((s) => { s.ultima = { id, em }; delete s.pausas[id]; });
export const notePause = (id, ate, cota) => change((s) => { s.pausas[id] = { ate, cota: Boolean(cota) }; });

const VIA = { gemini: 'Gemini', open_router: 'OpenRouter', nvidia_nim: 'NVIDIA NIM', ollama: 'Ollama', lmstudio: 'LM Studio', llamacpp: 'llama.cpp' };

/** "…/open_router/nvidia/nemotron-3.5-lightning:free" → { nome: "Nemotron 3.5 Lightning", servico: "OpenRouter" } */
export function describeModel(id) {
  const parts = String(id ?? '').split('/').filter(Boolean);
  const nome = (parts.at(-1) ?? '').replace(/:.*$/, '').split('-').filter(Boolean)
    .map((w) => (/^[a-z]?\d+[a-z]\w*$|^(vl|glm|gpt)$/i.test(w) ? w.toUpperCase() : w.replace(/^./, (c) => c.toUpperCase()))).join(' ');
  return { nome: nome || 'modelo padrão', servico: parts.map((p) => VIA[p]).find(Boolean) ?? null };
}

/**
 * @param {{ providers: { id: string, modelo: string, local: boolean }[], server: { online: boolean, model?: string } }} now
 * @returns {{ estado: 'ok'|'reserva'|'fora', atual: object|null, reserva: object|null, ordem: object[], ultima: object|null, proxy: string|null, agente: string|null, textos: string|null }}
 */
export function aiStatus({ providers, server, fcc = usesFcc(), agentModel = process.env.JARVIS_AGENT_MODEL, now = Date.now() }) {
  const { ultima, pausas } = read();
  const ordem = providers.map((p) => {
    const { nome, servico } = describeModel(p.modelo);
    const pause = pausas[p.id]?.ate > now ? pausas[p.id] : null;
    const situacao = p.local && fcc && !server.online ? 'fcc-server parado' : pause ? (pause.cota ? 'cota esgotada' : 'falhou agora há pouco') : null;
    return { id: p.id, nome, por: p.local ? (fcc ? 'fcc-server' : 'servidor local') : 'Gemini direto', servico: p.local ? servico : null, situacao };
  });
  const livres = ordem.filter((p) => !p.situacao);
  const last = ultima && ordem.find((p) => p.id === ultima.id);
  return {
    estado: !livres.length ? 'fora' : livres[0] === ordem[0] ? 'ok' : 'reserva',
    atual: livres[0] ?? null,
    reserva: livres[1] ?? null,
    ordem,
    ultima: last ? { nome: last.nome, por: last.por, em: ultima.em } : null,
    proxy: fcc ? (server.online ? 'no ar' : 'parado') : null,
    agente: fcc && server.online ? describeModel(agentModel || server.model).nome : null,
    textos: fcc && server.online ? describeModel(DEEP_MODELS[0]).nome : null,
  };
}
