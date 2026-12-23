import type { Point, Stroke } from "./ink";

import { inkDiameter } from "./instruments";
import { graphite, graphiteLayers, graphiteTone } from "./graphite";

/** O contorno usa pixels do canvas. Os pontos originais permanecem
 * normalizados para recalcular a forma a cada mudança de zoom. */
type Tip = { x: number; y: number; radius: number; pressure: number };

function tip(point: Point, width: number, height: number, stroke: Stroke): Tip {
  return {
    x: point[0] * width,
    y: point[1] * height,
    radius: inkDiameter(stroke, width, point[2]) / 2,
    pressure: point[2],
  };
}

function mix(a: Tip, b: Tip, t: number): Tip {
  return {
    x: a.x + (b.x - a.x) * t,
    y: a.y + (b.y - a.y) * t,
    radius: a.radius + (b.radius - a.radius) * t,
    pressure: a.pressure + (b.pressure - a.pressure) * t,
  };
}

function distance(a: Tip, b: Tip) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Arredonda apenas a vizinhança de cada amostra. A distância limitada
 * evita cortar laços ou deslocar demais a tinta em movimentos rápidos. */
function smooth(tips: Tip[], width: number) {
  const path = [tips[0]];
  for (let i = 1; i < tips.length - 1; i++) {
    const center = tips[i];
    const edge = (neighbor: Tip) =>
      mix(
        center,
        neighbor,
        Math.min(0.5, (width * 0.003) / (distance(center, neighbor) || 1)),
      );
    const a = edge(tips[i - 1]);
    const b = edge(tips[i + 1]);
    path.push(a);
    // Bézier quadrática com o raio interpolado junto com a posição.
    const steps = distance(a, center) + distance(center, b) > 4 ? 4 : 2;
    for (let j = 1; j < steps; j++) {
      const t = j / steps;
      path.push(mix(mix(a, center, t), mix(center, b, t), t));
    }
    path.push(b);
  }
  path.push(tips[tips.length - 1]);
  return path;
}

/** A ponta ocupa uma distância da folha, independente da taxa de eventos.
 * Mesmo um risco feito com duas amostras mantém o corpo central. */
function taper(path: Tip[], width: number, paint: boolean) {
  const length = width * (paint ? 0.016 : 0.007);
  const result: Tip[] = [];
  let traveled = 0;
  const distances = path.map((point, i) => {
    if (i) traveled += distance(path[i - 1], point);
    return traveled;
  });
  if (traveled < width * 0.002) return path;
  const ramp = Math.min(length, traveled / 3);
  for (let i = 0; i < path.length; i++) {
    const d = distances[i];
    if (i) {
      const prev = distances[i - 1];
      for (const boundary of [ramp, traveled - ramp]) {
        if (prev < boundary && boundary < d)
          result.push(
            mix(path[i - 1], path[i], (boundary - prev) / (d - prev)),
          );
      }
    }
    const point = path[i];
    const factor = Math.min(
      1,
      paint ? 1 : 0.35 + (0.65 * d) / ramp,
      paint
        ? 0.05 + (0.95 * (traveled - d)) / ramp
        : 0.16 + (0.84 * (traveled - d)) / ramp,
    );
    result.push({ ...point, radius: Math.max(0.3, point.radius * factor) });
  }
  return result;
}

/** Percorre as duas bordas em sentidos opostos. O preenchimento único
 * evita a sobreposição de centenas de círculos nas curvas mais densas. */
