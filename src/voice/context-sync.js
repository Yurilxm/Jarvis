import { exchangeContext } from '../painel/link.js';
import { adopt, snapshot } from './context.js';

/** Manda o contexto daqui ao painel e recebe o de lá. Sem painel, ou se ele demorar, segue só com o daqui. */
export async function syncContext({ exchange = exchangeContext } = {}) {
  const reply = await exchange(snapshot()).catch(() => null);
  return reply ? adopt(reply.contexto) : 0;
}

/** Um pedido da escuta: antes, sabe o que se falou no painel e no celular; depois, conta o que mudou. */
export async function withSharedContext(run, deps) {
  await syncContext(deps);
  try {
    return await run();
  } finally {
    await syncContext(deps);
  }
}
