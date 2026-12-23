import { it, expect } from "vitest";
import {
  normalizeRotation,
  pageFrame,
  rectToPdf,
  visibleBox,
} from "../src/pdf-geometry";

it("usa a CropBox recortada pela MediaBox, como o PDF.js", () => {
  expect(visibleBox([0, 0, 400, 500])).toEqual([0, 0, 400, 500]);
  expect(visibleBox([0, 0, 400, 500], [50, 80, 250, 380])).toEqual([
    50, 80, 250, 380,
  ]);
  // Cantos invertidos e CropBox maior que a página.
  expect(visibleBox([400, 500, 0, 0], [-10, 100, 600, 50])).toEqual([
    0, 50, 400, 100,
  ]);
  // Interseção vazia: vale a MediaBox.
  expect(visibleBox([0, 0, 100, 100], [200, 200, 300, 300])).toEqual([
    0, 0, 100, 100,
  ]);
});

it("aceita só rotações múltiplas de 90°", () => {
  expect([0, 90, 180, 270, 360, -90, 450].map(normalizeRotation)).toEqual([
    0, 90, 180, 270, 0, 270, 90,
  ]);
  expect(normalizeRotation(45)).toBe(0);
  expect(normalizeRotation(Number.NaN)).toBe(0);
});

it("leva os cantos da tela aos cantos certos do PDF em cada rotação", () => {
  const box = [10, 20, 210, 320] as const; // 200 × 300 pt
  // Canto superior esquerdo da tela, em cada rotação horária.
  const expected = {
    0: [10, 320],
    90: [10, 20],
    180: [210, 20],
    270: [210, 320],
  } as const;
  for (const [angle, corner] of Object.entries(expected)) {
    const frame = pageFrame(box, Number(angle));
    expect(frame.toPdf(0, 0)).toEqual(corner);
    const rotated = Number(angle) % 180 !== 0;
    expect([frame.width, frame.height]).toEqual(
      rotated ? [300, 200] : [200, 300],
    );
    // O canto oposto da tela é o canto oposto do PDF.
    const [x, y] = frame.toPdf(1, 1);
    expect([x, y]).toEqual([220 - corner[0], 340 - corner[1]]);
  }
});

it("converte retângulos de grifo mantendo a área", () => {
  for (const angle of [0, 90, 180, 270]) {
    const frame = pageFrame([0, 0, 200, 300], angle);
    const r = rectToPdf(frame, [0.25, 0.5, 0.5, 0.1]);
    expect(r.width * r.height).toBeCloseTo(
      0.5 * frame.width * 0.1 * frame.height,
    );
    expect(r.x).toBeGreaterThanOrEqual(0);
    expect(r.y).toBeGreaterThanOrEqual(0);
  }
});
