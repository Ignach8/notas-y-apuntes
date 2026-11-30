// Reconocimiento de escritura a mano → texto.
// Usa el servicio de escritura de Google Input Tools (el mismo del teclado de Google).
// Necesita internet; los trazos nunca se pierden aunque falle.
import { bbOf } from './ink.js';

const ENDPOINT = 'https://inputtools.google.com/request?ime=handwriting&app=mobilesearch&cs=1&oe=UTF-8';

// ink: [[xs[], ys[], ts[]], ...]  (un elemento por trazo)
export async function recognizeInk(ink, width, height, lang = 'es', preContext = '') {
  if (!ink.length) return [];
  const body = {
    options: 'enable_pre_space',
    requests: [{
      writing_guide: { writing_area_width: Math.round(width), writing_area_height: Math.round(height) },
      ink,
      language: lang,
      pre_context: preContext.slice(-20),
      max_num_results: 8,
      max_completions: 0,
    }],
  };
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error('Reconocimiento no disponible (' + res.status + ')');
  const json = await res.json();
  if (json[0] !== 'SUCCESS') throw new Error('No se pudo reconocer la escritura');
  return (json[1]?.[0]?.[1] || []).filter(Boolean);
}

// Agrupa trazos de la página en renglones (por solapamiento vertical)
export function groupLines(strokes) {
  const items = strokes.map((s) => ({ s, bb: bbOf(s) }))
    .sort((a, b) => (a.bb[1] + a.bb[3]) - (b.bb[1] + b.bb[3]));
  const lines = [];
  for (const it of items) {
    const cy = (it.bb[1] + it.bb[3]) / 2;
    let line = lines.find((l) => cy >= l.top && cy <= l.bottom);
    if (!line) {
      line = { top: it.bb[1], bottom: it.bb[3], items: [] };
      lines.push(line);
    } else {
      const h = line.bottom - line.top;
      line.top = Math.min(line.top, it.bb[1] + h * 0.15);
      line.bottom = Math.max(line.bottom, it.bb[3] - h * 0.15);
    }
    line.items.push(it);
  }
  lines.sort((a, b) => a.top - b.top);
  // dentro de cada renglón se mantiene el orden en que se escribieron
  const order = new Map(strokes.map((s, i) => [s.id, i]));
  for (const l of lines) l.items.sort((a, b) => order.get(a.s.id) - order.get(b.s.id));
  return lines;
}

export async function recognizeStrokes(strokes, lang) {
  const lines = groupLines(strokes.filter((s) => s.tool !== 'hl'));
  let offset = 0;
  const texts = await Promise.all(lines.map((l) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const { bb } of l.items) { x0 = Math.min(x0, bb[0]); y0 = Math.min(y0, bb[1]); x1 = Math.max(x1, bb[2]); y1 = Math.max(y1, bb[3]); }
    const ink = l.items.map(({ s }) => {
      const t = s.pts.map((p) => (p[3] || 0) + offset);
      offset += 1000;
      return [s.pts.map((p) => Math.round(p[0] - x0)), s.pts.map((p) => Math.round(p[1] - y0)), t];
    });
    return recognizeInk(ink, x1 - x0, y1 - y0, lang).then((c) => c[0] || '');
  }));
  return texts.filter(Boolean).join('\n');
}
