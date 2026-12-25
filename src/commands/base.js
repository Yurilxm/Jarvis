import { spawn } from 'node:child_process';
import { parseArgs } from 'node:util';
import { addContext, addNote, addText, contextDir, ensureContextDir, listContext } from '../workspace/personal-context.js';
import { readClipboard } from '../transcribe/clipboard.js';
import { printBanner, info, success, dim, blank } from '../ui.js';

const OPENER = { win32: 'explorer.exe', darwin: 'open' };

/** O que veio por "arquivo | jarvis base colar" ou, sem isso, o texto copiado. */
async function pasted() {
  if (process.stdin.isTTY) return readClipboard();
  let text = '';
  for await (const chunk of process.stdin.setEncoding('utf8')) text += chunk;
  return text.trim() ? text : readClipboard();
}

/** jarvis base [adicionar <arquivos> | colar [nome] | anotar "texto" | abrir] */
export async function runBase(args) {
  printBanner();
  const { positionals: [action, ...rest] } = parseArgs({ args, allowPositionals: true, options: { 'no-sync': { type: 'boolean' } } });
  if (action === 'adicionar') {
    if (!rest.length) throw new Error('Diga o arquivo: jarvis base adicionar <arquivo.md>');
    for (const file of rest) { const { nome, trocado } = addContext(file); success(`${trocado ? 'Atualizado' : 'Adicionado'}: ${nome}`); }
  } else if (action === 'colar') {
    const text = await pasted();
    if (/^\s*(jarvis|npm|node|npx)\s[^\n]*$/i.test(text)) throw new Error('O que está copiado é um comando, não o texto. Copie o texto com Control C e rode de novo.');
    const { nome, trocado } = addText(text, rest.join(' ') || undefined);
    success(`${trocado ? 'Atualizado' : 'Guardado'}: ${nome}`);
    if (trocado) dim(`  O anterior ficou em ${nome}.anterior`);
  } else if (action === 'anotar') {
    addNote(rest.join(' '));
    success('Anotado na sua base.');
  } else if (action === 'abrir') {
    spawn(OPENER[process.platform] ?? 'xdg-open', [ensureContextDir()], { detached: true, stdio: 'ignore' }).on('error', () => {}).unref();
    info(`Pasta: ${contextDir()}`);
  } else if (action) throw new Error('Use: jarvis base, jarvis base adicionar <arquivo>, jarvis base colar [nome], jarvis base anotar "texto" ou jarvis base abrir');
  else {
    const list = listContext();
    if (!list.length) info('Sua base de contexto está vazia. Copie um texto e rode: jarvis base colar. Ou adicione um arquivo: jarvis base adicionar <arquivo.md>');
    for (const f of list) info(`${f.nome} (${Math.max(1, Math.round(f.tamanho / 1024))} KB)`);
    dim(`  Pasta: ${contextDir()}`);
    dim('  Vai junto em toda tarefa do agente de código, para a IA do seu proxy. Segredos são removidos antes.');
  }
  blank();
}
