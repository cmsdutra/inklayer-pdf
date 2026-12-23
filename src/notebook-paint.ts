import type { Entry } from "./document";
import { drawNib } from "./nib";
import { inkDiameter } from "./instruments";
import type { Stroke } from "./ink";
import { drawStroke } from "./render";

type Bounds = { left: number; top: number; right: number; bottom: number };

/** As curvas quadráticas ficam dentro dos limites das amostras. Usar a
 * pressão máxima cobre tanto a prévia como o traço compactado. A folga
 * inclui o arredondamento das coordenadas e a suavização das bordas. */
function bounds(stroke: Stroke, width: number, height: number): Bounds {
  let left = 1,
    top = 1,
    right = 0,
    bottom = 0;
  for (const [x, y] of stroke.points) {
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x);
    bottom = Math.max(bottom, y);
  }
  const margin = inkDiameter(stroke, width, 1) / 2 + 2;
  return {
    left: Math.max(0, Math.floor(left * width - margin)),
    top: Math.max(0, Math.floor(top * height - margin)),
    right: Math.min(width, Math.ceil(right * width + margin)),
    bottom: Math.min(height, Math.ceil(bottom * height + margin)),
  };
}

function overlaps(a: Bounds, b: Bounds) {
  return (
    a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
  );
}

/** Cada montagem acompanha uma única resolução. As revisões do editor
 * são imutáveis, por isso a troca de revisão invalida o retângulo sem
 * reter referências a traços removidos. Nunca guardar a prévia mutável. */
export function pagePainter(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  visible?: Bounds,
) {
  const cache = new WeakMap<Entry, Bounds>();
  function area(entry: Entry) {
    let box = cache.get(entry);
    if (!box) {
      box = bounds(entry, width, height);
      cache.set(entry, box);
    }
    return box;
  }
  function draw(stroke: Stroke) {
    const render = stroke.brush || stroke.medium ? drawNib : drawStroke;
    render(ctx, stroke, width, height);
  }
  function paint(entries: readonly Entry[], erased?: ReadonlySet<string>) {
    ctx.clearRect(0, 0, width, height);
    for (const entry of entries) {
      if (erased?.has(entry.strokeId)) continue;
      const box = area(entry);
      if (!visible || overlaps(box, visible)) draw(entry);
    }
  }
  function clear(box: Bounds) {
    ctx.clearRect(
      box.left,
      box.top,
      box.right - box.left,
      box.bottom - box.top,
    );
  }

  /** Recortar uma curva no canvas pode mudar a suavização das bordas.
   * Seguir a cadeia de interseções permite redesenhar cada traço inteiro,
   * sem limpar os espaços vazios entre os retângulos nem duplicar a tinta. */
  function repaint(
    entries: readonly Entry[],
    changed: readonly Stroke[],
    erased?: ReadonlySet<string>,
  ) {
    if (!changed.length) return;
    const regions = changed.map((stroke) => bounds(stroke, width, height));
    const affected = new Set<Entry>();
    // Limita as varreduras em desenhos com muitas interseções encadeadas.
    // Nesses casos, redesenhar a folha evita trabalho quadrático.
    for (const region of regions) {
      if (regions.length > 64) return paint(entries, erased);
      for (const entry of entries) {
        if (affected.has(entry) || erased?.has(entry.strokeId)) continue;
        const box = area(entry);
        if ((visible && !overlaps(box, visible)) || !overlaps(region, box))
          continue;
        affected.add(entry);
        regions.push(box);
      }
    }
    for (const region of regions) clear(region);
    for (const entry of entries) if (affected.has(entry)) draw(entry);
  }
  return { draw, paint, repaint };
}
