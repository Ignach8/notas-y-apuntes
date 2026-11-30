import { CONFIG } from '../config.js';

const KEY = 'nya-settings';

function read() {
  try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; }
}

// penOnly: 'auto' = en cuanto se detecta un lápiz, el dedo sólo desplaza la página
export const settings = Object.assign(
  { clientId: '', hwLang: CONFIG.HANDWRITING_LANG || 'es', penOnly: 'auto', autoInsert: true },
  read()
);

export function saveSettings() {
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* modo privado */ }
}

export const getClientId = () => (settings.clientId || CONFIG.GOOGLE_CLIENT_ID || '').trim();
