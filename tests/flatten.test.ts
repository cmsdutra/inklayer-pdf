import { it, expect, vi } from "vitest";
import {
  PDFDocument,
  degrees,
  pushGraphicsState,
  setFillingRgbColor,
  concatTransformationMatrix,
} from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { flattenPdf, annotatedPath, rgb } from "../src/flatten";
import { exportAnnotatedCopy, copyMessage } from "../src/annotated-copy";
import type { Stroke } from "../src/ink";

/**
 * Páginas de prova: as quatro rotações, uma CropBox deslocada e uma página
 * que termina com a matriz e a cor alteradas, sem `Q`. A página 6 não existe
 * no teste de itens fora do PDF.
 */
async function samplePdf() {
  const doc = await PDFDocument.create();
  for (const angle of [0, 90, 180, 270]) {
    const page = doc.addPage([200, 300]);
    page.setRotation(degrees(angle));
  }
  const cropped = doc.addPage([400, 500]);
  cropped.setCropBox(50, 80, 200, 300);
  const messy = doc.addPage([200, 300]);
  // Conteúdo "mal-educado": deixa a matriz deslocada e a cor vermelha.
  messy.pushOperators(
    pushGraphicsState(),
    pushGraphicsState(),
    concatTransformationMatrix(1, 0, 0, 1, 60, 40),
    setFillingRgbColor(1, 0, 0),
  );
  return doc.save();
}

/** Traço grosso, grifo guiado e marca-texto livre em cada página. */
function inkFor(page: number): Stroke[] {
  return [
    {
      page,
      points: [
        [0.2, 0.25, 0.5],
        [0.6, 0.25, 0.5],
      ],
      color: "#2255d5",
      width: 0.02,
      opacity: 1,
    },
    {
      page,
      points: [],
      text: "trecho",
      rects: [[0.1, 0.6, 0.3, 0.1]],
      color: "#ffde00",
      opacity: 0.35,
    },
    {
      page,
      points: [
        [0.6, 0.8, 0.5],
        [0.9, 0.8, 0.5],
      ],
      text: null,
      color: "#00805e",
      width: 0.05,
      opacity: 0.35,
    },
  ];
}

/** Renderiza a página com o PDF.js, o mesmo leitor do Obsidian. */
async function render(bytes: Uint8Array, number: number, scale: number) {
  const task = getDocument({ data: bytes.slice(), verbosity: 0 });
  const pdf = await task.promise;
  const page = await pdf.getPage(number);
  const viewport = page.getViewport({ scale });
  const factory = pdf.canvasFactory as {
    create(
      w: number,
      h: number,
    ): {
      canvas: { width: number; height: number };
      context: CanvasRenderingContext2D;
    };
  };
  const { canvas, context } = factory.create(
    Math.round(viewport.width),
    Math.round(viewport.height),
  );
  await page.render({
    canvas: canvas as unknown as HTMLCanvasElement,
    canvasContext: context,
    viewport,
  }).promise;
  const pixel = (u: number, v: number) => {
    const x = Math.min(canvas.width - 1, Math.floor(u * canvas.width));
    const y = Math.min(canvas.height - 1, Math.floor(v * canvas.height));
    return [...context.getImageData(x, y, 1, 1).data.slice(0, 3)];
  };
  await task.destroy();
  return { pixel, width: canvas.width, height: canvas.height };
}

const isBlue = ([r, g, b]: number[]) => b > 150 && r < 90 && g < 120;
const isWhite = ([r, g, b]: number[]) => r > 245 && g > 245 && b > 245;
// Amarelo a 35% multiplicado sobre o branco: azul reduzido, resto claro.
const isYellowTint = ([r, g, b]: number[]) =>
  r > 235 && g > 225 && b < 200 && b > 130;
const isGreenTint = ([r, g, b]: number[]) => g > r + 40 && b < 230 && g > 150;

it("alinha a tinta com o leitor nas quatro rotações, na CropBox e após conteúdo sem Q", async () => {
  const original = await samplePdf();
  const copy = new Uint8Array(original);
  const strokes = [1, 2, 3, 4, 5, 6].flatMap(inkFor);
  const result = await flattenPdf(original, strokes);
  expect(result).toMatchObject({ pages: 6, strokes: 18, skipped: 0 });
  // O original não foi tocado.
  expect(original).toEqual(copy);
  for (const scale of [0.5, 1, 2.5])
    for (const page of [1, 2, 3, 4, 5, 6]) {
      const { pixel } = await render(result.bytes, page, scale);
      const where = "página " + page + " a " + scale * 100 + "%";
      expect(isBlue(pixel(0.4, 0.25)), where).toBe(true);
      expect(isBlue(pixel(0.21, 0.25)), where).toBe(true);
      expect(isYellowTint(pixel(0.25, 0.65)), where).toBe(true);
      expect(isGreenTint(pixel(0.75, 0.8)), where).toBe(true);
      // Fora da tinta, a página continua branca.
      expect(isWhite(pixel(0.4, 0.4)), where).toBe(true);
      expect(isWhite(pixel(0.25, 0.75)), where).toBe(true);
      expect(isWhite(pixel(0.75, 0.9)), where).toBe(true);
    }
}, 30_000);

