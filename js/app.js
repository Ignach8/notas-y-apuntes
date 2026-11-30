import * as db from './db.js';
import * as drive from './drive.js';
import { InkLayer, PAGE_W, uid } from './ink.js';
import { recognizeStrokes } from './handwriting.js';
import { HandwritingPad } from './hwpad.js';
import { pdfToBlocks, PdfRenderer } from './pdf.js';
import { settings, saveSettings, getClientId } from './settings.js';
import { icon, applyIcons } from './icons.js';

const $ = (s) => document.querySelector(s);
const now = () => Date.now();
const SECTION_COLORS = ['#7c5cff', '#e0548b', '#f59e0b', '#10b981', '#3b82f6', '#ef4444', '#14b8a6', '#a855f7', '#84cc16'];
const PEN_COLORS = ['#1d1b26', '#2563eb', '#dc2626', '#059669', '#7c3aed', '#ea580c'];
const HL_COLORS = ['#fde047', '#86efac', '#f9a8d4', '#93c5fd', '#fdba74'];
const BGS = ['none', 'lines', 'grid'];

const el = {
  sidebar: $('#sidebar'), scrim: $('#scrim'), nbList: $('#notebookList'), secList: $('#sectionList'), pgList: $('#pageList'),
  pagesTitle: $('#pagesTitle'), search: $('#search'), scroller: $('#scroller'), sizer: $('#sizer'), page: $('#page'),
  title: $('#pageTitle'), date: $('#pageDate'), editor: $('#editor'), crumb: $('#crumb'), sync: $('#syncBtn'),
  toolbar: $('#toolbar'), textbar: $('#textbar'), penOptions: $('#penOptions'), swatches: $('#swatches'), width: $('#widthRange'),
  hwPad: $('#hwPad'), lassoBar: $('#lassoBar'), selBox: $('#selBox'), toast: $('#toast'), menu: $('#ctxMenu'), dlg: $('#settingsDlg'),
};

// ---------------- Estado ----------------
const prefs = loadJSON('nya-prefs', { penColor: PEN_COLORS[0], hlColor: HL_COLORS[0], penW: 2.5, hlW: 18, eraserW: 18, zoom: 1, tool: 'text' });
const S = { notebooks: [], sections: [], pages: [], nbId: null, secId: null, pageId: null, tool: 'text', query: '', scale: 1 };
const sel = loadJSON('nya-sel', {});
let cur = null;
let dirty = false;
let saveTimer = null;
let savedRange = null;
const blobUrls = new Map();

