import { pairPhone, panelPhones } from '../painel/link.js';
import { appInstalled, linkCable, listDevices, openApp } from './adb.js';
import { updateVoiceConfig } from '../voice/config.js';

const DEFAULTS = { devices: listDevices, link: linkCable, hasApp: appInstalled, open: openApp, pair: pairPhone, phones: panelPhones, port: 4747, waitMs: 20000, useCable: () => updateVoiceConfig({ celularCabo: true }) };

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
  const pairing = await d.pair();
  if (!pairing) return { estado: 'painel' };
  if (ready.length !== 1 || !(await d.hasApp(ready[0].serial).catch(() => false))) return { estado: 'codigo', codigo: pairing.codigo };
  await d.link(d.port);
  d.useCable();
  await d.open(ready[0].serial, pairing.codigo);
  const limit = Date.now() + d.waitMs;
  while (Date.now() < limit) {
    if ((await d.phones()) > 0) return { estado: 'conectado' };
    await new Promise((r) => setTimeout(r, 500));
  }
  return { estado: 'codigo', codigo: pairing.codigo };
}
