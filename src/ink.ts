// Coordenadas e pressão são normalizadas para manter o traço ao mudar o zoom.
export type Point = [number, number, number];
export type Rect = [number, number, number, number];
export interface Stroke {
  // A ausência do instrumento mantém a caneta original.
  brush?: "fountain";
  medium?: "paint" | "graphite";
  // Ausente na caneta, nulo no grifo livre e literal no grifo guiado.
  text?: string | null;
  rects?: Rect[];
  selection?: [number, number, number, number];
  page: number;
  points: Point[];
  color?: string;
  width?: number;
  opacity?: number;
}
export function sample(e: PointerEvent, box: DOMRect): Point {
  const bound = (x: number) => Math.max(0, Math.min(1, x));
  return [
    bound((e.clientX - box.left) / box.width),
    bound((e.clientY - box.top) / box.height),
    e.pressure || 0.5,
  ];
}
export function validStroke(
  value: unknown,
  limit = Number.MAX_SAFE_INTEGER,
): value is Stroke {
  const s = value as Stroke;
  return (
    !!s &&
    Number.isInteger(s.page) &&
    s.page > 0 &&
    s.page <= limit &&
    Array.isArray(s.points) &&
    (s.points.length > 0 || (typeof s.text === "string" && !!s.text.trim())) &&
    s.points.every(
      (p) =>
        Array.isArray(p) &&
        p.length === 3 &&
        p.every((n) => Number.isFinite(n) && n >= 0 && n <= 1),
    )
  );
}
// Limita a memória de cada superfície. As métricas mostram a alocação em uso.
export function resolution(
  width: number,
  height: number,
  dpr: number,
  maxPixels = 2_000_000,
) {
  const scale = Math.min(dpr, Math.sqrt(maxPixels / (width * height)));
  return [Math.floor(width * scale), Math.floor(height * scale)];
}
export function percentile(values: number[], fraction: number) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(values.length * fraction) - 1]?.toFixed(1) ?? "—";
}

// Variação suave dentro da faixa observada em canetas ativas.
// A espessura é relativa à página para manter a proporção no zoom.
export function lineWidth(width: number, pressure: number, base = 0.0015) {
  return Math.max(1, width * base * (1 + (0.004 / 0.0015) * pressure));
}
