/** A posição da tinta sempre usa a folha inteira. O bitmap cobre a área
 * visível mais uma margem para evitar repintura a cada pixel de rolagem. */
export type PageWindow = {
  width: number;
  height: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
};
const budget = 4_000_000;

export function pageWindow(
  page: DOMRect,
  view: DOMRect,
  dpr: number,
  previous?: PageWindow,
): PageWindow {
  const visibleWidth = Math.min(page.width, view.width || page.width);
  const visibleHeight = Math.min(page.height, view.height || page.height);
  // Se a folha inteira já cabe, rolar não exige nenhum redesenho.
  const fits = page.width * page.height * dpr * dpr <= budget;
  const spanX = fits ? page.width : Math.min(page.width, visibleWidth + 96);
  const spanY = fits ? page.height : Math.min(page.height, visibleHeight + 96);
  const scale = Math.min(dpr, Math.sqrt(budget / (spanX * spanY)));
  const width = Math.max(1, Math.floor(page.width * scale));
  const height = Math.max(1, Math.floor(page.height * scale));
  const w = Math.max(1, Math.floor(spanX * scale));
  const h = Math.max(1, Math.floor(spanY * scale));
  const x = ((view.left - page.left) * width) / page.width;
  const y = ((view.top - page.top) * height) / page.height;
  const rightEdge = x + (view.width * width) / page.width;
  const bottomEdge = y + (view.height * height) / page.height;
  if (
    previous &&
    previous.width === width &&
    previous.height === height &&
    previous.right - previous.left === w &&
    previous.bottom - previous.top === h &&
    previous.left <= Math.max(0, x) &&
    previous.top <= Math.max(0, y) &&
    previous.right >= Math.min(width, rightEdge) &&
    previous.bottom >= Math.min(height, bottomEdge)
  )
    return previous;
  const left = Math.min(
    width - w,
    Math.max(0, Math.floor((x + rightEdge - w) / 2)),
  );
  const top = Math.min(
    height - h,
    Math.max(0, Math.floor((y + bottomEdge - h) / 2)),
  );
  return { width, height, left, top, right: left + w, bottom: top + h };
}
