/** Zoom local da folha. A distância entre folhas é fixa em pixels e não
 * pode ser multiplicada pela escala ao voltar para o mesmo ponto. */
type Point = { x: number; y: number };

/**
 * Prazo para desfazer um deslocamento quando a caneta encosta. Dentro dele, a
 * mira é anterior ao movimento, e o toque era a palma chegando antes da ponta.
 * Depois dele, a pessoa já viu a folha na posição nova.
 */
export const palmUndo = 500;

/** Quem pode navegar pela folha com arrasto e pinça. */
export interface Navigation {
  /** Falso encerra também os gestos em andamento. */
  active(): boolean;
  /** Este novo contato pode navegar? */
  accepts(event: PointerEvent): boolean;
}

export function zoomAnchor(
  before: DOMRect,
  after: DOMRect,
  from: Point,
  to: Point,
) {
  return {
    x:
      after.left + ((from.x - before.left) * after.width) / before.width - to.x,
    y:
      after.top + ((from.y - before.top) * after.height) / before.height - to.y,
  };
}
function gesture(points: Map<number, Point>) {
  const [a, b] = points.values();
  if (!a) return;
  if (!b) return { center: a, distance: 0 };
  return {
    center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    distance: Math.hypot(a.x - b.x, a.y - b.y),
  };
}

export function setupZoom(
  viewport: HTMLElement,
  slots: HTMLElement[],
  navigation: Navigation,
  canZoom: () => boolean,
  layout: () => void,
  columns: () => number = () => 1,
) {
  const controls = viewport.ownerDocument.createElement("div");
  controls.className = "ink-book-zoom";
  const points = new Map<number, Point>();
  let scale = 100;
  /** Posição anterior ao primeiro contato do gesto em andamento. */
  let start = { scale, left: 0, top: 0, at: 0 };
  function position() {
    return { scale, left: viewport.scrollLeft, top: viewport.scrollTop };
  }
  function setScale(value: number) {
    scale = value;
    viewport.style.setProperty("--ink-zoom", scale + "%");
    fit.textContent = Math.round(scale) + "%";
    minus.disabled = scale <= 50;
    plus.disabled = scale >= 300;
  }
  function place(target: ReturnType<typeof position>) {
    if (target.scale !== scale) setScale(target.scale);
    viewport.scrollLeft = target.left;
    viewport.scrollTop = target.top;
  }
  /**
   * A caneta encostou: os toques em andamento eram palma e ficam ignorados até
   * levantar. Um deslocamento recente é desfeito para o traço cair onde a
   * pessoa mirou, desde que a mesma folha continue sob a ponta.
   */
  function interrupt(pen: PointerEvent) {
    if (!points.size) return;
    points.clear();
    if (performance.now() - start.at > palmUndo) return;
    const slot = slots.find((item) => item.contains(pen.target as Node));
    const moved = position();
    place(start);
    const box = slot?.getBoundingClientRect();
    if (
      box &&
      (pen.clientX < box.left ||
        pen.clientX > box.right ||
        pen.clientY < box.top ||
        pen.clientY > box.bottom)
    )
      place(moved);
    layout();
  }
  function change(value: number, from?: Point, to?: Point) {
    if (!canZoom() || !slots.length) return;
    const bounds = viewport.getBoundingClientRect();
    const center = from ?? {
      x: bounds.left + viewport.clientWidth / 2,
      y: bounds.top + viewport.clientHeight / 2,
    };
    const first = slots[0].getBoundingClientRect();
    if (!first.width || !first.height) return;
    const step =
      slots.length <= columns()
        ? first.height
        : slots[columns()].getBoundingClientRect().top - first.top;
    const index = step > 0 ? Math.floor((center.y - first.top) / step) : 0;
    const column =
      columns() === 2 &&
      slots.length > 1 &&
      center.x > (first.right + slots[1].getBoundingClientRect().left) / 2
        ? 1
        : 0;
    const slot =
      slots[
        Math.min(slots.length - 1, Math.max(0, index) * columns() + column)
      ];
    const before = slot.getBoundingClientRect();
    setScale(Math.max(50, Math.min(300, value)));
    const delta = zoomAnchor(
      before,
      slot.getBoundingClientRect(),
      center,
      to ?? center,
    );
    viewport.scrollLeft += delta.x;
    viewport.scrollTop += delta.y;
    layout();
  }
  function button(label: string, text: string, action: () => void) {
    const el = controls.ownerDocument.createElement("button");
    el.title = label;
    el.setAttribute("aria-label", label);
    el.textContent = text;
    el.onclick = action;
    controls.append(el);
    return el;
  }
  const minus = button("Diminuir zoom", "−", () =>
    change(Math.ceil(scale / 25) * 25 - 25),
  );
  const fit = button("Ajustar à largura", "100%", () => change(100));
  const plus = button("Aumentar zoom", "+", () =>
    change(Math.floor(scale / 25) * 25 + 25),
  );

  // Um contato recusado ao encostar não entra em `points` e, por isso,
  // continua ignorado até levantar, mesmo que a caneta se afaste antes.
  viewport.onpointerdown = (e) => {
    if (points.size >= 2 || e.button !== 0) return;
    if (!navigation.active() || !navigation.accepts(e)) return;
    e.preventDefault();
    if (!points.size) start = { ...position(), at: performance.now() };
    viewport.setPointerCapture(e.pointerId);
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  viewport.onpointermove = (e) => {
    if (!navigation.active()) points.clear();
    if (!points.has(e.pointerId)) return;
    const prev = gesture(points)!;
    points.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const next = gesture(points)!;
    if (prev.distance && next.distance)
      change((scale * next.distance) / prev.distance, prev.center, next.center);
    else {
      viewport.scrollLeft += prev.center.x - next.center.x;
      viewport.scrollTop += prev.center.y - next.center.y;
    }
  };
  viewport.onlostpointercapture =
    viewport.onpointerup =
    viewport.onpointercancel =
      (e) => {
        points.delete(e.pointerId);
      };
  viewport.addEventListener(
    "wheel",
    (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      e.stopPropagation();
      change(scale * Math.exp(-e.deltaY * 0.003), {
        x: e.clientX,
        y: e.clientY,
      });
    },
    { passive: false },
  );
  return { controls, interrupt };
}
