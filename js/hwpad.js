// Panel "Escribir → Texto": se escribe a mano y el texto se inserta en la nota (estilo Nebo).
import { recognizeInk } from './handwriting.js';

export class HandwritingPad {
  constructor({ root, getLang, isPenOnly, onInsert, onKey, getContext, toast }) {
    this.root = root;
    this.canvas = root.querySelector('#hwCanvas');
    this.ctx = this.canvas.getContext('2d');
    this.cands = root.querySelector('#hwCands');
    this.getLang = getLang;
    this.isPenOnly = isPenOnly;
    this.onInsert = onInsert;
    this.onKey = onKey;
    this.getContext = getContext;
    this.toast = toast;
    this.strokes = []; // [[xs],[ys],[ts]]
    this.results = [];
    this.active = null;
    this.seq = 0;
    this.t0 = 0;
    this.autoInsert = true;

    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => this.down(e));
    c.addEventListener('pointermove', (e) => this.move(e));
    c.addEventListener('pointerup', (e) => this.up(e));
    c.addEventListener('pointercancel', (e) => this.up(e));
    new ResizeObserver(() => this.resize()).observe(c);
  }

  get isOpen() { return !this.root.hidden; }
  open() { this.root.hidden = false; this.resize(); }
  close() { this.commitPending(); this.root.hidden = true; }

  resize() {
    const r = this.canvas.getBoundingClientRect();
    if (!r.width) return;
    const dpr = Math.min(devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.round(r.width * dpr);
    this.canvas.height = Math.round(r.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.w = r.width; this.h = r.height;
    this.redraw();
  }

  redraw() {
    const { ctx, w, h } = this;
    ctx.clearRect(0, 0, w, h);
    ctx.strokeStyle = '#dfe3ee';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 6]);
    ctx.beginPath(); ctx.moveTo(16, h * 0.72); ctx.lineTo(w - 16, h * 0.72); ctx.stroke();
    ctx.setLineDash([]);
    ctx.strokeStyle = '#1d1b26';
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const [xs, ys] of this.strokes) {
      ctx.beginPath();
      xs.forEach((x, i) => (i ? ctx.lineTo(x, ys[i]) : ctx.moveTo(x, ys[i] + 0.01)));
      if (xs.length === 1) ctx.lineTo(xs[0] + 0.01, ys[0]);
      ctx.stroke();
    }
  }

  pos(e) {
    const r = this.canvas.getBoundingClientRect();
    return [Math.round(e.clientX - r.left), Math.round(e.clientY - r.top), Math.round(e.timeStamp - this.t0)];
  }

  down(e) {
    if (e.pointerType === 'touch' && this.isPenOnly()) return;
    if (this.active) return;
    e.preventDefault();
    clearTimeout(this.recTimer);
    clearTimeout(this.commitTimer);
    try { this.canvas.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    if (!this.strokes.length) this.t0 = e.timeStamp;
    const [x, y, t] = this.pos(e);
    this.active = { id: e.pointerId, s: [[x], [y], [t]] };
    this.strokes.push(this.active.s);
    this.redraw();
  }

  move(e) {
    const a = this.active;
    if (!a || a.id !== e.pointerId) return;
    let evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    if (!evs.length) evs = [e];
    const ctx = this.ctx;
    for (const ev of evs) {
      const [x, y, t] = this.pos(ev);
      const xs = a.s[0], ys = a.s[1];
      const lx = xs[xs.length - 1], ly = ys[ys.length - 1];
      if (Math.abs(x - lx) + Math.abs(y - ly) < 1) continue;
      xs.push(x); ys.push(y); a.s[2].push(t);
      ctx.beginPath(); ctx.moveTo(lx, ly); ctx.lineTo(x, y); ctx.stroke();
    }
  }

  up(e) {
    const a = this.active;
    if (!a || a.id !== e.pointerId) return;
    this.active = null;
    clearTimeout(this.recTimer);
    this.recTimer = setTimeout(() => this.recognize(), 350);
  }

  async recognize() {
    if (!this.strokes.length) return;
    const seq = ++this.seq;
    try {
      const res = await recognizeInk(this.strokes, this.w, this.h, this.getLang(), this.getContext());
      if (seq !== this.seq) return;
      this.results = res;
      this.renderCands();
      if (this.autoInsert && res[0]) {
        clearTimeout(this.commitTimer);
        this.commitTimer = setTimeout(() => this.commit(), 1300);
      }
    } catch (err) {
      if (seq !== this.seq) return;
      this.cands.innerHTML = '<span class="hw-hint">Sin conexión: el reconocimiento necesita internet. Puedes seguir escribiendo con el lápiz en la página.</span>';
    }
  }

  renderCands() {
    this.cands.replaceChildren(...this.results.slice(0, 6).map((txt, i) => {
      const b = document.createElement('button');
      b.className = 'cand' + (i === 0 ? ' best' : '');
      b.textContent = txt;
      b.addEventListener('click', () => this.commit(txt));
      return b;
    }));
  }

  commitPending() {
    clearTimeout(this.commitTimer);
    if (this.results[0] && this.strokes.length) this.commit();
  }

  commit(text = this.results[0]) {
    clearTimeout(this.commitTimer);
    clearTimeout(this.recTimer);
    if (!text) {
      if (this.strokes.length) this.toast('Aún no hay texto reconocido');
      return;
    }
    this.onInsert(text + ' ');
    this.clear();
  }

  clear() {
    this.seq++;
    this.strokes = [];
    this.results = [];
    this.active = null;
    clearTimeout(this.commitTimer);
    clearTimeout(this.recTimer);
    this.cands.innerHTML = '<span class="hw-hint">Escribe la siguiente palabra o frase…</span>';
    this.redraw();
  }
}
