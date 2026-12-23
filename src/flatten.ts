/**
 * Cópia do PDF com a tinta incorporada.
 *
 * Gera um PDF novo em que traços e grifos fazem parte do conteúdo das
 * páginas, legível em qualquer leitor sem o plugin. O original nunca é
 * gravado: este módulo só recebe os bytes e devolve outros.
 *
 * Decisões:
 * - O desenho repete as regras de `render.ts`, que valem na tela e no
 *   recorte: caneta com largura pela pressão em cada segmento, marca-texto
 *   com uma única transparência por gesto e grifos guiados e livres em modo
 *   multiplicar, para o texto continuar legível por baixo.
 * - O conteúdo original de cada página anotada é isolado entre `q` e `Q`
 *   (`translateContent(0, 0)`), porque alguns PDFs terminam a página com a
 *   matriz ou as cores alteradas. Sem isso, a tinta sairia deslocada.
 * - A conversão de coordenadas fica em `pdf-geometry.ts`.
 * - Sem fluxos de objetos (`useObjectStreams: false`): a cópia continua
 *   legível em leitores antigos que só entendem PDF 1.4.
 * - Post-its não entram: são notas do leitor, já exportadas para Markdown.
 *
 * O pdf-lib é grande. O plugin importa este módulo sob demanda, para que ele
 * só seja avaliado quando o comando for usado.
 */
import {
  LineCapStyle,
  LineJoinStyle,
  PDFDocument,
  PDFName,
  PDFNumber,
  type PDFOperator,
  type PDFPage,
  fill,
  lineTo,
  moveTo,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
  setFillingRgbColor,
  setGraphicsState,
  setLineCap,
  setLineJoin,
  setLineWidth,
  setStrokingRgbColor,
  stroke as strokePath,
} from "pdf-lib";
import { lineWidth, type Stroke } from "./ink";
import {
  pageFrame,
  rectToPdf,
  visibleBox,
  type PageFrame,
} from "./pdf-geometry";

/** O PDF está protegido por senha ou criptografado e não pode ser copiado. */
export class ProtectedPdfError extends Error {}

export interface FlattenResult {
  bytes: Uint8Array;
  /** Páginas que receberam tinta. */
  pages: number;
  /** Traços e grifos desenhados. */
  strokes: number;
  /** Itens de páginas que não existem no PDF, deixados de fora. */
  skipped: number;
}

/** Espessura mínima, em pontos, para um traço fino continuar visível. */
const minimumWidth = 0.25;

