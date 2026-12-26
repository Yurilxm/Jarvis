/**
 * O desenho interno da tela, por `dumpsys activity top`: meio segundo, contra 3
 * a 8 da leitura com textos. Não traz os textos, mas diz o que está visível, em
 * foco e, no Brasil TV, qual episódio está tocando (`mImgPlaying`).
 */
const LINE = /^( *)[\w.$]+\{\w+ ([VIG])\S* (\S+) (-?\d+),(-?\d+)-(-?\d+),(-?\d+)(?: #\w+ (?:app|android):id\/(\w+))?/;

/** @returns {{ id: string, x: number, y: number, w: number, h: number, visivel: boolean, foco: boolean, nivel: number, pai: object|null, filhos: object[] }[]} */
export function parseTop(text) {
  const all = [];
  const stack = [];
  for (const line of String(text).split(/\r?\n/)) {
    const m = line.match(LINE);
    if (!m) continue;
    const nivel = m[1].length;
    while (stack.length && stack.at(-1).nivel >= nivel) stack.pop();
    const pai = stack.at(-1) ?? null;
    const [l, t, r, b] = m.slice(4, 8).map(Number);
    const node = { id: m[8] ?? '', x: (pai?.x ?? 0) + l, y: (pai?.y ?? 0) + t, w: r - l, h: b - t, visivel: m[2] === 'V' && (pai?.visivel ?? true), foco: m[3][1] === 'F', nivel, pai, filhos: [] };
    pai?.filhos.push(node);
    stack.push(node);
    all.push(node);
  }
  return all;
}

const shown = (nodes, id) => nodes.find((n) => n.id === id && n.visivel && n.w > 0) ?? null;
export const has = (nodes, id) => Boolean(shown(nodes, id));

/** Vídeo ocupando a tela toda, sem lista nem painel por cima. */
export function videoOnly(nodes) {
  const root = nodes[0];
  const video = shown(nodes, 'mPlayerWindow') ?? shown(nodes, 'mPlayFrameLayout');
  if (!root || !video || video.w < root.w * 0.98 || video.h < root.h * 0.98) return false;
  return !['mPlaySettingView', 'mLvTab', 'mBtnContinue'].some((id) => has(nodes, id));
}

/** Os episódios da lista aberta por cima do vídeo. @returns {{ foco: boolean, tocando: boolean }[]|null} */
export function episodeRow(nodes) {
  const settings = shown(nodes, 'mPlaySettingView');
  if (!settings) return null;
  const under = (n) => { for (let p = n; p; p = p.pai) if (p === settings) return true; return false; };
  const list = nodes.find((n) => n.id === 'mSelectionView' && under(n));
  const row = list?.filhos.find((c) => c.filhos.some((i) => i.filhos.some((k) => k.id === 'mImgPlaying')));
  return row ? [...row.filhos].sort((a, b) => a.x - b.x).map((i) => ({ foco: i.foco, tocando: i.filhos.some((k) => k.id === 'mImgPlaying' && k.visivel) })) : null;
}

/** Muda quando a tela muda: ids, lugares e o que está visível. O que só pisca não conta. */
export const outline = (nodes) => nodes.filter((n) => n.visivel && !/Subtitle|Speed|Time|Seek|Progress/i.test(n.id)).map((n) => `${n.id}${n.x},${n.y},${n.w},${n.h}${n.foco ? 'F' : ''}`).join(';');