function loadJSON(k, d) { try { return Object.assign(d, JSON.parse(localStorage.getItem(k) || '{}')); } catch { return d; } }
function saveJSON(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } }
const live = (arr) => arr.filter((x) => !x.deleted).sort((a, b) => (a.order - b.order) || (a.createdAt - b.createdAt));
const notebookSections = (nbId) => live(S.sections.filter((s) => s.notebookId === nbId));
const sectionPages = (secId) => live(S.pages.filter((p) => p.sectionId === secId));
const escapeHTML = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const stripHTML = (h) => (h || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const fmtDate = (t) => new Date(t).toLocaleString('es', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const fmtShort = (t) => new Date(t).toLocaleDateString('es', { day: 'numeric', month: 'short', year: 'numeric' });

let toastTimer;
function toast(msg, ms = 2600) {
  el.toast.textContent = msg;
  el.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.remove('show'), ms);
}

// ---------------- Datos ----------------
async function loadAll() {
  [S.notebooks, S.sections, S.pages] = await Promise.all([db.all('notebooks'), db.all('sections'), db.all('pages')]);
}

async function put(store, obj, bump = true) {
  if (bump) obj.updatedAt = now();
  await db.put(store, obj);
  drive.scheduleSync();
}

async function createNotebook(name) {
  const nb = { id: uid(), name, color: SECTION_COLORS[S.notebooks.length % SECTION_COLORS.length], order: now(), createdAt: now(), updatedAt: now() };
  S.notebooks.push(nb);
  await put('notebooks', nb, false);
  await createSection(nb.id, 'General');
  return nb;
}
async function createSection(nbId, name) {
  const n = S.sections.filter((s) => s.notebookId === nbId).length;
  const sec = { id: uid(), notebookId: nbId, name, color: SECTION_COLORS[(n + 1) % SECTION_COLORS.length], order: now(), createdAt: now(), updatedAt: now() };
  S.sections.push(sec);
  await put('sections', sec, false);
  return sec;
}
async function createPage(secId, title = '', extra = {}) {
  const p = { id: uid(), sectionId: secId, title, html: '', strokes: [], bg: 'none', order: now(), createdAt: now(), updatedAt: now(), ...extra };
  S.pages.push(p);
  await put('pages', p, false);
  return p;
}

async function seed() {
  const nb = await createNotebook('Mi libreta');
  const sec = S.sections.find((s) => s.notebookId === nb.id);
  await createPage(sec.id, 'Bienvenida', {
    html: `<h2>¡Hola! Así se usa tu cuaderno</h2>
<p><b>Organiza</b> en Libretas → Secciones → Páginas (panel izquierdo; en el móvil, botón ☰).</p>
<ul><li><b>Texto</b>: escribe con el teclado y da formato con la barra de abajo.</li>
<li><b>Lápiz y resaltador</b>: escribe o dibuja a mano. Con un lápiz (M-Pencil, S Pen…), el dedo sólo desplaza la página.</li>
<li><b>Escribir→Texto</b>: abre un panel para escribir a mano y convertirlo en texto, como en Nebo.</li>
<li><b>Lazo</b>: rodea lo que escribiste a mano para moverlo, cambiarle el color o <b>convertirlo a texto</b>.</li>
<li><b>PDF</b>: importa un PDF y escribe encima de sus páginas.</li></ul>
<p>Todo se guarda solo en el dispositivo. Pulsa <b>Conectar Drive</b> arriba a la derecha para tenerlo también en el PC, el móvil y la tablet.</p>`,
  });
}

// ---------------- Selección ----------------
function rememberSel() {
  sel.nbId = S.nbId; sel.secId = S.secId; sel.pageId = S.pageId;
  sel.lastPage = sel.lastPage || {};
  if (S.secId && S.pageId) sel.lastPage[S.secId] = S.pageId;
  sel.lastSec = sel.lastSec || {};
  if (S.nbId && S.secId) sel.lastSec[S.nbId] = S.secId;
  saveJSON('nya-sel', sel);
}

async function ensureSelection() {
  let nbs = live(S.notebooks);
  if (!nbs.length) { await seed(); nbs = live(S.notebooks); }
  if (!nbs.find((n) => n.id === S.nbId)) S.nbId = (nbs.find((n) => n.id === sel.nbId) || nbs[0]).id;
  let secs = notebookSections(S.nbId);
  if (!secs.length) { await createSection(S.nbId, 'General'); secs = notebookSections(S.nbId); }
  if (!secs.find((s) => s.id === S.secId)) {
    const remembered = sel.lastSec?.[S.nbId];
    S.secId = (secs.find((s) => s.id === remembered) || secs[0]).id;
  }
  let pages = sectionPages(S.secId);
  if (!pages.length) { await createPage(S.secId, ''); pages = sectionPages(S.secId); }
  if (!pages.find((p) => p.id === S.pageId)) {
    const remembered = sel.lastPage?.[S.secId];
    S.pageId = (pages.find((p) => p.id === remembered) || pages[0]).id;
  }
}

async function selectNotebook(id) {
  await flushSave();
  S.nbId = id; S.secId = null; S.pageId = null;
  await ensureSelection();
  renderSidebar();
  openPage(S.pageId);
}
async function selectSection(id) {
  await flushSave();
  S.secId = id; S.pageId = null;
  await ensureSelection();
  renderSidebar();
  openPage(S.pageId);
}

// ---------------- Barra lateral ----------------
function row({ label, color, active, sub, snippet, onClick, onMore }) {
  const d = document.createElement('div');
  d.className = 'row' + (active ? ' active' : '');
  d.tabIndex = 0;
  d.innerHTML = `${color ? `<span class="dot" style="background:${color}"></span>` : ''}<div class="txt"><span class="lbl"></span>${sub ? '<span class="sub"></span>' : ''}${snippet ? '<span class="snip"></span>' : ''}</div>${onMore ? `<button class="more" aria-label="Más opciones">${icon('more', 18)}</button>` : ''}`;
  d.querySelector('.lbl').textContent = label;
  if (sub) d.querySelector('.sub').textContent = sub;
  if (snippet) d.querySelector('.snip').textContent = snippet;
  d.addEventListener('click', (e) => { if (!e.target.closest('.more')) onClick(); });
  d.addEventListener('keydown', (e) => { if (e.key === 'Enter') onClick(); });
  if (onMore) {
    d.querySelector('.more').addEventListener('click', (e) => { e.stopPropagation(); onMore(e.currentTarget); });
    d.addEventListener('contextmenu', (e) => { e.preventDefault(); onMore(d); });
  }
  return d;
}
function emptyRow(text) {
  const d = document.createElement('div');
  d.className = 'empty';
  d.textContent = text;
  return d;
}

function renderSidebar() {
  renderNotebooks();
  renderSections();
  renderPages();
  renderCrumb();
}

function renderNotebooks() {
  el.nbList.replaceChildren(...live(S.notebooks).map((nb) => row({
    label: nb.name, color: nb.color, active: nb.id === S.nbId,
    onClick: () => selectNotebook(nb.id),
    onMore: (a) => showMenu(a, [
      { label: 'Cambiar nombre', action: () => rename('notebooks', nb, 'name') },
      { label: 'Cambiar color', action: () => recolor('notebooks', nb) },
      { label: 'Eliminar libreta', danger: true, action: () => removeNotebook(nb) },
    ]),
  })));
}

function renderSections() {
  const secs = notebookSections(S.nbId);
  el.secList.replaceChildren(...secs.map((s) => row({
    label: s.name, color: s.color, active: s.id === S.secId,
    onClick: () => { selectSection(s.id); },
    onMore: (a) => showMenu(a, [
      { label: 'Cambiar nombre', action: () => rename('sections', s, 'name') },
      { label: 'Cambiar color', action: () => recolor('sections', s) },
      { label: 'Mover a otra libreta…', action: () => moveSection(s, a) },
      { label: 'Eliminar sección', danger: true, action: () => removeSection(s) },
    ]),
  })));
  if (!secs.length) el.secList.append(emptyRow('Sin secciones'));
}

function renderPages() {
  const q = S.query.trim().toLowerCase();
  if (q) {
    el.pagesTitle.textContent = 'Resultados';
    const results = [];
    for (const p of live(S.pages)) {
      const sec = S.sections.find((s) => s.id === p.sectionId);
      const nb = sec && S.notebooks.find((n) => n.id === sec.notebookId);
      if (!sec || sec.deleted || !nb || nb.deleted) continue;
      const text = stripHTML(p.html);
      const inTitle = (p.title || '').toLowerCase().includes(q);
      const idx = text.toLowerCase().indexOf(q);
      if (!inTitle && idx < 0) continue;
      const snippet = idx >= 0 ? (idx > 30 ? '…' : '') + text.slice(Math.max(0, idx - 30), idx + 90) : text.slice(0, 100);
      results.push({ p, sec, nb, snippet, score: inTitle ? 0 : 1 });
    }
    results.sort((a, b) => a.score - b.score || b.p.updatedAt - a.p.updatedAt);
    el.pgList.replaceChildren(...results.slice(0, 100).map(({ p, sec, nb, snippet }) => row({
      label: p.title || 'Sin título', sub: `${nb.name} › ${sec.name}`, snippet, active: p.id === S.pageId,
      onClick: async () => {
        await flushSave();
        S.nbId = nb.id; S.secId = sec.id; S.pageId = p.id;
        renderNotebooks(); renderSections();
        openPage(p.id);
      },
    })));
    if (!results.length) el.pgList.append(emptyRow('No se encontró nada'));
    return;
  }
  el.pagesTitle.textContent = 'Páginas';
  const pages = sectionPages(S.secId);
  el.pgList.replaceChildren(...pages.map((p) => row({
    label: p.title || 'Sin título', sub: fmtShort(p.updatedAt), active: p.id === S.pageId,
    onClick: () => openPage(p.id),
    onMore: (a) => showMenu(a, [
      { label: 'Cambiar nombre', action: () => rename('pages', p, 'title') },
      { label: 'Duplicar', action: () => duplicatePage(p) },
      { label: 'Mover a otra sección…', action: () => movePage(p, a) },
      { label: 'Eliminar página', danger: true, action: () => removePage(p) },
    ]),
  })));
}

function renderCrumb() {
  const nb = S.notebooks.find((n) => n.id === S.nbId);
  const sec = S.sections.find((s) => s.id === S.secId);
  el.crumb.innerHTML = nb && sec ? `${escapeHTML(nb.name)} › <b>${escapeHTML(sec.name)}</b>` : '';
}

// ---------- Menú contextual ----------
function showMenu(anchor, items) {
  const m = el.menu;
  m.replaceChildren(...items.map((it) => {
    if (it.header) { const h = document.createElement('div'); h.className = 'menu-label'; h.textContent = it.header; return h; }
    const b = document.createElement('button');
    b.textContent = it.label;
    if (it.danger) b.className = 'danger';
    b.addEventListener('click', () => { hideMenu(); it.action(); });
    return b;
  }));
  m.hidden = false;
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth, mh = m.offsetHeight;
  let x = Math.min(r.left, innerWidth - mw - 8);
  let y = r.bottom + 4;
  if (y + mh > innerHeight - 8) y = Math.max(8, r.top - mh - 4);
  m.style.left = Math.max(8, x) + 'px';
  m.style.top = y + 'px';
}
function hideMenu() { el.menu.hidden = true; }
document.addEventListener('pointerdown', (e) => { if (!el.menu.hidden && !el.menu.contains(e.target)) hideMenu(); }, true);

async function rename(store, obj, field) {
  const label = store === 'pages' ? 'Nombre de la página' : store === 'sections' ? 'Nombre de la sección' : 'Nombre de la libreta';
  const v = prompt(label, obj[field] || '');
  if (v == null) return;
  obj[field] = v.trim() || obj[field];
  if (store === 'pages' && cur && cur.id === obj.id) el.title.value = obj.title;
  await put(store, obj);
  renderSidebar();
}
async function recolor(store, obj) {
  const i = SECTION_COLORS.indexOf(obj.color);
  obj.color = SECTION_COLORS[(i + 1) % SECTION_COLORS.length];
  await put(store, obj);
  renderSidebar();
}
async function removeNotebook(nb) {
  if (live(S.notebooks).length <= 1) { toast('Debe quedar al menos una libreta'); return; }
  if (!confirm(`¿Eliminar la libreta "${nb.name}" con todas sus secciones y páginas?`)) return;
  nb.deleted = true;
  await put('notebooks', nb);
  for (const s of S.sections.filter((s) => s.notebookId === nb.id && !s.deleted)) await deleteSectionDeep(s);
  if (S.nbId === nb.id) { S.nbId = null; S.secId = null; S.pageId = null; }
  await ensureSelection();
  renderSidebar();
  openPage(S.pageId);
}
async function deleteSectionDeep(s) {
  s.deleted = true;
  await put('sections', s);
  for (const p of S.pages.filter((p) => p.sectionId === s.id && !p.deleted)) { p.deleted = true; await put('pages', p); }
}
async function removeSection(s) {
  if (!confirm(`¿Eliminar la sección "${s.name}" y sus páginas?`)) return;
  await deleteSectionDeep(s);
  if (S.secId === s.id) { S.secId = null; S.pageId = null; }
  await ensureSelection();
  renderSidebar();
  openPage(S.pageId);
}
async function removePage(p) {
  if (!confirm(`¿Eliminar la página "${p.title || 'Sin título'}"?`)) return;
  if (cur?.id === p.id) { await flushSave(); }
  p.deleted = true;
  await put('pages', p);
  if (S.pageId === p.id) S.pageId = null;
  await ensureSelection();
  renderSidebar();
  openPage(S.pageId);
}
async function duplicatePage(p) {
  if (cur?.id === p.id) await flushSave();
  const copy = await createPage(p.sectionId, (p.title || 'Sin título') + ' (copia)', {
    html: p.html, bg: p.bg, strokes: JSON.parse(JSON.stringify(p.strokes || [])).map((s) => ({ ...s, id: uid() })), order: p.order + 1,
  });
  renderPages();
  openPage(copy.id);
}
function movePage(p, anchor) {
  const items = [];
  for (const nb of live(S.notebooks)) {
    items.push({ header: nb.name });
    for (const s of notebookSections(nb.id)) {
      if (s.id === p.sectionId) continue;
      items.push({ label: s.name, action: async () => {
        if (cur?.id === p.id) await flushSave();
        p.sectionId = s.id; p.order = now();
        await put('pages', p);
        S.nbId = nb.id; S.secId = s.id; S.pageId = p.id;
        renderSidebar();
        openPage(p.id);
        toast(`Página movida a ${nb.name} › ${s.name}`);
      } });
    }
  }
  showMenu(anchor, items);
}
function moveSection(s, anchor) {
  const items = live(S.notebooks).filter((nb) => nb.id !== s.notebookId).map((nb) => ({
    label: nb.name, action: async () => {
      s.notebookId = nb.id; s.order = now();
      await put('sections', s);
      S.nbId = nb.id; S.secId = s.id;
      await ensureSelection();
      renderSidebar();
      toast(`Sección movida a ${nb.name}`);
    },
  }));
  if (!items.length) { toast('No hay otra libreta. Crea una primero.'); return; }
  showMenu(anchor, items);
}

// ---------------- Página ----------------
let ink;
let pdfRenderer;

function serializeEditor() {
  const c = el.editor.cloneNode(true);
  c.querySelectorAll('img[data-blob]').forEach((i) => i.removeAttribute('src'));
  c.querySelectorAll('.pdf-page').forEach((d) => { d.innerHTML = ''; });
  c.querySelectorAll('input[type=checkbox]').forEach((cb) => (cb.checked ? cb.setAttribute('checked', '') : cb.removeAttribute('checked')));
  return c.innerHTML;
}

async function blobUrl(id) {
  if (blobUrls.has(id)) return blobUrls.get(id);
  const rec = await db.get('blobs', id);
  if (!rec?.data) return null;
  const url = URL.createObjectURL(rec.data);
  blobUrls.set(id, url);
  return url;
}

function hydrateEditor() {
  el.editor.querySelectorAll('img[data-blob]').forEach(async (img) => {
    const url = await blobUrl(img.dataset.blob);
    if (url) img.src = url;
    else img.alt = 'Imagen pendiente de descargar desde Drive…';
  });
  pdfRenderer.observe(el.editor);
}

function openPage(id) {
  const p = S.pages.find((x) => x.id === id);
  if (!p) return;
  if (cur && cur.id !== id && dirty) flushSave();
  cur = p;
  S.pageId = id;
  rememberSel();
  el.title.value = p.title || '';
  el.date.textContent = fmtDate(p.createdAt);
  el.editor.innerHTML = p.html || '';
  hydrateEditor();
  ink.setStrokes(p.strokes || (p.strokes = []));
  applyBg();
  layout();
  el.scroller.scrollTop = 0;
  renderPages();
  renderCrumb();
  closeDrawer();
  updateUndo();
}

function applyBg() {
  el.page.classList.remove('bg-lines', 'bg-grid');
  if (cur?.bg && cur.bg !== 'none') el.page.classList.add('bg-' + cur.bg);
}

function markDirty() {
  if (!cur) return;
  dirty = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flushSave, 700);
}

