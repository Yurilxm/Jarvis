import { pairPhone, panelPhones } from '../painel/link.js';
import { listPhones } from '../painel/phones.js';
import { appInstalled, linkCable, listDevices, openApp, showApp } from './adb.js';
import { updateVoiceConfig } from '../voice/config.js';

const DEFAULTS = { devices: listDevices, link: linkCable, hasApp: appInstalled, open: openApp, show: showApp, known: () => listPhones().length > 0, againMs: 6000, pair: pairPhone, phones: panelPhones, port: 4747, waitMs: 20000, useCable: () => updateVoiceConfig({ celularCabo: true }) };

async function connected(d, waitMs) {
  const limit = Date.now() + waitMs;
  while (Date.now() < limit) {
    if ((await d.phones()) > 0) return true;
    await new Promise((r) => setTimeout(r, Math.min(500, waitMs)));
  }
  return false;
}

/**
 * Conecta o celular do jeito mais curto: com o cabo e o aplicativo instalado,
 * o código vai direto para ele, sem digitar. Só alcança um celular em que a
 * pessoa já tocou em "Permitir" para este computador.
 * @returns {Promise<{ estado: 'conectado'|'codigo'|'permitir'|'painel', codigo?: string }>}
 */
export async function connectPhone(deps = {}) {
  const d = { ...DEFAULTS, ...deps };
  const devices = await d.devices().catch(() => []);
  const ready = devices.filter((x) => x.estado === 'device');
  if (!ready.length && devices.some((x) => x.estado === 'unauthorized')) return { estado: 'permitir' };
  // Já pareado: basta reabrir. Um código novo criaria o aparelho de novo
  if (ready.length === 1 && d.known() && (await d.hasApp(ready[0].serial).catch(() => false))) {
    await d.link(d.port);
    d.useCable();
    await d.show(ready[0].serial).catch(() => {});
    if (await connected(d, d.againMs)) return { estado: 'conectado' };
  }
  const pairing = await d.pair();
  if (!pairing) return { estado: 'painel' };
  if (ready.length !== 1 || !(await d.hasApp(ready[0].serial).catch(() => false))) return { estado: 'codigo', codigo: pairing.codigo };
  await d.link(d.port);
  d.useCable();
  await d.open(ready[0].serial, pairing.codigo);
  if (await connected(d, d.waitMs)) return { estado: 'conectado' };
  return { estado: 'codigo', codigo: pairing.codigo };
}
