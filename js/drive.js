// Sincronización con Google Drive.
// Cada libreta, sección y página es un archivo JSON dentro de la carpeta "Notas y Apuntes" de tu Drive;
// los PDF e imágenes se suben como archivos normales. Gana la versión editada más recientemente.
import * as db from './db.js';
import { getClientId } from './settings.js';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDER_NAME = 'Notas y Apuntes';
const KINDS = [['nb', 'notebooks'], ['sec', 'sections'], ['pg', 'pages']];
const TOKEN_KEY = 'nya-gtoken';
const CONNECTED_KEY = 'nya-gconnected';

class AuthError extends Error {}

let token = null;
let tokenExp = 0;
let syncing = false;
let again = false;
let timer = null;
let beforeSync = async () => {};
const statusListeners = new Set();
const changeListeners = new Set();
export let status = 'idle';
export let lastInfo = '';

const ls = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* ignore */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};

try {
  const t = JSON.parse(ls.get(TOKEN_KEY) || 'null');
  if (t && t.exp > Date.now() + 60000) { token = t.token; tokenExp = t.exp; }
} catch { /* ignore */ }

function setStatus(s, info = '') {
  status = s;
  lastInfo = info;
  statusListeners.forEach((f) => f(s, info));
}
export const onStatus = (f) => { statusListeners.add(f); f(status, lastInfo); };
export const onRemoteChange = (f) => changeListeners.add(f);
export const setBeforeSync = (f) => { beforeSync = f; };
export const wasConnected = () => ls.get(CONNECTED_KEY) === '1';
export const hasToken = () => !!token && Date.now() < tokenExp - 60000;
export const lastSync = () => +(ls.get('nya-lastsync') || 0);

export function refreshStatus() {
  if (!getClientId()) setStatus('unconfigured');
  else if (!wasConnected()) setStatus('disconnected');
  else if (!navigator.onLine) setStatus('offline');
  else if (!hasToken()) setStatus('auth');
  else if (status !== 'syncing') setStatus(lastSync() ? 'ok' : 'idle', lastSync() ? String(lastSync()) : '');
}

let gisPromise;
export function loadGis() {
  if (window.google?.accounts?.oauth2) return Promise.resolve();
  if (!gisPromise) {
    gisPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.onload = () => resolve();
      s.onerror = () => { gisPromise = null; reject(new Error('No se pudo cargar el inicio de sesión de Google. ¿Hay conexión?')); };
      document.head.appendChild(s);
    });
  }
  return gisPromise;
}

// Debe llamarse desde un clic del usuario (abre la ventana de Google)
export async function connect() {
  const clientId = getClientId();
  if (!clientId) throw new Error('Falta el Client ID de Google. Pégalo en Ajustes.');
  await loadGis();
  await new Promise((resolve, reject) => {
    const tc = window.google.accounts.oauth2.initTokenClient({
      client_id: clientId,
      scope: SCOPE,
      callback: (r) => {
        if (r.error) { reject(new Error(r.error_description || r.error)); return; }
        token = r.access_token;
        tokenExp = Date.now() + (+r.expires_in || 3600) * 1000;
        ls.set(TOKEN_KEY, JSON.stringify({ token, exp: tokenExp }));
        ls.set(CONNECTED_KEY, '1');
        resolve();
      },
      error_callback: (e) => reject(new Error(e?.type === 'popup_closed' ? 'Se cerró la ventana de Google' : (e?.message || 'No se pudo iniciar sesión'))),
    });
    tc.requestAccessToken({ prompt: wasConnected() ? '' : 'consent' });
  });
  setStatus('idle');
  return syncNow();
}

export function disconnect() {
  try { if (token) window.google?.accounts?.oauth2?.revoke(token, () => {}); } catch { /* ignore */ }
  token = null;
  tokenExp = 0;
  ls.del(TOKEN_KEY);
  ls.del(CONNECTED_KEY);
  refreshStatus();
}

export function scheduleSync(delay = 3000) {
  clearTimeout(timer);
  if (!hasToken()) { refreshStatus(); return; }
  timer = setTimeout(() => syncNow(), delay);
}

async function api(url, opts = {}, retry = true) {
  const res = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: 'Bearer ' + token } });
  if (res.status === 401) {
    token = null;
    ls.del(TOKEN_KEY);
    throw new AuthError('Sesión de Google caducada');
  }
  if ((res.status === 429 || res.status >= 500) && retry) {
    await new Promise((r) => setTimeout(r, 1500));
    return api(url, opts, false);
  }
  if (!res.ok) throw new Error('Drive ' + res.status + ': ' + (await res.text()).slice(0, 200));
  return res;
}

async function ensureFolder() {
  const q = encodeURIComponent("appProperties has { key='nya' and value='root' } and mimeType='application/vnd.google-apps.folder' and trashed=false");
  const r = await (await api(`${API}/files?q=${q}&fields=files(id)&spaces=drive`)).json();
  if (r.files?.length) return r.files[0].id;
  const created = await (await api(`${API}/files?fields=id`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder', appProperties: { nya: 'root' } }),
  })).json();
  return created.id;
}