async function flushSave() {
  clearTimeout(saveTimer);
  if (!dirty || !cur) return;
  dirty = false;
  const titleChanged = cur.title !== el.title.value;
  cur.html = serializeEditor();
  cur.title = el.title.value;
  cur.strokes = ink.strokes;
  cur.updatedAt = now();
  await db.put('pages', cur);
  drive.scheduleSync();
  if (titleChanged || !S.query) renderPages();
}

// ---------------- Zoom / tamaño ----------------
function layout() {
  const avail = el.scroller.clientWidth - 16;
  const fit = Math.min(1, avail / PAGE_W);
  const s = Math.max(0.3, fit * (prefs.zoom || 1));
  const prev = S.scale;
  S.scale = s;
  const minH = Math.max(1123, Math.ceil(ink.maxY() + 400));
  if (el.page.style.minHeight !== minH + 'px') el.page.style.minHeight = minH + 'px';
  el.page.style.transform = `scale(${s})`;
  el.sizer.style.width = PAGE_W * s + 'px';
  el.sizer.style.height = el.page.offsetHeight * s + 'px';
  ink.setScale(s);
  ink.refresh();
  if (prev && Math.abs(prev - s) > 0.15) pdfRenderer.rerenderVisible(el.editor);
  if (ink.selection) positionSelBox(ink.selection);
}
function setZoom(z) {
  prefs.zoom = Math.min(3, Math.max(0.5, Math.round(z * 100) / 100));
  saveJSON('nya-prefs', prefs);
  layout();
  toast(`Zoom ${Math.round(prefs.zoom * 100)} %`, 1000);
}

