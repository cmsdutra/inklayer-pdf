import { lineWidth, type Stroke } from "./ink";

/** Estilo gravado em cada traço. A Caneta não grava campo nenhum; `brush`
 * indica a Tinteiro e `medium`, os materiais Pincel e Lápis. */
export const instruments = [
  { name: "Caneta", icon: "pen", style: {} },
  { name: "Tinteiro", icon: "pen-tool", style: { brush: "fountain" } },
  { name: "Pincel", icon: "brush", style: { medium: "paint" } },
  { name: "Lápis", icon: "pencil", style: { medium: "graphite" } },
] as const;

export function instrument(name: string) {
  return instruments.find((item) => item.name === name);
}

/** O mesmo diâmetro orienta o desenho, os limites de repintura e a borracha. */
export function inkDiameter(stroke: Stroke, width: number, pressure: number) {
  const scale = width * (stroke.width ?? 0.0015);
  if (stroke.medium === "paint")
    return Math.max(0.8, scale * (0.65 + 7.6 * pressure ** 1.2));
  if (stroke.medium === "graphite")
    // No lápis a pressão escurece o traço. A largura muda pouco.
    return Math.max(1, scale * (1.2 + 0.6 * pressure));
  if (stroke.brush === "fountain")
    return Math.max(0.8, scale * (0.52 + 4.4 * pressure ** 1.4));
  return lineWidth(width, pressure, stroke.width);
}
