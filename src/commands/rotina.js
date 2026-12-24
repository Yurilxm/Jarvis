import { confirm } from '@inquirer/prompts';
import { cutSteps, findRoutine, listRoutines, routineRequest, runRoutineRequest } from '../voice/routines.js';
import { handleText } from '../voice/handlers.js';
import { isKnown } from '../voice/local.js';
import { printBanner, info, dim, blank } from '../ui.js';

/** jarvis rotina [listar | <nome> | criar <nome> "passo; passo" | apagar <nome>] */
export async function runRotina(args) {
  printBanner();
  const [action, name, ...rest] = args.filter((a) => !a.startsWith('--'));
  if (!action || action === 'listar') {
    for (const [nome, steps] of Object.entries(listRoutines())) { info(`modo ${nome}`); for (const s of steps) dim(`    ${s}`); }
  } else if (action === 'criar' || action === 'apagar') {
    if (!name || (action === 'criar' && !rest.length)) throw new Error('Use: jarvis rotina criar estudo "abre o Chrome; coloca o volume em 20" ou jarvis rotina apagar estudo');
    const r = action === 'criar' ? { acao: 'criar', nome: name.toLowerCase(), passos: cutSteps(rest.join(' ')) } : { acao: 'apagar', nome: findRoutine(name) ?? name };
    let done = runRoutineRequest(r, { known: isKnown });
    if (done.pergunta) done = await confirm({ message: done.pergunta, default: false }) ? runRoutineRequest(r, { confirmed: true, known: isKnown }) : { fala: 'Nada mudou.' };
    info(done.fala);
  } else {
    const said = `rotina ${[action, name, ...rest].filter(Boolean).join(' ')}`;
    if (!findRoutine(routineRequest(said)?.nome ?? '')) throw new Error(`Não tenho essa rotina. As que existem: ${Object.keys(listRoutines()).join(', ')}`);
    await handleText(said, { execute: true, speak: async (t) => info(t) });
  }
  blank();
}
