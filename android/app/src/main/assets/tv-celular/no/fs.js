// Os arquivos do Jarvis, no celular, ficam na memória do próprio aplicativo
const ler = (nome) => { const texto = localStorage.getItem(nome); if (texto === null) throw new Error('não existe'); return texto; };
export default { readFileSync: ler, writeFileSync: (nome, texto) => localStorage.setItem(nome, texto), mkdirSync: () => {}, existsSync: (nome) => localStorage.getItem(nome) !== null };
