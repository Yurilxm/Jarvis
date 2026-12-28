import { spawn } from 'node:child_process';
import { handsOff } from '../utils/hands-off.js';
import { OFF } from './monitor.js';

/**
 * Processo do vigia do monitor. Solto do Jarvis, o PowerShell sai sem rodar nada;
 * preso a ele, morre junto. Este Node fica solto e segura o PowerShell.
 */
if (!handsOff()) {
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', OFF], { windowsHide: true, stdio: ['ignore', 'inherit', 'ignore'] });
  child.once('error', () => { process.exitCode = 1; });
}