/** `#rrggbb` para componentes de 0 a 1. Cores inválidas usam o padrão. */
export function rgb(hex: string | undefined, fallback: string) {
  const value = /^#[0-9a-f]{6}$/i.test(hex ?? "") ? hex! : fallback;
  return [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
}

/** Duas casas decimais bastam (0,01 pt) e encurtam o conteúdo da página. */
const round = (n: number) => Math.round(n * 100) / 100;

/**
 * Estados gráficos (transparência e modo de mistura) reaproveitados dentro
 * de uma página, para não repetir um dicionário a cada grifo.
 */
class States {
  private names = new Map<string, PDFName>();
  constructor(private page: PDFPage) {}
  get(alpha: number, multiply: boolean) {
    const key = alpha + (multiply ? "m" : "n");
    let name = this.names.get(key);
    if (!name) {
      const dict = this.page.doc.context.obj({
        Type: "ExtGState",
        ca: PDFNumber.of(alpha),
        CA: PDFNumber.of(alpha),
        ...(multiply ? { BM: "Multiply" } : {}),
      });
      name = this.page.node.newExtGState("GS", dict);
      this.names.set(key, name);
    }
    return name;
  }
}

/** Operadores de um traço ou grifo, nas regras de `drawStroke`. */
export function strokeOperators(
  stroke: Stroke,
  frame: PageFrame,
  states: { get(alpha: number, multiply: boolean): PDFName },
): PDFOperator[] {
  const { points, opacity = 1 } = stroke;
  const point = (u: number, v: number): [number, number] => {
    const [x, y] = frame.toPdf(u, v);
    return [round(x), round(y)];
  };
  if (stroke.rects?.length) {
    const ops = [
      pushGraphicsState(),
      setGraphicsState(states.get(opacity, true)),
      setFillingRgbColor(...rgb(stroke.color, "#ffde00")),
    ];
    for (const rect of stroke.rects) {
      const r = rectToPdf(frame, rect);
      ops.push(
        rectangle(round(r.x), round(r.y), round(r.width), round(r.height)),
      );
    }
    ops.push(fill(), popGraphicsState());
    return ops;
  }
  if (!points.length) return [];
  if (opacity === 1) {
    // Um segmento por par de pontos, cada um com a largura da sua pressão,
    // como na tela. O primeiro ponto vira um pingo redondo.
    const ops = [
      pushGraphicsState(),
      setStrokingRgbColor(...rgb(stroke.color, "#2255d5")),
      setLineCap(LineCapStyle.Round),
    ];
    points.forEach((b, i) => {
      const a = points[Math.max(0, i - 1)];
      const width = lineWidth(frame.width, (a[2] + b[2]) / 2, stroke.width);
      ops.push(
        setLineWidth(round(Math.max(minimumWidth, width))),
        moveTo(...point(a[0], a[1])),
        lineTo(...point(b[0], b[1])),
        strokePath(),
      );
    });
    ops.push(popGraphicsState());
    return ops;
  }
  // Marca-texto: um único caminho com uma única transparência, para não
  // escurecer as junções nem os trechos em que a caneta volta.
  const ops = [
    pushGraphicsState(),
    setGraphicsState(states.get(opacity, stroke.text === null)),
    setStrokingRgbColor(...rgb(stroke.color, "#ffde00")),
    setLineWidth(
      round(Math.max(minimumWidth, frame.width * (stroke.width ?? 0.025))),
    ),
    setLineCap(LineCapStyle.Round),
    setLineJoin(LineJoinStyle.Round),
    moveTo(...point(points[0][0], points[0][1])),
  ];
  for (const [u, v] of points) ops.push(lineTo(...point(u, v)));
  ops.push(strokePath(), popGraphicsState());
  return ops;
}

/** Área visível e rotação da página, lidas como o PDF.js as lê. */
function frameOf(page: PDFPage) {
  const box = (r: { x: number; y: number; width: number; height: number }) =>
    [r.x, r.y, r.x + r.width, r.y + r.height] as const;
  const media = box(page.getMediaBox());
  const hasCrop = !!page.node.CropBox();
  const visible = visibleBox(
    media,
    hasCrop ? box(page.getCropBox()) : undefined,
  );
  return pageFrame(visible, page.getRotation().angle);
}

/**
 * Desenha os traços ativos nas páginas de uma cópia de `original`.
 * Lança `ProtectedPdfError` para PDFs criptografados.
 */
export async function flattenPdf(
  original: ArrayBuffer | Uint8Array,
  strokes: readonly Stroke[],
): Promise<FlattenResult> {
  // Copiar os bytes: o pdf-lib lê a entrada sem alterá-la, mas a cópia
  // garante que nada aqui toque no buffer do arquivo original.
  const input = new Uint8Array(original).slice();
  // Carregar mesmo se criptografado e conferir `isEncrypted`: o pdf-lib é
  // compilado para ES5, e `instanceof` não reconhece a classe do erro dele.
  // Escrever num PDF criptografado geraria uma cópia ilegível.
  const doc = await PDFDocument.load(input, {
    updateMetadata: false,
    ignoreEncryption: true,
  });
  if (doc.isEncrypted)
    throw new ProtectedPdfError("PDF protegido por senha ou criptografado.");
  const pages = doc.getPages();
  const byPage = new Map<number, Stroke[]>();
  let skipped = 0;
  for (const stroke of strokes) {
    if (stroke.page > pages.length) {
      skipped++;
      continue;
    }
    const list = byPage.get(stroke.page) ?? [];
    list.push(stroke);
    byPage.set(stroke.page, list);
  }
  let drawn = 0;
  for (const [number, list] of byPage) {
    const page = pages[number - 1];
    const frame = frameOf(page);
    const states = new States(page);
    const ops = list.flatMap((stroke) =>
      strokeOperators(stroke, frame, states),
    );
    if (!ops.length) continue;
    page.translateContent(0, 0);
    page.pushOperators(...ops);
    drawn += list.length;
  }
  const bytes = await doc.save({ useObjectStreams: false });
  return { bytes, pages: byPage.size, strokes: drawn, skipped };
}

/**
 * Caminho livre para a cópia, ao lado do original:
 * `Livro.pdf` → `Livro-anotado.pdf`, `Livro-anotado 2.pdf`...
 * Nunca devolve um caminho existente, para não sobrescrever nada.
 */
export function annotatedPath(pdfPath: string, exists: (p: string) => boolean) {
  const base = pdfPath.replace(/\.pdf$/i, "") + "-anotado";
  let candidate = base + ".pdf";
  for (let i = 2; exists(candidate); i++) candidate = base + " " + i + ".pdf";
  return candidate;
}
