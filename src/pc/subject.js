import { drop, put, recall } from '../voice/context.js';

/** Do que se falou por último, para "apaga ela" cair no lugar certo. Só na memória. */
/** @param {'agenda'|'notion'|'email'} nome */
export const setSubject = (nome, dados, now = Date.now()) => put('assunto', { nome, dados }, now);
/** @returns {{ nome: string, dados?: object }|null} */
export const subject = (now = Date.now()) => recall('assunto', now);
export const forgetSubject = () => drop('assunto');
