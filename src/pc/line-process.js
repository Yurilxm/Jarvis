/**
 * Um processo que fica esperando pedidos, uma linha por vez, e responde outra.
 * Abrir um PowerShell por pedido custaria de 0,3 a 1 segundo. Fecha sozinho
 * quando ninguém usa; se cair, o pedido seguinte abre outro.
 * @returns {{ (line: string): Promise<string|null>, stop: () => void }} null se ele caiu ou demorou
 */
export function createLineProcess({ start, idleMs = 20000, answerMs = 8000 }) {
  let child = null;
  let waiting = [];
  let text = '';
  let idle = null;
  const stop = () => {
    clearTimeout(idle);
    const old = child;
    child = null;
    text = '';
    const lost = waiting;
    waiting = [];
    lost.forEach((w) => w(null));
    old?.kill();
  };
  const ask = (line) => new Promise((resolve) => {
    if (!child) {
      const mine = start();
      child = mine;
      mine.stdout.setEncoding('latin1');
      mine.stdout.on('data', (d) => {
        if (child !== mine) return;
        text += d;
        for (let n; (n = text.indexOf('\n')) >= 0;) { const answer = text.slice(0, n).trim(); text = text.slice(n + 1); waiting.shift()?.(answer); }
      });
      const gone = () => { if (child === mine) stop(); };
      mine.once('error', gone);
      mine.once('exit', gone);
      mine.stdin.on('error', gone);
    }
    clearTimeout(idle);
    idle = setTimeout(stop, idleMs);
    idle.unref?.();
    const timer = setTimeout(stop, answerMs);
    waiting.push((answer) => { clearTimeout(timer); resolve(answer); });
    child.stdin.write(`${line}\n`);
  });
  return Object.assign(ask, { stop });
}
