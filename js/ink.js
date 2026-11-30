// Capa de tinta: lápiz con presión, resaltador, borrador, lazo, deshacer/rehacer.
// Sólo se dibuja la parte visible de la página (sirve para PDF de cientos de páginas).
export const PAGE_W = 820;

export const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2));
const r1 = (v) => Math.round(v * 10) / 10;
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
const pressureFactor = (p) => 0.35 + (p ?? 0.5) * 1.3;

export function bbOf(s) {
  if (!s.bb) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of s.pts) {
      if (p[0] < x0) x0 = p[0]; if (p[0] > x1) x1 = p[0];
      if (p[1] < y0) y0 = p[1]; if (p[1] > y1) y1 = p[1];
    }
    const h = (s.w || 2) / 2 + 1;
    s.bb = [r1(x0 - h), r1(y0 - h), r1(x1 + h), r1(y1 + h)];
  }
  return s.bb;
}

function drawSegment(ctx, st, i) {
  const p = st.pts, a = p[i - 1], b = p[i];
  const m0 = i === 1 ? a : mid(p[i - 2], a);
  const m1 = mid(a, b);
  ctx.lineWidth = st.w * pressureFactor((a[2] + b[2]) / 2);
  ctx.beginPath();
  ctx.moveTo(m0[0], m0[1]);
  ctx.quadraticCurveTo(a[0], a[1], m1[0], m1[1]);
  ctx.stroke();
}

