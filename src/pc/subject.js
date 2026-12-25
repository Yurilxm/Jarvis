/** Do que se falou por último, para "apaga ela" cair no lugar certo. Só na memória. */
const RECENT_MS = 10 * 60 * 1000;
let last = { at: 0 };
/** @param {'agenda'|'notion'|'email'} nome */
export const setSubject = (nome, dados, now = Date.now()) => { last = { nome, dados, at: now }; };
/** @returns {{ nome: string, dados?: object }|null} */
export const subject = (now = Date.now()) => (last.nome && now - last.at < RECENT_MS ? last : null);
export const forgetSubject = () => { last = { at: 0 }; };
