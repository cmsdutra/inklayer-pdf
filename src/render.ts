import { lineWidth, type Point, type Stroke } from "./ink";

// A página e o recorte usam a mesma escala. No recorte, a origem da página
// fica deslocada e o próprio canvas limita o desenho à região exportada.
export function drawSegment(
  ctx: CanvasRenderingContext2D,
  a: Point,
  b: Point,
  style: Stroke,
  width: number,
  height: number,
) {
  ctx.lineCap = "round";
  ctx.strokeStyle = style.color ?? "#2255d5";
  ctx.lineWidth = lineWidth(width, (a[2] + b[2]) / 2, style.width);
  ctx.beginPath();
  ctx.moveTo(a[0] * width, a[1] * height);
  ctx.lineTo(b[0] * width, b[1] * height);
  ctx.stroke();
}

export function drawStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  width: number,
  height: number,
) {
  const { points, opacity = 1 } = stroke;
  if (stroke.rects?.length) {
    ctx.save();
    ctx.globalCompositeOperation = "multiply";
    ctx.globalAlpha = opacity;
    ctx.fillStyle = stroke.color ?? "#ffde00";
    ctx.beginPath();
    for (const [x, y, w, h] of stroke.rects)
      ctx.rect(x * width, y * height, w * width, h * height);
    ctx.fill();
    ctx.restore();
    return;
  }
  if (!points.length) return;
  if (opacity === 1) {
    points.forEach((b, i) =>
      drawSegment(ctx, points[Math.max(0, i - 1)], b, stroke, width, height),
    );
    return;
  }
  // Uma única aplicação de alfa por gesto evita manchas nas junções e
  // quando a caneta volta sobre a mesma linha sem sair da página.
  ctx.save();
  if (stroke.text === null) ctx.globalCompositeOperation = "multiply";
  ctx.globalAlpha = opacity;
  ctx.strokeStyle = stroke.color ?? "#ffde00";
  ctx.lineWidth = Math.max(1, width * (stroke.width ?? 0.025));
  ctx.lineCap = ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(points[0][0] * width, points[0][1] * height);
  for (const [x, y] of points) ctx.lineTo(x * width, y * height);
  ctx.stroke();
  ctx.restore();
}

// O destino tem as dimensões do recorte em pixels do bitmap original.
// Recebe apenas os traços ativos da página, sem depender do DOM do leitor.
export function composeCrop(
  ctx: CanvasRenderingContext2D,
  page: HTMLCanvasElement,
  strokes: readonly Stroke[],
  left: number,
  top: number,
) {
  ctx.save();
  ctx.translate(-left, -top);
  ctx.drawImage(page, 0, 0);
  for (const stroke of strokes)
    drawStroke(ctx, stroke, page.width, page.height);
  ctx.restore();
}