// ---------------- Herramientas ----------------
function setTool(t) {
  S.tool = t;
  if (t !== 'hw') { prefs.tool = t; saveJSON('nya-prefs', prefs); }
  el.toolbar.querySelectorAll('[data-tool]').forEach((b) => b.classList.toggle('active', b.dataset.tool === t));
  ink.setMode(t);
  el.textbar.classList.toggle('hidden', t !== 'text');
  el.penOptions.classList.toggle('hidden', !['pen', 'hl', 'eraser'].includes(t));
  renderSwatches();
  updateUndo();
}

function renderSwatches() {
  const t = S.tool;
  el.swatches.replaceChildren();
  if (t === 'pen' || t === 'hl') {
    const colors = t === 'pen' ? PEN_COLORS : HL_COLORS;
    const active = t === 'pen' ? prefs.penColor : prefs.hlColor;
    for (const c of colors) {
      const b = document.createElement('button');
      b.className = 'swatch' + (c === active ? ' active' : '');
      b.style.background = c;
      b.title = 'Color';
      b.addEventListener('click', () => {
        if (t === 'pen') prefs.penColor = c; else prefs.hlColor = c;
        saveJSON('nya-prefs', prefs);
        renderSwatches();
      });
      el.swatches.append(b);
    }
  }
  const w = t === 'pen' ? prefs.penW : t === 'hl' ? prefs.hlW : prefs.eraserW;
  el.width.min = t === 'pen' ? 1 : 6;
  el.width.max = t === 'pen' ? 12 : 48;
  el.width.step = t === 'pen' ? 0.5 : 1;
  el.width.value = w;
  $('#lassoColorDot').style.background = prefs.penColor;
}

