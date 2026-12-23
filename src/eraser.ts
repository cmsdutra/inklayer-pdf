import type { Entry } from "./document";
import { intersects } from "./editor";
import type { Point } from "./ink";
import { inkDiameter } from "./instruments";

/** Raio da borracha em pixels de tela. Ampliar a folha dá mais precisão. */
export const eraserRadius = 9;
/** Sobras menores que isto, em pixels, seriam apenas respingos. */
const crumb = 1.5;

/** A escolha vale para o caderno e o PDF e fica neste aparelho. */
const key = "inklayer-pdf:partial-eraser";
export function partialEraser() {
  return localStorage.getItem(key) === "true";
}
export function setPartialEraser(partial: boolean) {
  localStorage.setItem(key, String(partial));
}

function mix(a: Point, b: Point, t: number): Point {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

/** Procura em `[outside, inside]` a posição em que a folga chega a zero. */
function edge(gap: (t: number) => number, outside: number, inside: number) {
  for (let i = 0; i < 20; i++) {
    const middle = (outside + inside) / 2;
    if (gap(middle) > 0) outside = middle;
    else inside = middle;
  }
  return outside;
}

/**
 * Parte do segmento de 0 a 1 coberta pela borracha, se houver.
 *
 * A distância até o percurso da borracha, descontado o raio, é uma função
 * convexa ao longo do segmento. Por isso só existe um intervalo coberto:
 * basta achar o ponto mais próximo e procurar uma borda de cada lado.
 */
function covered(gap: (t: number) => number): [number, number] | undefined {
  let left = 0,
    right = 1;
  for (let i = 0; i < 30; i++) {
    const a = left + (right - left) / 3,
      b = right - (right - left) / 3;
    if (gap(a) <= gap(b)) right = b;
    else left = a;
  }
  const start = gap(0),
    end = gap(1);
  let nearest = (left + right) / 2;
  if (start <= 0) nearest = 0;
  else if (end <= 0) nearest = 1;
  if (gap(nearest) > 0) return;
  return [
    start <= 0 ? 0 : edge(gap, 0, nearest),
    end <= 0 ? 1 : edge(gap, 1, nearest),
  ];
}

/**
 * Retira dos pontos o trecho tocado entre duas amostras da borracha. Devolve
 * os pedaços restantes, ou `undefined` se a borracha não encostou na tinta.
 */
export function cut(
  points: readonly Point[],
  entry: Entry,
  from: Point,
  to: Point,
  box: { width: number; height: number },
): Point[][] | undefined {
  const { width, height } = box;
  const ax = from[0] * width,
    ay = from[1] * height;
  const dx = to[0] * width - ax,
    dy = to[1] * height - ay;
  const squared = dx * dx + dy * dy || 1;
  const radius = (p: Point) =>
    eraserRadius + inkDiameter(entry, width, p[2]) / 2;
  const pieces: Point[][] = [];
  let run: Point[] = [];
  let touched = false;
  function close() {
    let length = 0;
    for (let i = 1; i < run.length; i++)
      length += Math.hypot(
        (run[i][0] - run[i - 1][0]) * width,
        (run[i][1] - run[i - 1][1]) * height,
      );
    if (length >= crumb) pieces.push(run);
    run = [];
  }
  for (let i = 0; i < points.length; i++) {
    const a = points[Math.max(0, i - 1)],
      b = points[i];
    const ra = radius(a),
      rb = radius(b),
      reach = Math.max(ra, rb);
    const far =
      Math.max(a[0], b[0]) * width + reach < Math.min(ax, ax + dx) ||
      Math.min(a[0], b[0]) * width - reach > Math.max(ax, ax + dx) ||
      Math.max(a[1], b[1]) * height + reach < Math.min(ay, ay + dy) ||
      Math.min(a[1], b[1]) * height - reach > Math.max(ay, ay + dy);
    const range = far
      ? undefined
      : covered((t) => {
          const x = (a[0] + (b[0] - a[0]) * t) * width - ax,
            y = (a[1] + (b[1] - a[1]) * t) * height - ay;
          const s = Math.max(0, Math.min(1, (x * dx + y * dy) / squared));
          return Math.hypot(x - s * dx, y - s * dy) - ra - (rb - ra) * t;
        });
    if (!range) {
      run.push(b);
      continue;
    }
    touched = true;
    const [start, end] = range;
    if (start > 0) run.push(mix(a, b, start));
    close();
    if (end < 1) run.push(mix(a, b, end), b);
  }
  if (!touched) return;
  close();
  return pieces;
}

/**
 * Um gesto de borracha, do contato ao levantar da ponta.
 *
 * `erased` reúne os traços a ocultar e `pieces`, o que sobrou dos traços
 * cortados. Nada é gravado até o fim do gesto. Os grifos são sempre apagados
 * inteiros, porque o texto e os post-its dependem do seu identificador.
 */
export class EraserGesture {
  pieces: Entry[] = [];
  private count = 0;
  constructor(
    private readonly partial: boolean,
    readonly erased = new Set<string>(),
  ) {}

  /** Aplica um movimento e devolve a tinta alterada, para o redesenho. */
  move(entries: readonly Entry[], from: Point, to: Point, box: DOMRect) {
    const changed: Entry[] = [];
    const kept: Entry[] = [];
    const split = (entry: Entry) => {
      const parts = cut(entry.points, entry, from, to, box);
      if (!parts) return false;
      changed.push(entry);
      // O identificador provisório evita confundir o pedaço com o original.
      for (const points of parts)
        kept.push({ ...entry, points, strokeId: "trecho-" + ++this.count });
      return true;
    };
    for (const piece of this.pieces) if (!split(piece)) kept.push(piece);
    for (const entry of entries) {
      if (this.erased.has(entry.strokeId)) continue;
      const whole =
        !this.partial || entry.tool !== "pen" || entry.opacity !== 1;
      if (whole ? intersects(entry, from, to, box) : split(entry)) {
        if (whole) changed.push(entry);
        this.erased.add(entry.strokeId);
      }
    }
    this.pieces = kept;
    return changed;
  }
}
