import type { Rect, Stroke } from "./ink";

// A camada de entrada cobre o texto. Medir os nós diretamente evita retirar
// a captura da caneta para consultar o cursor do navegador.
type Fragment = { node: Text; box: DOMRect };
type Position = { index: number; offset: number };
type Endpoint = (
  node: Text,
  offset: number,
) => { index?: number; offset?: number } | undefined;

function bounds(node: Text, from = 0, to = node.length) {
  const range = node.ownerDocument.createRange();
  range.setStart(node, from);
  range.setEnd(node, to);
  return range.getBoundingClientRect();
}

// O PDF.js pode dividir palavras entre nós ou omitir o espaço entre linhas.
// Combinar partes próximas da mesma linha, preservando a pontuação original.
function excerpt(parts: { text: string; box: DOMRect }[], page: DOMRect) {
  const lines: { left: number; right: number; top: number; bottom: number }[] =
    [];
  let text = "";
  for (const { box, text: part } of parts) {
    if (!part.trim()) {
      text += " ";
      continue;
    }
    const previous = lines[lines.length - 1];
    const sameLine =
      previous &&
      Math.min(previous.bottom, box.bottom) - Math.max(previous.top, box.top) >
        box.height * 0.5;
    if (
      previous &&
      (!sameLine || box.left - previous.right > box.height * 0.13)
    )
      text += " ";
    text += part;
    if (sameLine && box.left - previous.right < box.height) {
      previous.left = Math.min(previous.left, box.left);
      previous.right = Math.max(previous.right, box.right);
      previous.top = Math.min(previous.top, box.top);
      previous.bottom = Math.max(previous.bottom, box.bottom);
    } else
      lines.push({
        left: box.left,
        right: box.right,
        top: box.top,
        bottom: box.bottom,
      });
  }
  const rects: Rect[] = [];
  for (const line of lines) {
    const left = Math.max(page.left, line.left),
      top = Math.max(page.top, line.top);
    const width = Math.min(page.right, line.right) - left,
      height = Math.min(page.bottom, line.bottom) - top;
    if (width > 0 && height > 0)
      rects.push([
        (left - page.left) / page.width,
        (top - page.top) / page.height,
        width / page.width,
        height / page.height,
      ]);
  }
  return { text: text.replace(/\s+/g, " ").trim(), rects };
}

// Só a página tocada é medida. Os índices são do DOM em ordem de leitura,
// inclusive quando o arrasto começa no fim do trecho e volta para o início.
export function guide(
  nodes: Text[],
  page: DOMRect,
  x: number,
  y: number,
  endpoint: Endpoint,
) {
  const fragments: Fragment[] = nodes
    .map((node) => ({ node, box: bounds(node) }))
    .filter((f) => f.box.width && f.box.height && f.node.data.trim());
  if (!fragments.length) return;
  function position(x: number, y: number): Position {
    let index = 0,
      distance = Infinity;
    fragments.forEach(({ box }, i) => {
      const dx = Math.max(0, box.left - x, x - box.right);
      const dy = Math.max(0, box.top - y, y - box.bottom);
      const d = dx * dx + 4 * dy * dy;
      if (d < distance) {
        distance = d;
        index = i;
      }
    });
    const { node } = fragments[index];
    let low = 0,
      high = node.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      const char = bounds(node, mid, mid + 1);
      if (x < char.left + char.width / 2) high = mid;
      else low = mid + 1;
    }
    return { index, offset: low };
  }
  const start = position(x, y);
  return (stroke: Stroke, x: number, y: number) => {
    const end = position(x, y);
    const [a, b] =
      start.index < end.index ||
      (start.index === end.index && start.offset <= end.offset)
        ? [start, end]
        : [end, start];
    const parts = [];
    for (let i = a.index; i <= b.index; i++) {
      const { node, box } = fragments[i];
      const from = i === a.index ? a.offset : 0,
        to = i === b.index ? b.offset : node.length;
      if (to > from)
        parts.push({
          text: node.data.slice(from, to),
          box: from === 0 && to === node.length ? box : bounds(node, from, to),
        });
    }
    const result = excerpt(parts, page);
    stroke.text = result.text;
    stroke.rects = result.rects;
    const first = endpoint(fragments[a.index].node, a.offset);
    const last = endpoint(fragments[b.index].node, b.offset);
    delete stroke.selection;
    if (
      first?.index !== undefined &&
      first.offset !== undefined &&
      last?.index !== undefined &&
      last.offset !== undefined &&
      (first.index < last.index ||
        (first.index === last.index && first.offset < last.offset))
    )
      stroke.selection = [first.index, first.offset, last.index, last.offset];
  };
}