el.width.addEventListener('input', () => {
  const v = +el.width.value;
  if (S.tool === 'pen') prefs.penW = v; else if (S.tool === 'hl') prefs.hlW = v; else prefs.eraserW = v;
  saveJSON('nya-prefs', prefs);
});

function getStyle(mode) {
  if (mode === 'hl') return { color: prefs.hlColor, w: prefs.hlW };
  if (mode === 'eraser') return { color: '#000', w: prefs.eraserW };
  return { color: prefs.penColor, w: prefs.penW };
}

function updateUndo() {
  const inkMode = ['pen', 'hl', 'eraser', 'lasso'].includes(S.tool);
  $('#btnUndo').disabled = inkMode && !ink.undoStack.length;
  $('#btnRedo').disabled = inkMode && !ink.redoStack.length;
}

// ---------------- Texto ----------------
function saveRange() {
  const s = getSelection();
  if (s.rangeCount && el.editor.contains(s.anchorNode)) savedRange = s.getRangeAt(0).cloneRange();
}
document.addEventListener('selectionchange', saveRange);

function placeCaretAtEnd() {
  const r = document.createRange();
  r.selectNodeContents(el.editor);
  r.collapse(false);
  const s = getSelection();
  s.removeAllRanges();
  s.addRange(r);
}

function focusEditorAtCaret() {
  el.editor.focus({ preventScroll: true });
  const s = getSelection();
  if (savedRange && el.editor.contains(savedRange.startContainer)) {
    s.removeAllRanges();
    s.addRange(savedRange);
  } else {
    placeCaretAtEnd();
  }
}

function insertText(text) {
  focusEditorAtCaret();
  if (text === '\n') document.execCommand('insertParagraph');
  else document.execCommand('insertText', false, text);
  saveRange();
  markDirty();
}
function insertHTML(html) {
  focusEditorAtCaret();
  document.execCommand('insertHTML', false, html);
  saveRange();
  markDirty();
}
function textBeforeCaret() {
  if (!savedRange) return '';
  try {
    const r = document.createRange();
    r.selectNodeContents(el.editor);
    r.setEnd(savedRange.startContainer, savedRange.startOffset);
    return r.toString().slice(-20);
  } catch { return ''; }
}

el.textbar.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
el.textbar.addEventListener('click', (e) => {
  const b = e.target.closest('button[data-cmd]');
  if (!b) return;
  focusEditorAtCaret();
  const cmd = b.dataset.cmd;
  if (cmd === 'h1' || cmd === 'h2' || cmd === 'p') document.execCommand('formatBlock', false, cmd === 'p' ? 'P' : cmd.toUpperCase());
  else if (cmd === 'todo') document.execCommand('insertHTML', false, '<div class="todo"><input type="checkbox"><span>&#8203;</span></div>');
  else if (cmd === 'mark') document.execCommand('hiliteColor', false, '#fde047');
  else if (cmd === 'red') document.execCommand('foreColor', false, '#dc2626');
  else if (cmd === 'blue') document.execCommand('foreColor', false, '#2563eb');
  else if (cmd === 'removeFormat') { document.execCommand('removeFormat'); document.execCommand('formatBlock', false, 'P'); }
  else document.execCommand(cmd);
  markDirty();
});

