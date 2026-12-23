import { pdfLink } from "./citation";
import type { Rect } from "./ink";

/**
 * Recorte de área: geometria, nome do arquivo e Markdown.
 *
 * Este módulo não conhece o DOM nem o Obsidian. A área é guardada como
 * `[x, y, largura, altura]` normalizados de 0 a 1 em relação à página, o
 * mesmo sistema dos traços (`ink.ts`). Assim o recorte independe do zoom e
 * da rotação: o PDF.js desenha a página já girada, e a tinta é amostrada
 * sobre a mesma caixa.
 */

/** Menor lado aceito para o recorte, em pixels do bitmap da página. */
export const minimumCropSide = 8;

const bound = (value: number) => Math.max(0, Math.min(1, value));

/**
 * Retângulo entre dois cantos quaisquer do arrasto, limitado à página.
 * O usuário pode arrastar em qualquer direção.
 */
export function cropRegion(
  from: readonly [number, number],
  to: readonly [number, number],
): Rect {
  const [ax, ay] = [bound(from[0]), bound(from[1])];
  const [bx, by] = [bound(to[0]), bound(to[1])];
  return [
    Math.min(ax, bx),
    Math.min(ay, by),
    Math.abs(bx - ax),
    Math.abs(by - ay),
  ];
}

/**
 * Converte a área normalizada em pixels inteiros do bitmap da página.
 * As bordas são arredondadas para fora, para não cortar o traço que toca
 * o limite, e depois limitadas ao bitmap. Retorna `undefined` se algum lado
 * ficar menor que `minimumCropSide`, como num toque sem arrasto.
 */
export function cropPixels(region: Rect, width: number, height: number) {
  const [x, y, w, h] = region;
  // A tolerância evita que o ruído de ponto flutuante (0,2 + 0,4 vira
  // 0,6000000000000001) acrescente uma linha inteira de pixels.
  const out = (v: number, round: (n: number) => number, sign: number) =>
    round(v + sign * 1e-6);
  const left = Math.max(0, out(x * width, Math.floor, 1));
  const top = Math.max(0, out(y * height, Math.floor, 1));
  const right = Math.min(width, out((x + w) * width, Math.ceil, -1));
  const bottom = Math.min(height, out((y + h) * height, Math.ceil, -1));
  if (right - left < minimumCropSide || bottom - top < minimumCropSide) return;
  return { left, top, width: right - left, height: bottom - top };
}

/**
 * Nome do PNG: `<nome do PDF> p<página> <AAAAMMDD-HHMMSS>.png`.
 * Os caracteres que quebram links wiki (`[ ] # ^ |`) ou caminhos são
 * trocados por hífen, para que `![[...]]` funcione em qualquer cofre.
 * O horário local evita colisões entre recortes da mesma página; colisões
 * restantes são resolvidas pelo próprio Obsidian ao reservar o caminho.
 */
export function cropFileName(pdfPath: string, page: number, date: Date) {
  const base = (pdfPath.split("/").pop() ?? pdfPath)
    .replace(/\.pdf$/i, "")
    .replace(/[\\/:*?"<>|#^[\]]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp =
    date.getFullYear() +
    two(date.getMonth() + 1) +
    two(date.getDate()) +
    "-" +
    two(date.getHours()) +
    two(date.getMinutes()) +
    two(date.getSeconds());
  return (base || "PDF") + " p" + page + " " + stamp + ".png";
}

/**
 * Imagem incorporada seguida do link para a página de origem, no mesmo
 * formato de fonte das citações (`\- [[...|p. N]]`).
 */
export function cropMarkdown(imagePath: string, pdfPath: string, page: number) {
  return "![[" + imagePath + "]]\n\\- " + pdfLink(pdfPath, page);
}
