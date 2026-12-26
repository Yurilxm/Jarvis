/** Pedidos ao aplicativo: cada um tem um número, e a resposta chega por ele. */
let ultimo = 0;
const esperando = new Map();
window.resposta = (id, valor) => { esperando.get(id)?.(valor); esperando.delete(id); };
export const pedir = (nome, ...dados) => new Promise((resolver) => { const id = ++ultimo; esperando.set(id, resolver); window.JarvisTv[nome](id, ...dados); });