el.editor.addEventListener('input', markDirty);
el.title.addEventListener('input', markDirty);
el.title.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.editor.focus(); placeCaretAtEnd(); } });
el.editor.addEventListener('change', (e) => {
  if (e.target.matches('input[type=checkbox]')) {
    e.target.checked ? e.target.setAttribute('checked', '') : e.target.removeAttribute('checked');
    markDirty();
  }
});
el.editor.addEventListener('paste', async (e) => {
  const files = [...(e.clipboardData?.files || [])].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  e.preventDefault();
  for (const f of files) await insertImage(f);
});

// ---------------- Imágenes y PDF ----------------
async function compressImage(file) {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) || file.size < 400 * 1024) return file;
  try {
    const bmp = await createImageBitmap(file);
    const k = Math.min(1, 1800 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

async function insertImage(file) {
  const f = await compressImage(file);
  const id = uid();
  await db.put('blobs', { id, data: f, type: f.type, name: f.name, createdAt: now() });
  insertHTML(`<img data-blob="${id}" alt=""><p><br></p>`);
  hydrateEditor();
  drive.scheduleSync();
}

async function importPdf(file) {
  try {
    toast('Importando PDF…', 60000);
    const id = uid();
    await db.put('blobs', { id, data: file, type: 'application/pdf', name: file.name, createdAt: now() });
    const { html, pages } = await pdfToBlocks(file, id, (i, n) => { if (i % 10 === 0) toast(`Importando PDF… ${i}/${n}`, 60000); });
    const name = file.name.replace(/\.pdf$/i, '');
    await flushSave();
    const isEmpty = !stripHTML(cur.html) && !cur.html.includes('<img') && !cur.html.includes('pdf-page') && !(cur.strokes || []).length;
    if (isEmpty) {
      cur.title = cur.title || name;
      cur.html = html;
      await put('pages', cur);
      openPage(cur.id);
    } else {
      const p = await createPage(S.secId, name, { html });
      openPage(p.id);
    }
    toast(`PDF importado (${pages} páginas). Usa el lápiz para escribir encima.`);
    drive.scheduleSync(500);
  } catch (err) {
    console.error(err);
    toast('No se pudo importar el PDF: ' + err.message, 5000);
  }
}

$('#btnPdf').addEventListener('click', () => $('#filePdf').click());
$('#btnImage').addEventListener('click', () => { saveRange(); $('#fileImage').click(); });
$('#filePdf').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) importPdf(f); });
$('#fileImage').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) insertImage(f); });
el.scroller.addEventListener('dragover', (e) => e.preventDefault());
el.scroller.addEventListener('drop', (e) => {
  const files = [...(e.dataTransfer?.files || [])];
  if (!files.length) return;
  e.preventDefault();
  for (const f of files) {
    if (f.type === 'application/pdf') importPdf(f);
    else if (f.type.startsWith('image/')) insertImage(f);
  }
});

$('#btnBg').addEventListener('click', () => {
  if (!cur) return;
  cur.bg = BGS[(BGS.indexOf(cur.bg || 'none') + 1) % BGS.length];
  applyBg();
  markDirty();
  toast({ none: 'Fondo liso', lines: 'Fondo con renglones', grid: 'Fondo cuadriculado' }[cur.bg], 1200);
});

// ---------------- Lazo ----------------
function positionSelBox(selection) {
  if (!selection?.box) { el.selBox.hidden = true; return; }
  const [x0, y0, x1, y1] = selection.box;
  Object.assign(el.selBox.style, { left: x0 + 'px', top: y0 + 'px', width: x1 - x0 + 'px', height: y1 - y0 + 'px' });
  el.selBox.hidden = false;
}
function onSelect(selection) {
  positionSelBox(selection);
  el.lassoBar.hidden = !selection;
}
$('#lassoDelete').addEventListener('click', () => ink.deleteSelection());
$('#lassoCancel').addEventListener('click', () => ink.clearSelection());
$('#lassoColor').addEventListener('click', () => ink.recolorSelection(prefs.penColor));
$('#lassoText').addEventListener('click', async () => {
  const strokes = ink.selectedStrokes();
  if (!strokes.length) return;
  const btn = $('#lassoText');
  btn.disabled = true;
  toast('Reconociendo escritura…', 10000);
  try {
    const text = await recognizeStrokes(strokes, settings.hwLang);
    if (!text) { toast('No se reconoció texto en la selección'); return; }
    focusEditorAtCaret();
    if (el.editor.textContent.trim()) document.execCommand('insertParagraph');
    text.split('\n').forEach((line, i) => {
      if (i) document.execCommand('insertParagraph');
      document.execCommand('insertText', false, line);
    });
    saveRange();
    markDirty();
    ink.deleteSelection();
    toast('Convertido a texto: “' + text.replace(/\n/g, ' ').slice(0, 60) + '”', 3500);
  } catch (err) {
    toast('No se pudo convertir: necesita conexión a internet.', 4000);
  } finally {
    btn.disabled = false;
  }
});

// ---------------- Panel escritura → texto ----------------
const pad = new HandwritingPad({
  root: el.hwPad,
  getLang: () => settings.hwLang,
  isPenOnly: () => ink.penOnly,
  onInsert: (t) => insertText(t),
  getContext: () => textBeforeCaret(),
  toast,
});
$('#hwAuto').checked = settings.autoInsert;
pad.autoInsert = settings.autoInsert;
$('#hwAuto').addEventListener('change', (e) => { settings.autoInsert = pad.autoInsert = e.target.checked; saveSettings(); });

