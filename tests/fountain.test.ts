import { createCanvas } from "@napi-rs/canvas";
import { expect, it } from "vitest";
import { drawNib } from "../src/nib";
import { inkDiameter } from "../src/instruments";
import { resolution, type Point } from "../src/ink";

function render(points: Point[]) {
  const ctx = createCanvas(1000, 100).getContext("2d");
  const before = structuredClone(points);
  drawNib(
    ctx as unknown as CanvasRenderingContext2D,
    { page: 1, points, brush: "fountain", width: 0.003 },
    1000,
    100,
  );
  expect(points).toEqual(before);
  const pixels = ctx.getImageData(0, 0, 1000, 100).data;
  const alpha = (x: number, y: number) => pixels[4 * (1000 * y + x) + 3];
  function thickness(x: number) {
    let total = 0;
    for (let y = 0; y < 100; y++) total += alpha(x, y);
    return total / 255;
  }
  return { alpha, thickness };
}

it("afina as duas pontas mesmo quando o gesto contém apenas dois pontos", () => {
  const { thickness } = render([
    [0.1, 0.5, 0.7],
    [0.9, 0.5, 0.7],
  ]);
  expect(thickness(500)).toBeCloseTo(
    inkDiameter(
      { page: 1, points: [], brush: "fountain", width: 0.003 },
      1000,
      0.7,
    ),
    0,
  );
  expect(thickness(100)).toBeLessThan(thickness(500));
  expect(thickness(899)).toBeLessThan(thickness(100));
});

it("aumenta a espessura com a pressão e mantém a linha contínua", () => {
  const { thickness, alpha } = render([
    [0.1, 0.5, 0],
    [0.5, 0.5, 0.5],
    [0.9, 0.5, 1],
  ]);
  expect(thickness(150)).toBeLessThan(thickness(500));
  expect(thickness(850)).toBeGreaterThan(thickness(500));
  for (let x = 110; x < 890; x++) expect(alpha(x, 50)).toBeGreaterThan(0);
});

it("preserva pontos isolados, amostras repetidas e cruzamentos", () => {
  const point: Point = [0.5, 0.5, 0.6];
  expect(render([point]).alpha(500, 50)).toBe(255);
  expect(render([point, point]).alpha(500, 50)).toBe(255);
  expect(
    render([
      [0.46, 0.1, 0.5],
      [0.54, 0.9, 0.5],
      [0.46, 0.9, 0.5],
      [0.54, 0.1, 0.5],
    ]).alpha(500, 50),
  ).toBe(255);
});

it.each([0.5, 1, 2.5])(
  "usa a densidade da tela até o limite do caderno a %sx",
  (zoom) => {
    const width = 720 * zoom,
      height = 1018 * zoom;
    const [w, h] = resolution(width, height, 2, 4_000_000);
    expect(w * h).toBeLessThanOrEqual(4_000_000);
    if (zoom <= 1) expect([w, h]).toEqual([width * 2, height * 2]);
    else expect(w * h).toBeGreaterThan(3_990_000);
    expect(
      resolution(width, height, 2).reduce((a, b) => a * b),
    ).toBeLessThanOrEqual(2_000_000);
  },
);
