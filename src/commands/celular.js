import { isPhoneboxEnabled, PHONEBOX_URL, pushTest } from '../phonebox.js';
import { updateVoiceConfig } from '../voice/config.js';
import { printBanner, printBox, info, success, dim, blank, chalk } from '../ui.js';

/** jarvis celular [ligar|desligar|testar] */
export async function runCelular(argv) {
  printBanner();
  const [action] = argv.filter((a) => !a.startsWith('-'));
  if (action === 'ligar' || action === 'desligar') {
    updateVoiceConfig({ phonebox: action === 'ligar' });
    success(action === 'ligar' ? 'Envio ao celular ligado. Vale para o painel aberto a partir de agora.' : 'Envio ao celular desligado.');
  } else if (action === 'testar') {
    try {
      await pushTest();
    } catch {
      throw new Error(`O PhoneBox não respondeu em ${PHONEBOX_URL}. Confira se o agente dele está aberto neste computador.`);
    }
    success('Aviso de teste entregue ao PhoneBox. Ele aparece no celular pareado.');
    return;
  } else if (action) throw new Error('Use: jarvis celular [ligar|desligar|testar]');

  const online = await fetch(PHONEBOX_URL, { signal: AbortSignal.timeout(2000) }).then(() => true, () => false);
  printBox([
    `${chalk.bold('Envio do Jarvis')}       ${isPhoneboxEnabled() ? chalk.green('ligado') : 'desligado'}`,
    `${chalk.bold('PhoneBox no computador')} ${online ? chalk.green('no ar') : 'não encontrado'}`,
    `${chalk.bold('O que é enviado')}       só contagens e "chegou e-mail importante"`,
    `${chalk.bold('O que é recebido')}      nada: o celular não manda comandos ao Jarvis`,
  ].join('\n'), { title: 'celular' });
  info('Passo a passo, sem cabo USB: docs/celular.md');
  dim('  jarvis celular ligar | desligar | testar');
  blank();
}
