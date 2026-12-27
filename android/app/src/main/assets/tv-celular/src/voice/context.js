// No aplicativo não há outro processo com quem dividir a conversa: basta lembrar daqui.
const memory = new Map();
export const put = (slot, value = {}, now = Date.now()) => { memory.set(slot, { ...value, at: now }); };
export const peek = (slot) => memory.get(slot) ?? { at: 0 };
export const drop = (...slots) => { for (const s of slots) memory.delete(s); };