function fill(
  ctx: CanvasRenderingContext2D,
  path: Tip[],
  color?: string | CanvasPattern,
) {
  ctx.fillStyle = color ?? "#2255d5";
  ctx.beginPath();
  const last = path.length - 1;
  function border(start: number, end: number, step: number) {
    let angle: number | undefined;
    for (let i = start; i !== end; i += step) {
      const a = path[i];
      const b = path[i + step];
      const dx = b.x - a.x,
        dy = b.y - a.y;
      if (!dx && !dy) continue;
      const next = Math.atan2(dy, dx) - Math.PI / 2;
      // Arredonda só o lado externo da curva. A borda interna se cruza
      // naturalmente e o preenchimento pelo número de voltas cobre a junção.
      if (angle !== undefined && Math.sin(next - angle) > 0.15)
        ctx.arc(a.x, a.y, a.radius, angle, next);
      const nx = Math.cos(next),
        ny = Math.sin(next);
      ctx.lineTo(a.x + nx * a.radius, a.y + ny * a.radius);
      ctx.lineTo(b.x + nx * b.radius, b.y + ny * b.radius);
      angle = next;
    }
    const tip = path[end];
    if (angle === undefined) ctx.arc(tip.x, tip.y, tip.radius, 0, 2 * Math.PI);
    else ctx.arc(tip.x, tip.y, tip.radius, angle, angle + Math.PI);
  }
  border(0, last, 1);
  if (last) border(last, 0, -1);
  ctx.closePath();
  ctx.fill();
}

/** A pressão acrescenta camadas translúcidas do mesmo grão. Preencher cada
 * camada de uma vez evita escurecer os laços e as junções do próprio traço. */
function shade(
  ctx: CanvasRenderingContext2D,
  path: Tip[],
  grain: string | CanvasPattern,
) {
  ctx.save();
  for (const { alpha, reach } of graphiteLayers) {
    if (!path.some((item) => reach(item.pressure) > 0)) continue;
    ctx.globalAlpha = alpha;
    fill(
      ctx,
      path.map((item) => ({
        ...item,
        radius: item.radius * reach(item.pressure),
      })),
      grain,
    );
  }
  ctx.restore();
}

function channels(color: string) {
  const rgb = parseInt(color.slice(1), 16);
  return [rgb >> 16, (rgb >> 8) & 255, rgb & 255];
}

/** Mistura a cor do traço com a do papel conforme a pressão. */
function onPaper(color: string, paper: string, pressure: number) {
  const tone = graphiteTone(pressure);
  const base = channels(paper);
  const mixed = channels(color).map((channel, i) =>
    Math.round(base[i] + (channel - base[i]) * tone),
  );
  return `rgb(${mixed.join(", ")})`;
}

/** Segmentos translúcidos escureceriam a cada emenda. A prévia usa o tom
 * equivalente já opaco e entra por baixo da tinta existente, sem cobri-la.
 * Ao levantar a caneta, o traço definitivo substitui essa aproximação. */
function previewShade(
  ctx: CanvasRenderingContext2D,
  path: Tip[],
  color = "#2255d5",
  paper: string,
) {
  ctx.save();
  ctx.globalCompositeOperation = "destination-over";
  fill(ctx, path, onPaper(color, paper, path[path.length - 1].pressure));
  ctx.restore();
}

function deposit(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  width: number,
  height: number,
  points: Point[],
  /** Cor do papel sob a prévia. Ausente no traço definitivo. */
  paper?: string,
) {
  const tips = points.map((point) => tip(point, width, height, stroke));
  if (!tips.length) return;
  const preview = paper !== undefined;
  const path = preview || tips.length === 1 ? tips : smooth(tips, width);
  if (stroke.medium === "graphite") {
    if (preview) previewShade(ctx, path, stroke.color, paper);
    else shade(ctx, path, graphite(ctx, width, height, stroke.color));
    return;
  }
  fill(
    ctx,
    preview || tips.length === 1
      ? path
      : taper(path, width, stroke.medium === "paint"),
    stroke.color,
  );
}

/** Durante o gesto só o segmento novo precisa ser desenhado. */
export function previewNib(
  ctx: CanvasRenderingContext2D,
  a: Point,
  b: Point,
  stroke: Stroke,
  width: number,
  height: number,
  paper = "#ffffff",
) {
  deposit(ctx, stroke, width, height, [a, b], paper);
}

export function drawNib(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  width: number,
  height: number,
) {
  deposit(ctx, stroke, width, height, stroke.points);
}
