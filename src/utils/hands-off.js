/**
 * Os testes rodam no computador de verdade da pessoa: sem esta trava, um deles
 * já abriu as Configurações do Windows e mandou Ctrl+C na janela da frente.
 * `tests/setup.js` liga a variável; quem abre janela ou mexe no Windows confere.
 */
export const handsOff = (env = process.env) => env.JARVIS_SEM_JANELAS === '1';
