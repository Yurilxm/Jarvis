import { spawn } from 'node:child_process';

/**
 * Notificação do sistema. O texto vai por variável de ambiente, nunca dentro
 * do script: assunto de e-mail é escrito por terceiros.
 */
const SCRIPT = `
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
$xml = [Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$text = $xml.GetElementsByTagName('text')
$text.Item(0).AppendChild($xml.CreateTextNode($env:JARVIS_AVISO_TITULO)) | Out-Null
$text.Item(1).AppendChild($xml.CreateTextNode($env:JARVIS_AVISO_TEXTO)) | Out-Null
$app = '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe'
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($app).Show([Windows.UI.Notifications.ToastNotification]::new($xml))
`;

// eslint-disable-next-line no-control-regex
const clean = (s, max) => String(s ?? '').replace(/[\x00-\x1f\x7f]+/g, ' ').slice(0, max);

/**
 * @param {string} title
 * @param {string} text
 * @param {{ platform?: string, run?: typeof spawn }} [deps]
 * @returns {Promise<boolean>} false se o sistema não mostrou
 */
export function notify(title, text, { platform = process.platform, run = spawn } = {}) {
  const [cmd, args] = platform === 'win32'
    ? ['powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(SCRIPT, 'utf16le').toString('base64')]]
    : platform === 'linux' ? ['notify-send', ['--', clean(title, 100), clean(text, 300)]] : [null];
  if (!cmd) return Promise.resolve(false);
  return new Promise((resolve) => {
    const child = run(cmd, args, {
      stdio: 'ignore', windowsHide: true, timeout: 15000,
      env: { ...process.env, JARVIS_AVISO_TITULO: clean(title, 100), JARVIS_AVISO_TEXTO: clean(text, 300) },
    });
    child.once('error', () => resolve(false));
    child.once('exit', (code) => resolve(code === 0));
  });
}