export function drawStroke(ctx, st) {
  const p = st.pts;
  if (!p || !p.length) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = st.color;
  ctx.fillStyle = st.color;
  if (st.tool === 'hl') {
    ctx.globalAlpha = 0.42;
    ctx.lineWidth = st.w;
    ctx.beginPath();
    ctx.moveTo(p[0][0], p[0][1]);
    for (let i = 1; i < p.length; i++) {
      const m = mid(p[i - 1], p[i]);
      ctx.quadraticCurveTo(p[i - 1][0], p[i - 1][1], m[0], m[1]);
    }
    const l = p[p.length - 1];
    ctx.lineTo(l[0] + 0.01, l[1]);
    ctx.stroke();
  } else if (p.length === 1) {
    ctx.beginPath();
    ctx.arc(p[0][0], p[0][1], (st.w * pressureFactor(p[0][2])) / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    for (let i = 1; i < p.length; i++) drawSegment(ctx, st, i);
    const a = p[p.length - 2], b = p[p.length - 1], m = mid(a, b);
    ctx.lineWidth = st.w * pressureFactor(b[2]);
    ctx.beginPath(); ctx.moveTo(m[0], m[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  }
  ctx.restore();
}

function distPtSeg(p, a, b) {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(a[0] + t * dx - p[0], a[1] + t * dy - p[1]);
}
function segIntersect(a, b, c, d) {
  const o = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
}
function segDist(a, b, c, d) {
  if (segIntersect(a, b, c, d)) return 0;
  return Math.min(distPtSeg(a, c, d), distPtSeg(b, c, d), distPtSeg(c, a, b), distPtSeg(d, a, b));
}
function inPolygon(pt, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const DRAW_MODES = ['pen', 'hl', 'eraser', 'lasso'];

export class InkLayer {
  constructor({ page, scroller, onChange, onSelect, getStyle }) {
    this.page = page;
    this.scroller = scroller;
    this.onChange = onChange;
    this.onSelect = onSelect;
    this.getStyle = getStyle;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'ink';
    page.appendChild(this.canvas);
    this.ctx = this.canvas.getContext('2d');
    this.strokes = [];
    this.undoStack = [];
    this.redoStack = [];
    this.mode = 'text';
    this.scale = 1;
    this.view = { top: 0, h: 0 };
    this.sawPen = false;
    this.penOnlyPref = 'auto';
    this.selection = null;
    this.active = null;
    this.touches = new Set();

    scroller.addEventListener('scroll', () => this.refresh(), { passive: true });
    window.addEventListener('resize', () => this.refresh());
    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.down(e));
    c.addEventListener('pointermove', (e) => this.move(e));
    c.addEventListener('pointerup', (e) => this.up(e));
    c.addEventListener('pointercancel', (e) => this.up(e, true));
    c.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  get penOnly() {
    return this.penOnlyPref === 'on' || (this.penOnlyPref === 'auto' && this.sawPen);
  }

  setMode(m) {
    this.mode = m;
    this.canvas.classList.toggle('active', DRAW_MODES.includes(m));
    this.canvas.classList.toggle('erasing', m === 'eraser');
    if (m !== 'lasso') this.clearSelection();
  }

  setStrokes(strokes) {
    this.strokes = strokes || [];
    this.undoStack = [];
    this.redoStack = [];
    this.active = null;
    this.clearSelection();
    this.refresh();
  }

  setScale(s) { this.scale = s; }

  maxY() {
    let m = 0;
    for (const s of this.strokes) m = Math.max(m, bbOf(s)[3]);
    return m;
  }

  // ---------- Dibujo ----------
  refresh() {
    if (this._raf) return;
    this._raf = requestAnimationFrame(() => { this._raf = 0; this.redraw(); });
  }

  computeView() {
    const pr = this.page.getBoundingClientRect();
    const sr = this.scroller.getBoundingClientRect();
    const s = this.scale || 1;
    const pageH = this.page.offsetHeight;
    const top = Math.max(0, Math.floor((sr.top - pr.top) / s - 150));
    let bottom = Math.min(pageH, Math.ceil((sr.bottom - pr.top) / s + 150));
    if (bottom < top) bottom = top;
    return { top, h: bottom - top };
  }

  redraw() {
    const v = this.computeView();
    this.view = v;
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const s = this.scale || 1;
    const c = this.canvas;
    c.style.top = v.top + 'px';
    c.style.height = v.h + 'px';
    const W = Math.max(1, Math.round(PAGE_W * s * dpr));
    const H = Math.max(1, Math.round(v.h * s * dpr));
    if (c.width !== W) c.width = W;
    if (c.height !== H) c.height = H;
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    const k = s * dpr;
    ctx.setTransform(k, 0, 0, k, 0, -v.top * k);
    const y0 = v.top, y1 = v.top + v.h;
    for (const st of this.strokes) {
      const bb = bbOf(st);
      if (bb[3] < y0 || bb[1] > y1) continue;
      drawStroke(ctx, st);
    }
    const a = this.active;
    if (a?.stroke) drawStroke(ctx, a.stroke);
    if (a?.lasso && a.lasso.length > 1) {
      ctx.save();
      ctx.setLineDash([6, 5]);
      ctx.strokeStyle = '#5b4bdb';
      ctx.lineWidth = 1.5;
      ctx.fillStyle = 'rgba(91,75,219,.06)';
      ctx.beginPath();
      a.lasso.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    if (a?.eraserAt) {
      ctx.save();
      ctx.strokeStyle = 'rgba(80,80,100,.6)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(a.eraserAt[0], a.eraserAt[1], this.getStyle('eraser').w / 2, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }
  }

  // ---------- Entrada ----------
  pt(e, t0 = 0) {
    const r = this.page.getBoundingClientRect();
    const s = this.scale || 1;
    const pressure = e.pointerType === 'mouse' ? 0.5 : (e.pressure > 0 ? e.pressure : 0.5);
    return [r1((e.clientX - r.left) / s), r1((e.clientY - r.top) / s), Math.round(pressure * 100) / 100, Math.max(0, Math.round(e.timeStamp - t0))];
  }

  down(e) {
    if (e.pointerType === 'pen') this.sawPen = true;
    if (e.pointerType === 'touch') this.touches.add(e.pointerId);
    const c = this.canvas;

    // Dedo con lápiz activo (o segundo dedo): desplazar la página
    if (e.pointerType === 'touch' && (this.penOnly || this.touches.size > 1)) {
      if (this.active?.stroke && this.active.touch) this.active = null; // cancelar trazo del primer dedo
      this.active = { pan: true, id: e.pointerId, x: e.clientX, y: e.clientY };
      try { c.setPointerCapture(e.pointerId); } catch { /* ignore */ }
      this.refresh();
      return;
    }
    if (this.active) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    try { c.setPointerCapture(e.pointerId); } catch { /* ignore */ }

    let mode = this.mode;
    if (e.buttons & 32 || e.button === 5) mode = 'eraser'; // goma del lápiz
    const t0 = e.timeStamp;
    const pt = this.pt(e, t0);
    const touch = e.pointerType === 'touch';

    if (mode === 'lasso') {
      const box = this.selection?.box;
      if (box && pt[0] >= box[0] && pt[0] <= box[2] && pt[1] >= box[1] && pt[1] <= box[3]) {
        this.active = { move: true, id: e.pointerId, start: pt, dx: 0, dy: 0 };
      } else {
        this.clearSelection();
        this.active = { lasso: [pt], id: e.pointerId };
      }
    } else if (mode === 'eraser') {
      this.active = { erase: [], id: e.pointerId, last: pt, eraserAt: pt };
      this.eraseSegment(pt, pt);
    } else {
      const st = this.getStyle(mode);
      this.active = { stroke: { id: uid(), tool: mode, color: st.color, w: st.w, pts: [pt] }, id: e.pointerId, t0, touch };
    }
    this.refresh();
  }

  move(e) {
    const a = this.active;
    if (!a || e.pointerId !== a.id) return;
    if (a.pan) {
      this.scroller.scrollBy(a.x - e.clientX, a.y - e.clientY);
      a.x = e.clientX; a.y = e.clientY;
      return;
    }
    let evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    if (!evs.length) evs = [e];
    let needRefresh = false;
    for (const ev of evs) {
      const pt = this.pt(ev, a.t0 || 0);
      if (a.stroke) {
        const pts = a.stroke.pts;
        const last = pts[pts.length - 1];
        if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) < 0.7) continue;
        pts.push(pt);
        if (a.stroke.tool === 'hl') needRefresh = true;
        else this.drawLive(a.stroke);
      } else if (a.lasso) {
        a.lasso.push(pt); needRefresh = true;
      } else if (a.erase) {
        this.eraseSegment(a.last, pt);
        a.last = pt; a.eraserAt = pt; needRefresh = true;
      } else if (a.move) {
        const dx = pt[0] - a.start[0], dy = pt[1] - a.start[1];
        this.translate(this.selection.ids, dx - a.dx, dy - a.dy);
        a.dx = dx; a.dy = dy;
        this.updateSelection();
        needRefresh = true;
      }
    }
    if (needRefresh) this.refresh();
  }

  drawLive(st) {
    const i = st.pts.length - 1;
    if (i < 1) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.strokeStyle = st.color;
    drawSegment(ctx, st, i);
    ctx.restore();
  }

  up(e, cancelled = false) {
    if (e.pointerType === 'touch') this.touches.delete(e.pointerId);
    const a = this.active;
    if (!a || e.pointerId !== a.id) return;
    this.active = null;
    if (a.stroke && !cancelled) {
      bbOf(a.stroke);
      this.strokes.push(a.stroke);
      this.pushUndo({ type: 'add', strokes: [a.stroke] });
      this.onChange();
    } else if (a.erase && a.erase.length) {
      this.pushUndo({ type: 'remove', strokes: a.erase });
      this.onChange();
    } else if (a.lasso && a.lasso.length > 3) {
      const ids = [];
      for (const s of this.strokes) {
        const bb = bbOf(s);
        const inside = s.pts.filter((p) => inPolygon(p, a.lasso)).length;
        if (inside / s.pts.length >= 0.6 || inPolygon([(bb[0] + bb[2]) / 2, (bb[1] + bb[3]) / 2], a.lasso) && inside > 0) ids.push(s.id);
      }
      if (ids.length) this.setSelection(ids);
    } else if (a.move && (a.dx || a.dy)) {
      this.pushUndo({ type: 'move', ids: [...this.selection.ids], dx: a.dx, dy: a.dy });
      this.onChange();
    }
    this.refresh();
  }

  // ---------- Borrador ----------
  eraseSegment(a, b) {
    const r = this.getStyle('eraser').w / 2;
    const minX = Math.min(a[0], b[0]) - r, maxX = Math.max(a[0], b[0]) + r;
    const minY = Math.min(a[1], b[1]) - r, maxY = Math.max(a[1], b[1]) + r;
    const keep = [];
    let removed = false;
    for (const s of this.strokes) {
      const bb = bbOf(s);
      let hit = false;
      if (!(bb[2] < minX || bb[0] > maxX || bb[3] < minY || bb[1] > maxY)) {
        const tol = r + s.w / 2;
        const p = s.pts;
        if (p.length === 1) hit = distPtSeg(p[0], a, b) < tol;
        for (let i = 1; i < p.length && !hit; i++) if (segDist(p[i - 1], p[i], a, b) < tol) hit = true;
      }
      if (hit) { this.active?.erase?.push(s); removed = true; } else keep.push(s);
    }
    if (removed) this.strokes = keep;
  }

  // ---------- Selección (lazo) ----------
  setSelection(ids) {
    this.selection = { ids: new Set(ids), box: null };
    this.updateSelection();
  }
  updateSelection() {
    if (!this.selection) return;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of this.selectedStrokes()) {
      const b = bbOf(s);
      x0 = Math.min(x0, b[0]); y0 = Math.min(y0, b[1]); x1 = Math.max(x1, b[2]); y1 = Math.max(y1, b[3]);
    }
    if (x0 === Infinity) { this.clearSelection(); return; }
    this.selection.box = [x0 - 6, y0 - 6, x1 + 6, y1 + 6];
    this.onSelect?.(this.selection);
  }
  clearSelection() {
    if (!this.selection) return;
    this.selection = null;
    this.onSelect?.(null);
  }
  selectedStrokes() {
    if (!this.selection) return [];
    return this.strokes.filter((s) => this.selection.ids.has(s.id));
  }
  deleteSelection() {
    const sel = this.selectedStrokes();
    if (!sel.length) return;
    this.removeStrokes(sel.map((s) => s.id));
    this.pushUndo({ type: 'remove', strokes: sel });
    this.clearSelection();
    this.onChange();
    this.refresh();
  }
  recolorSelection(color) {
    const sel = this.selectedStrokes().filter((s) => s.tool !== 'hl');
    if (!sel.length) return;
    const from = {};
    for (const s of sel) { from[s.id] = s.color; s.color = color; }
    this.pushUndo({ type: 'recolor', ids: sel.map((s) => s.id), from, to: color });
    this.onChange();
    this.refresh();
  }

  // ---------- Operaciones / deshacer ----------
  translate(ids, dx, dy) {
    const set = ids instanceof Set ? ids : new Set(ids);
    for (const s of this.strokes) {
      if (!set.has(s.id)) continue;
      for (const p of s.pts) { p[0] = r1(p[0] + dx); p[1] = r1(p[1] + dy); }
      s.bb = null;
    }
  }
  removeStrokes(ids) {
    const set = new Set(ids);
    this.strokes = this.strokes.filter((s) => !set.has(s.id));
  }
  pushUndo(op) {
    this.undoStack.push(op);
    if (this.undoStack.length > 300) this.undoStack.shift();
    this.redoStack = [];
  }
  apply(op, inverse) {
    const add = (op.type === 'add') !== inverse;
    if (op.type === 'add' || op.type === 'remove') {
      if (add) this.strokes.push(...op.strokes);
      else this.removeStrokes(op.strokes.map((s) => s.id));
    } else if (op.type === 'move') {
      const k = inverse ? -1 : 1;
      this.translate(op.ids, op.dx * k, op.dy * k);
    } else if (op.type === 'recolor') {
      for (const s of this.strokes) if (op.ids.includes(s.id)) s.color = inverse ? op.from[s.id] : op.to;
    }
  }
  undo() {
    const op = this.undoStack.pop();
    if (!op) return false;
    this.apply(op, true);
    this.redoStack.push(op);
    this.clearSelection();
    this.onChange();
    this.refresh();
    return true;
  }
  redo() {
    const op = this.redoStack.pop();
    if (!op) return false;
    this.apply(op, false);
    this.undoStack.push(op);
    this.clearSelection();
    this.onChange();
    this.refresh();
    return true;
  }
}