function openPad() {
  if (S.tool !== 'text') setTool('text');
  el.editor.setAttribute('inputmode', 'none'); // que no salga el teclado del móvil
  pad.open();
  $('#btnHw').classList.add('active');
  el.scroller.style.paddingBottom = el.hwPad.offsetHeight + 40 + 'px';
  if (!savedRange) { el.editor.focus({ preventScroll: true }); placeCaretAtEnd(); saveRange(); }
}
function closePad() {
  pad.close();
  el.editor.removeAttribute('inputmode');
  $('#btnHw').classList.remove('active');
  el.scroller.style.paddingBottom = '';
}
$('#btnHw').addEventListener('click', () => (pad.isOpen ? closePad() : openPad()));
$('#hwClose').addEventListener('click', closePad);
$('#hwClear').addEventListener('click', () => pad.clear());
$('#hwInsert').addEventListener('click', () => pad.commit());
$('#hwSpace').addEventListener('click', () => { pad.commitPending(); insertText(' '); });
$('#hwEnter').addEventListener('click', () => { pad.commitPending(); insertText('\n'); });
$('#hwBack').addEventListener('click', () => { focusEditorAtCaret(); document.execCommand('delete'); saveRange(); markDirty(); });
el.hwPad.addEventListener('pointerdown', (e) => { if (e.target.closest('button')) e.preventDefault(); });

// ---------------- Barra de herramientas ----------------
el.toolbar.addEventListener('click', (e) => {
  const b = e.target.closest('[data-tool]');
  if (b) setTool(b.dataset.tool);
});
$('#btnUndo').addEventListener('click', () => {
  if (S.tool === 'text') { focusEditorAtCaret(); document.execCommand('undo'); markDirty(); }
  else ink.undo();
});
$('#btnRedo').addEventListener('click', () => {
  if (S.tool === 'text') { focusEditorAtCaret(); document.execCommand('redo'); markDirty(); }
  else ink.redo();
});
$('#btnZoomIn').addEventListener('click', () => setZoom((prefs.zoom || 1) + 0.15));
$('#btnZoomOut').addEventListener('click', () => setZoom((prefs.zoom || 1) - 0.15));

document.addEventListener('keydown', (e) => {
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); flushSave().then(() => drive.syncNow()); toast('Guardado'); }
  if (mod && ['pen', 'hl', 'eraser', 'lasso'].includes(S.tool)) {
    if (e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); ink.undo(); }
    if (e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) { e.preventDefault(); ink.redo(); }
  }
  if (e.key === 'Escape') { hideMenu(); ink.clearSelection(); if (pad.isOpen) closePad(); }
  if ((e.key === 'Delete' || e.key === 'Backspace') && ink.selection && S.tool === 'lasso') { e.preventDefault(); ink.deleteSelection(); }
});

// ---------------- Cajón (móvil) ----------------
function openDrawer() { el.sidebar.classList.add('open'); el.scrim.classList.add('show'); }
function closeDrawer() { el.sidebar.classList.remove('open'); el.scrim.classList.remove('show'); }
$('#btnMenu').addEventListener('click', openDrawer);
el.scrim.addEventListener('click', closeDrawer);

// ---------------- Botones de la barra lateral ----------------
$('#addNotebook').addEventListener('click', async () => {
  const name = prompt('Nombre de la nueva libreta', 'Nueva libreta');
  if (!name) return;
  await flushSave();
  const nb = await createNotebook(name.trim());
  selectNotebook(nb.id);
});
$('#addSection').addEventListener('click', async () => {
  const name = prompt('Nombre de la nueva sección', 'Nueva sección');
  if (!name) return;
  await flushSave();
  const s = await createSection(S.nbId, name.trim());
  selectSection(s.id);
});
$('#addPage').addEventListener('click', async () => {
  await flushSave();
  S.query = ''; el.search.value = '';
  const p = await createPage(S.secId, '');
  openPage(p.id);
  el.title.focus();
});
el.search.addEventListener('input', async () => {
  await flushSave();
  S.query = el.search.value;
  renderPages();
});

// ---------------- Google Drive ----------------
function renderSync(st, info) {
  const b = el.sync;
  b.className = 'sync-btn';
  const set = (ic, text, cls = '') => {
    b.innerHTML = `${icon(ic, 16)}<span class="lbl">${escapeHTML(text)}</span>`;
    if (cls) cls.split(' ').forEach((c) => b.classList.add(c));
  };
  const time = (t) => new Date(+t).toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit' });
  switch (st) {
    case 'unconfigured': set('cloud', 'Conectar Drive', 'cta'); b.title = 'Configura Google Drive para sincronizar entre dispositivos'; break;
    case 'disconnected': set('cloud', 'Conectar Drive', 'cta'); b.title = 'Conecta tu Google Drive'; break;
    case 'auth': set('refresh', 'Reconectar Drive', 'warn'); b.title = 'La sesión de Google caducó; pulsa para seguir sincronizando'; break;
    case 'syncing': set('refresh', 'Sincronizando…', 'spin'); break;
    case 'offline': set('cloudOff', 'Sin conexión', 'warn'); b.title = 'Se guarda en el dispositivo y se sube al volver la conexión'; break;
    case 'error': set('alert', 'Error al sincronizar', 'err'); b.title = info || ''; break;
    case 'ok': set('cloudCheck', 'En Drive ' + time(info), 'ok'); b.title = 'Sincronizado con Google Drive'; break;
    default: set('cloud', 'Drive conectado'); break;
  }
  const infoEl = $('#setDriveInfo');
  if (infoEl) infoEl.textContent = drive.wasConnected() ? `Conectado. Última sincronización: ${drive.lastSync() ? new Date(drive.lastSync()).toLocaleString('es') : 'nunca'}` : 'No conectado.';
}

