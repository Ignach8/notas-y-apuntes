// PDF: importación y dibujado bajo demanda (sólo las páginas visibles).
import { PAGE_W } from './ink.js';

const VERSION = '4.4.168';
const LIB = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${VERSION}/build/pdf.min.mjs`;
const WORKER = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${VERSION}/build/pdf.worker.min.mjs`;

let libPromise;
function pdfjs() {
  if (!libPromise) {
    libPromise = import(LIB).then((lib) => {
      lib.GlobalWorkerOptions.workerSrc = WORKER;
      return lib;
    });
  }
  return libPromise;
}

const docs = new Map(); // blobId -> Promise<PDFDocumentProxy>

async function openDoc(blobId, getBlob) {
  if (!docs.has(blobId)) {
    const p = (async () => {
      const rec = await getBlob(blobId);
      if (!rec) throw new Error('missing');
      const lib = await pdfjs();
      const data = new Uint8Array(await rec.data.arrayBuffer());
      return lib.getDocument({ data }).promise;
    })();
    p.catch(() => docs.delete(blobId));
    docs.set(blobId, p);
  }
  return docs.get(blobId);
}

// Devuelve el HTML con un bloque por página del PDF
export async function pdfToBlocks(file, blobId, onProgress) {
  const lib = await pdfjs();
  const data = new Uint8Array(await file.arrayBuffer());
  const doc = await lib.getDocument({ data }).promise;
  const parts = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 1 });
    const h = Math.round((PAGE_W * vp.height) / vp.width);
    parts.push(`<div class="pdf-page" contenteditable="false" data-blob="${blobId}" data-page="${i}" style="height:${h}px"></div>`);
    onProgress?.(i, doc.numPages);
  }
  doc.destroy();
  return { html: parts.join(''), pages: parts.length };
}

export class PdfRenderer {
  constructor({ scroller, getBlob, getScale }) {
    this.getBlob = getBlob;
    this.getScale = getScale;
    this.io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (e.isIntersecting) this.render(e.target);
        else this.release(e.target);
      }
    }, { root: scroller, rootMargin: '1200px 0px' });
  }

  observe(root) {
    this.io.disconnect();
    root.querySelectorAll('.pdf-page').forEach((el) => {
      if (!el.querySelector('.pdf-num')) {
        const n = document.createElement('span');
        n.className = 'pdf-num';
        n.textContent = el.dataset.page;
        el.appendChild(n);
      }
      this.io.observe(el);
    });
  }

  release(el) {
    el.querySelector('canvas')?.remove();
    el._scale = 0;
  }

  rerenderVisible(root) {
    root.querySelectorAll('.pdf-page').forEach((el) => {
      if (el.querySelector('canvas')) { this.release(el); this.render(el); }
    });
  }

  async render(el) {
    if (el._busy) return;
    const scale = this.getScale();
    if (el.querySelector('canvas') && el._scale === scale) return;
    el._busy = true;
    try {
      const doc = await openDoc(el.dataset.blob, this.getBlob);
      const page = await doc.getPage(+el.dataset.page);
      const vp1 = page.getViewport({ scale: 1 });
      const dpr = Math.min(devicePixelRatio || 1, 2);
      const targetW = Math.min(2400, PAGE_W * scale * dpr);
      const vp = page.getViewport({ scale: targetW / vp1.width });
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(vp.width);
      canvas.height = Math.round(vp.height);
      await page.render({ canvasContext: canvas.getContext('2d'), viewport: vp }).promise;
      el.querySelector('.pdf-label')?.remove();
      el.querySelector('canvas')?.remove();
      el.prepend(canvas);
      el._scale = scale;
    } catch (err) {
      if (!el.querySelector('.pdf-label')) {
        const l = document.createElement('div');
        l.className = 'pdf-label';
        l.textContent = err.message === 'missing' ? 'PDF pendiente de descargar desde Drive…' : 'No se pudo mostrar esta página del PDF';
        el.appendChild(l);
      }
      if (err.message === 'missing') docs.delete(el.dataset.blob);
    } finally {
      el._busy = false;
    }
  }
}