it("respeita as bordas do traço com erro menor que 0,5 px", async () => {
  const doc = await PDFDocument.create();
  for (const angle of [0, 90])
    doc.addPage([200, 300]).setRotation(degrees(angle));
  const original = await doc.save();
  // Retângulo de grifo opaco com bordas em posições conhecidas.
  const strokes = [1, 2].map((page): Stroke => ({
    page,
    points: [],
    text: "x",
    rects: [[0.25, 0.4, 0.5, 0.2]],
    color: "#000000",
    opacity: 1,
  }));
  const { bytes } = await flattenPdf(original, strokes);
  for (const page of [1, 2])
    for (const scale of [0.5, 1, 2.5]) {
      const { pixel, width, height } = await render(bytes, page, scale);
      // Um pixel inteiro para dentro de cada borda é preto; para fora, branco.
      const inside = (x: number, y: number) => pixel(x / width, y / height);
      const left = 0.25 * width;
      const right = 0.75 * width;
      const top = 0.4 * height;
      const bottom = 0.6 * height;
      const midY = (top + bottom) / 2;
      const midX = (left + right) / 2;
      const where = "página " + page + " a " + scale * 100 + "%";
      expect(inside(left + 0.5, midY)[0], where).toBeLessThan(80);
      expect(inside(left - 1.5, midY)[0], where).toBeGreaterThan(200);
      expect(inside(right - 1.5, midY)[0], where).toBeLessThan(80);
      expect(inside(right + 0.5, midY)[0], where).toBeGreaterThan(200);
      expect(inside(midX, top + 0.5)[0], where).toBeLessThan(80);
      expect(inside(midX, top - 1.5)[0], where).toBeGreaterThan(200);
      expect(inside(midX, bottom - 1.5)[0], where).toBeLessThan(80);
      expect(inside(midX, bottom + 0.5)[0], where).toBeGreaterThan(200);
    }
}, 30_000);

it("deixa de fora a tinta de páginas inexistentes e recusa PDF protegido", async () => {
  const doc = await PDFDocument.create();
  doc.addPage([200, 300]);
  const plain = await doc.save();
  const result = await flattenPdf(plain, [...inkFor(1), ...inkFor(9)]);
  expect(result).toMatchObject({ pages: 1, strokes: 3, skipped: 3 });

  // Marca o trailer como criptografado, como faria um PDF com senha.
  doc.context.trailerInfo.Encrypt = doc.context.obj({ Filter: "Standard" });
  const locked = await doc.save();
  const notify = vi.fn();
  const report = await exportAnnotatedCopy(
    "Livro.pdf",
    inkFor(1),
    {
      read: async () => locked.slice().buffer,
      exists: () => false,
      write: vi.fn(),
    },
    notify,
  );
  expect(report).toBeUndefined();
  expect(notify).toHaveBeenLastCalledWith(
    expect.stringContaining("protegido por senha"),
  );
});

it("grava ao lado do original sem sobrescrever e confere o original", async () => {
  const original = await samplePdf();
  const files = new Map<string, ArrayBuffer>([
    ["Apostilas/Fluxo.pdf", original.slice().buffer],
    ["Apostilas/Fluxo-anotado.pdf", new ArrayBuffer(1)],
  ]);
  const io = {
    read: async (path: string) => files.get(path)!.slice(0),
    exists: (path: string) => files.has(path),
    write: async (path: string, data: ArrayBuffer) => {
      if (files.has(path)) throw Error("sobrescreveria " + path);
      files.set(path, data);
      return path;
    },
  };
  const notify = vi.fn();
  const report = await exportAnnotatedCopy(
    "Apostilas/Fluxo.pdf",
    inkFor(2),
    io,
    notify,
  );
  expect(report).toEqual({
    path: "Apostilas/Fluxo-anotado 2.pdf",
    pages: 1,
    strokes: 3,
    skipped: 0,
    originalIntact: true,
  });
  expect(new Uint8Array(files.get("Apostilas/Fluxo.pdf")!)).toEqual(original);
  const saved = await PDFDocument.load(files.get(report!.path)!);
  expect(saved.getPageCount()).toBe(6);
  expect(copyMessage(report!)).toContain("Original conferido: inalterado.");

  // Sem tinta, nada é gerado.
  expect(await exportAnnotatedCopy("Apostilas/Fluxo.pdf", [], io, notify)).toBe(
    undefined,
  );
  expect(notify).toHaveBeenLastCalledWith(
    "Este PDF ainda não tem tinta para incorporar.",
  );

  // Se a sincronização trocar o original no meio, o aviso pede conferência.
  let reads = 0;
  const changing = {
    ...io,
    read: async (path: string) =>
      reads++ === 0 ? files.get(path)!.slice(0) : new ArrayBuffer(3),
  };
  const changed = await exportAnnotatedCopy(
    "Apostilas/Fluxo.pdf",
    inkFor(1),
    changing,
    notify,
  );
  expect(changed?.originalIntact).toBe(false);
  expect(copyMessage(changed!)).toContain("o original mudou");
});

it("nomeia a cópia e converte cores", () => {
  const taken = new Set(["a/B.pdf", "a/B-anotado.pdf", "a/B-anotado 2.pdf"]);
  expect(annotatedPath("a/B.pdf", (p) => taken.has(p))).toBe(
    "a/B-anotado 3.pdf",
  );
  expect(annotatedPath("C.PDF", () => false)).toBe("C-anotado.pdf");
  expect(rgb("#ff0080", "#000000")).toEqual([1, 0, 128 / 255]);
  expect(rgb("azul", "#000000")).toEqual([0, 0, 0]);
});