async function connectDrive() {
  if (!getClientId()) { openSettings(); toast('Primero pega tu Client ID de Google'); return; }
  try {
    await drive.connect();
  } catch (err) {
    toast(err.message, 5000);
  }
}

el.sync.addEventListener('click', () => {
  const st = drive.status;
  if (st === 'unconfigured') openSettings();
  else if (st === 'disconnected' || st === 'auth' || !drive.hasToken()) connectDrive();
  else { flushSave().then(() => drive.syncNow()); }
});

drive.setBeforeSync(flushSave);
drive.onStatus(renderSync);
drive.onRemoteChange(async () => {
  const before = cur;
  await loadAll();
  if (before) {
    const fresh = S.pages.find((p) => p.id === before.id);
    if (dirty) {
      const i = S.pages.indexOf(fresh);
      if (i >= 0) S.pages[i] = before;
      cur = before;
    } else if (fresh && fresh.updatedAt !== before.updatedAt) {
      const top = el.scroller.scrollTop;
      openPage(fresh.id);
      el.scroller.scrollTop = top;
    } else if (fresh) {
      cur = fresh;
      ink.strokes = fresh.strokes || [];
    }
  }
  await ensureSelection();
  renderSidebar();
  if (!cur || cur.deleted || cur.id !== S.pageId) openPage(S.pageId);
  // archivos recién descargados
  hydrateEditor();
});

window.addEventListener('online', () => { drive.refreshStatus(); drive.scheduleSync(500); });
window.addEventListener('offline', () => drive.refreshStatus());
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushSave();
  else { drive.refreshStatus(); drive.scheduleSync(300); }
});
window.addEventListener('pagehide', () => { flushSave(); });
setInterval(() => { if (document.visibilityState === 'visible') drive.scheduleSync(0); }, 120000);

// ---------------- Ajustes ----------------
function openSettings() {
  $('#setClientId').value = getClientId();
  $('#setPenOnly').value = settings.penOnly;
  $('#setLang').value = settings.hwLang;
  renderSync(drive.status, drive.lastInfo);
  closeDrawer();
  el.dlg.showModal();
}
$('#btnSettings').addEventListener('click', openSettings);
$('#setClientId').addEventListener('change', (e) => { settings.clientId = e.target.value.trim(); saveSettings(); drive.refreshStatus(); });
$('#setPenOnly').addEventListener('change', (e) => { settings.penOnly = e.target.value; saveSettings(); ink.penOnlyPref = settings.penOnly; });
$('#setLang').addEventListener('change', (e) => { settings.hwLang = e.target.value; saveSettings(); });
$('#setConnect').addEventListener('click', () => {
  settings.clientId = $('#setClientId').value.trim();
  saveSettings();
  connectDrive();
});
$('#setSyncNow').addEventListener('click', () => { flushSave().then(() => drive.syncNow()); });
$('#setDisconnect').addEventListener('click', () => {
  if (confirm('¿Desconectar Google Drive en este dispositivo? Tus notas siguen guardadas aquí y en Drive.')) drive.disconnect();
});

// ---------------- Inicio ----------------
async function init() {
  applyIcons();
  ink = new InkLayer({
    page: el.page,
    scroller: el.scroller,
    getStyle,
    onSelect,
    onChange: () => { markDirty(); layout(); updateUndo(); },
  });
  ink.penOnlyPref = settings.penOnly;
  pdfRenderer = new PdfRenderer({ scroller: el.scroller, getBlob: (id) => db.get('blobs', id), getScale: () => S.scale });
  new ResizeObserver(() => layout()).observe(el.scroller);
  new ResizeObserver(() => {
    const h = el.page.offsetHeight * S.scale + 'px';
    if (el.sizer.style.height !== h) { el.sizer.style.height = h; ink.refresh(); }
  }).observe(el.page);

  await loadAll();
  S.nbId = sel.nbId; S.secId = sel.secId; S.pageId = sel.pageId;
  await ensureSelection();
  renderSidebar();
  setTool(['text', 'pen', 'hl', 'eraser', 'lasso'].includes(prefs.tool) ? prefs.tool : 'text');
  openPage(S.pageId);

  drive.refreshStatus();
  if (getClientId()) drive.loadGis().catch(() => {});
  if (drive.hasToken()) drive.scheduleSync(800);

  // Abrir PDF con la app instalada (Windows: "Abrir con… Notas y Apuntes")
  if ('launchQueue' in window) {
    window.launchQueue.setConsumer(async (params) => {
      for (const h of params.files || []) {
        const f = await h.getFile();
        if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) importPdf(f);
      }
    });
  }

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

init();
