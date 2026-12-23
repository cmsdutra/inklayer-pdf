import { Canvas, createCanvas } from "@napi-rs/canvas";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { type Stroke } from "../src/ink";
import { pagePainter } from "../src/notebook-paint";
import { inkDiameter } from "../src/instruments";
import { createEntry } from "../src/document";
import { newNotebook, readNotebook } from "../src/notebook";
import { graphite } from "../src/graphite";
import { previewNib } from "../src/nib";

beforeEach(() => {
  vi.stubGlobal("OffscreenCanvas", Canvas);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function sheet(width = 1200) {
  const ctx = createCanvas(width, 100).getContext(
    "2d",
  ) as unknown as CanvasRenderingContext2D;
  const painter = pagePainter(ctx, width, 100);
  function density(x: number) {
    const data = ctx.getImageData(x, 0, 1, 100).data;
    let total = 0;
    for (let i = 3; i < data.length; i += 4) total += data[i] / 255;
    return total;
  }
  return {
    ctx,
    painter,
    density,
    pixels: () => ctx.getImageData(0, 0, width, 100).data,
  };
}

const stroke: Stroke = {
  page: 1,
  width: 0.003,
  color: "#393647",
  points: [
    [0.1, 0.5, 0.8],
    [0.9, 0.5, 0.8],
  ],
};

it("o pincel tem corpo mais largo que a tinteiro, início cheio e ponta longa", () => {
  const brush = sheet(),
    fountain = sheet();
  brush.painter.draw({ ...stroke, medium: "paint" });
  fountain.painter.draw({ ...stroke, brush: "fountain" });
  expect(brush.density(120)).toBeCloseTo(brush.density(600), 0);
  expect(brush.density(600)).toBeGreaterThan(fountain.density(600));
  expect(brush.density(1079)).toBeLessThan(brush.density(1068));
  expect(brush.density(1068)).toBeLessThan(brush.density(600));
});

it("o lápis varia a densidade com a pressão e conserva o grão ao reabrir", () => {
  const first = sheet(),
    second = sheet();
  const book = newNotebook();
  const pencil = createEntry(
    {
      ...stroke,
      medium: "graphite",
      points: [
        [0.1, 0.5, 0.1],
        [0.9, 0.5, 1],
      ],
    },
    "teste",
  );
  book.pages[0].strokes.push(pencil);
  first.painter.draw(pencil);
  const grain = new Set(
    Array.from(
      { length: 80 },
      (_, i) => first.ctx.getImageData(600 + i, 50, 1, 1).data[3],
    ),
  );
  expect(grain.size).toBeGreaterThan(15);
  const mean = (x: number) =>
    Array.from({ length: 60 }, (_, i) => first.density(x + i)).reduce(
      (a, b) => a + b,
    ) / 60;
  expect(mean(950)).toBeGreaterThan(mean(160));
  second.painter.paint(readNotebook(JSON.stringify(book)).pages[0].strokes);
  const pixels = first.pixels();
  expect(second.pixels().every((n, i) => n === pixels[i])).toBe(true);
});

it("o lápis escurece com a pressão sem falhas nem grande mudança de largura", () => {
  const tones = [0.1, 0.25, 0.43].map((pressure) => {
    const { painter, ctx } = sheet();
    painter.draw({
      ...stroke,
      medium: "graphite",
      points: [
        [0.1, 0.5, pressure],
        [0.9, 0.5, pressure],
      ],
    });
    const center = Array.from(
      { length: 400 },
      (_, i) => ctx.getImageData(400 + i, 50, 1, 1).data[3],
    );
    const mean = center.reduce((a, b) => a + b) / center.length;
    // Nenhum ponto do centro pode clarear a ponto de parecer uma falha.
    expect(Math.min(...center)).toBeGreaterThan(mean * 0.6);
    return { mean };
  });
  expect(tones[1].mean).toBeGreaterThan(tones[0].mean * 1.2);
  expect(tones[2].mean).toBeGreaterThan(tones[1].mean * 1.2);
  const diameter = (pressure: number) =>
    inkDiameter({ ...stroke, medium: "graphite" }, 1200, pressure);
  expect(diameter(0.43) / diameter(0.1)).toBeLessThan(1.25);
});

it("a prévia do lápis não escurece nas emendas nem cobre a tinta existente", () => {
  const { ctx } = sheet();
  const pencil: Stroke = { ...stroke, medium: "graphite" };
  ctx.fillStyle = "#ff0000";
  ctx.fillRect(700, 0, 20, 100);
  const pixel = (x: number) => [...ctx.getImageData(x, 50, 1, 1).data];
  previewNib(ctx, [0.4, 0.5, 0.2], [0.5, 0.5, 0.2], pencil, 1200, 100);
  const before = pixel(599);
  previewNib(ctx, [0.5, 0.5, 0.2], [0.7, 0.5, 0.2], pencil, 1200, 100);
  expect(pixel(599)).toEqual(before);
  expect(pixel(650)).toEqual(before);
  expect(pixel(710)).toEqual([255, 0, 0, 255]);
});

it("o padrão de grafite acompanha a escala de cada eixo e volta à posição original", () => {
  const { ctx } = sheet();
  const pattern = graphite(ctx, 1200, 1697);
  if (typeof pattern === "string") throw Error("Faltou textura");
  const transform = vi.spyOn(pattern, "setTransform");
  for (const scale of [0.5, 2.5, 1]) {
    expect(graphite(ctx, 1200 * scale, 1697 * scale)).toBe(pattern);
    expect(transform).toHaveBeenLastCalledWith({
      a: scale,
      d: scale,
      b: 0,
      c: 0,
      e: 0,
      f: 0,
    });
  }
});

it("a borracha recompõe o grafite sob o pincel sem escurecer a textura", () => {
  const { painter, pixels } = sheet();
  const pencil = createEntry({ ...stroke, medium: "graphite" }, "tablet");
  const paint = createEntry(
    {
      ...stroke,
      medium: "paint",
      points: [
        [0.4, 0, 0.8],
        [0.6, 1, 1],
      ],
    },
    "desktop",
  );
  painter.paint([pencil]);
  const before = pixels();
  painter.draw(paint);
  painter.repaint([pencil, paint], [paint], new Set([paint.strokeId]));
  expect(pixels().every((n, i) => n === before[i])).toBe(true);
});
