import { spawn } from 'node:child_process';

/** Acordado pela rede, o Windows volta a dormir em 2 minutos se ninguém mexer nele. */
const SCRIPT = "$k=Add-Type -PassThru -Name A -Namespace J -MemberDefinition '[DllImport(\"kernel32.dll\")] public static extern uint SetThreadExecutionState(uint f);'; while (Get-Process -Id $env:JARVIS_PAI -ErrorAction SilentlyContinue) { [void]$k::SetThreadExecutionState([uint32]2147483649); Start-Sleep 20 }";

/** Mantém o computador acordado só enquanto há um celular conectado. */
export function createKeepAwake({ run = spawn, windows = process.platform === 'win32' } = {}) {
  let child = null;
  const stop = () => { child?.kill(); child = null; };
  return {
    phones(count) {
      if (!count) return stop();
      if (child || !windows) return undefined;
      const mine = run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], { stdio: 'ignore', windowsHide: true, env: { ...process.env, JARVIS_PAI: String(process.pid) } });
      mine.once('error', () => { if (child === mine) child = null; });
      mine.once('exit', () => { if (child === mine) child = null; });
      child = mine;
      return undefined;
    },
    stop,
  };
}