async function listAll(folderId) {
  const files = [];
  let pageToken = '';
  do {
    const q = encodeURIComponent(`'${folderId}' in parents and trashed=false`);
    const url = `${API}/files?q=${q}&pageSize=1000&fields=nextPageToken,files(id,name,appProperties)` + (pageToken ? `&pageToken=${pageToken}` : '');
    const r = await (await api(url)).json();
    files.push(...(r.files || []));
    pageToken = r.nextPageToken || '';
  } while (pageToken);
  return files;
}

async function upload({ fileId, name, folderId, blob, mimeType, appProperties }) {
  const metadata = fileId ? { appProperties } : { name, parents: [folderId], appProperties };
  if (blob.size > 4.5 * 1024 * 1024) {
    // Subida reanudable para archivos grandes (PDF pesados)
    const init = await api(`${UPLOAD}/files${fileId ? '/' + fileId : ''}?uploadType=resumable`, {
      method: fileId ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mimeType },
      body: JSON.stringify(metadata),
    });
    const loc = init.headers.get('Location');
    if (!loc) throw new Error('Drive no devolvió la URL de subida');
    await api(loc, { method: 'PUT', headers: { 'Content-Type': mimeType }, body: blob });
    return;
  }
  const boundary = 'nya' + Math.random().toString(36).slice(2);
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n`,
    `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
    blob,
    `\r\n--${boundary}--`,
  ]);
  const url = fileId ? `${UPLOAD}/files/${fileId}?uploadType=multipart&fields=id` : `${UPLOAD}/files?uploadType=multipart&fields=id`;
  await api(url, { method: fileId ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
}

const extFor = (type) => ({ 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' }[type] || '');
const safeName = (s) => (s || '').replace(/[^\p{L}\p{N} ._()-]/gu, '').slice(0, 40);

export async function syncNow() {
  if (!getClientId()) { setStatus('unconfigured'); return; }
  if (!hasToken()) { refreshStatus(); return; }
  if (!navigator.onLine) { setStatus('offline'); return; }
  if (syncing) { again = true; return; }
  syncing = true;
  setStatus('syncing');
  let changed = false;
  try {
    await beforeSync();
    const folderId = await ensureFolder();
    const files = await listAll(folderId);
    const remote = new Map();
    for (const f of files) {
      const ap = f.appProperties || {};
      if (ap.kind && ap.eid) remote.set(ap.kind + ':' + ap.eid, f);
    }

    for (const [kind, store] of KINDS) {
      const locals = new Map((await db.all(store)).map((x) => [x.id, x]));
      // Bajar lo que es más nuevo en Drive
      for (const [key, f] of remote) {
        if (!key.startsWith(kind + ':')) continue;
        const id = f.appProperties.eid;
        const l = locals.get(id);
        const ru = +f.appProperties.updatedAt || 0;
        if (!l || ru > (l.updatedAt || 0)) {
          const data = await (await api(`${API}/files/${f.id}?alt=media`)).json();
          if (data && data.id === id) {
            await db.put(store, data);
            locals.set(id, data);
            changed = true;
          }
        }
      }
      // Subir lo que es más nuevo aquí
      for (const l of locals.values()) {
        const f = remote.get(kind + ':' + l.id);
        const ru = +(f?.appProperties?.updatedAt) || 0;
        if (!f || (l.updatedAt || 0) > ru) {
          const label = safeName(l.title || l.name) || 'sin título';
          await upload({
            fileId: f?.id,
            name: `${kind === 'nb' ? 'libreta' : kind === 'sec' ? 'seccion' : 'pagina'} - ${label} (${l.id.slice(0, 8)}).json`,
            folderId,
            blob: new Blob([JSON.stringify(l)], { type: 'application/json' }),
            mimeType: 'application/json',
            appProperties: { kind, eid: l.id, updatedAt: String(l.updatedAt || 0) },
          });
        }
      }
    }

    // Archivos (PDF / imágenes): no cambian nunca, sólo se suben o bajan una vez
    const localBlobs = new Set(await db.keys('blobs'));
    for (const id of localBlobs) {
      if (remote.has('blob:' + id)) continue;
      const b = await db.get('blobs', id);
      if (!b?.data) continue;
      const type = b.type || b.data.type || 'application/octet-stream';
      await upload({
        name: `${safeName(b.name) || 'archivo'} (${id.slice(0, 8)})${extFor(type)}`,
        folderId,
        blob: b.data,
        mimeType: type,
        appProperties: { kind: 'blob', eid: id, type, fname: safeName(b.name) },
      });
    }
    for (const [key, f] of remote) {
      if (!key.startsWith('blob:')) continue;
      const id = f.appProperties.eid;
      if (localBlobs.has(id)) continue;
      const data = await (await api(`${API}/files/${f.id}?alt=media`)).blob();
      await db.put('blobs', { id, data, type: f.appProperties.type || data.type, name: f.appProperties.fname || '' });
      changed = true;
    }

    ls.set('nya-lastsync', String(Date.now()));
    setStatus('ok', String(Date.now()));
    if (changed) changeListeners.forEach((f) => f());
  } catch (err) {
    console.error(err);
    if (err instanceof AuthError) setStatus('auth');
    else if (!navigator.onLine) setStatus('offline');
    else setStatus('error', err.message);
  } finally {
    syncing = false;
    if (again) { again = false; scheduleSync(800); }
  }
}
