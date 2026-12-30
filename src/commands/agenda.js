import { calendarRequest, runCalendar } from '../pc/calendar.js';
import { calendarLinks, connectCalendar, disconnectCalendar, hasCalendar, HOW_TO } from '../pc/calendar-read.js';
import { printBanner, info, success, dim, blank } from '../ui.js';

/** jarvis agenda [hoje|amanha|semana|"sexta"] | conectar | desconectar */
export async function runAgenda(args) {
  printBanner();
  const when = args.filter((a) => !a.startsWith('--')).join(' ') || 'hoje';
  if (when === 'conectar') {
    // O endereço vem da área de transferência: digitado no comando, ficaria no histórico
    if (await connectCalendar()) success(`Agenda ligada (${calendarLinks().length === 1 ? 'uma conta' : `${calendarLinks().length} contas`}). Pergunte: o que eu tenho amanhã?`);
    else throw new Error(`O texto copiado não é o endereço secreto da agenda. ${HOW_TO}`);
  } else if (when === 'desconectar') success(disconnectCalendar() ? 'Agenda desligada e endereço apagado deste computador.' : 'A agenda já não estava ligada.');
  else if (!hasCalendar()) { info(HOW_TO); dim('  No terminal, depois de copiar: jarvis agenda conectar'); } else {
    const asked = calendarRequest(`o que eu tenho na agenda ${when === 'semana' ? 'essa semana' : when}`);
    if (asked?.acao !== 'ler') throw new Error('Não entendi o dia. Exemplos: jarvis agenda amanha, jarvis agenda semana, jarvis agenda sexta');
    info(await runCalendar(asked));
  }
  blank();
}
