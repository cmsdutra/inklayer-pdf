import { encode } from "./sample";
import { expect, it } from "vitest";
import { compactPoint, compactPoints } from "../src/simplify";
import { lineWidth, type Point } from "../src/ink";
import { createEntry, merge } from "../src/document";
import { Editor } from "../src/editor";

// Gerador determinístico para que as amostras sejam as mesmas em toda execução.
function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

// Traço parecido com escrita à mão: passos pequenos, com pressão em degraus
// de 1/4095 e amostras repetidas, como as de uma caneta ativa.
function handwriting(next: () => number, count: number): Point[] {
  let x = 0.1 + next() * 0.7,
    y = 0.1 + next() * 0.8;
  const points: Point[] = [];
  for (let i = 0; i < count; i++) {
    if (i % 7 !== 3) {
      x = Math.min(1, Math.max(0, x + (next() - 0.4) * 0.004));
      y = Math.min(1, Math.max(0, y + (next() - 0.5) * 0.004));
    }
    points.push([x, y, Math.round(next() * 1800 + 400) / 4095]);
  }
  return points;
}

it("erra menos de 0,5 px a 50%, 100% e 250% de zoom", () => {
  const next = random(7);
  const points = handwriting(next, 2000);
  for (const zoom of [0.5, 1, 2.5]) {
    // Página Carta a 96 dpi, com densidade de pixels 2 do tablet.
    const width = 816 * zoom * 2,
      height = 1056 * zoom * 2;
    let worst = 0,
      worstWidth = 0;
    for (const point of points) {
      const [x, y, pressure] = compactPoint(point);
      worst = Math.max(
        worst,
        Math.abs(x - point[0]) * width,
        Math.abs(y - point[1]) * height,
      );
      worstWidth = Math.max(
        worstWidth,
        Math.abs(lineWidth(width, pressure) - lineWidth(width, point[2])),
      );
    }
    expect(worst).toBeLessThan(0.5);
    expect(worst).toBeLessThan(0.05);
    expect(worstWidth).toBeLessThan(0.05);
  }
});

it("junta pontos repetidos, guarda a maior pressão e não altera a entrada", () => {
  const points: Point[] = [
    [0.1, 0.2, 0.1],
    [0.1, 0.2, 0.3],
    [0.100001, 0.2, 0.2],
    [0.3, 0.4, 0.2],
    [0.3, 0.4, 0.2],
  ];
  const copy = structuredClone(points);
  expect(compactPoints(points)).toEqual([
    [0.1, 0.2, 0.3],
    [0.3, 0.4, 0.2],
  ]);
  expect(points).toEqual(copy);
  expect(compactPoints([[0.5, 0.5, 0.5]])).toEqual([[0.5, 0.5, 0.5]]);
  expect(compactPoints([])).toEqual([]);
});

it("mantém os pontos dentro da página", () => {
  expect(compactPoint([0.9999999, 0.0000001, 1])).toEqual([1, 0, 1]);
});

it("reduz pela metade o arquivo de uma página com 200 traços", () => {
  const next = random(11);
  // Média de 35 pontos por traço, medida nos arquivos do tablet.
  const strokes = Array.from({ length: 200 }, () =>
    handwriting(next, 20 + Math.floor(next() * 30)),
  );
  const raw = strokes.map((points) => createEntry({ page: 1, points }, "pc"));
  const compact = strokes.map((points) =>
    createEntry({ page: 1, points: compactPoints(points) }, "pc"),
  );
  const before = encode(merge(raw)).length;
  const after = encode(merge(compact)).length;
  expect(after).toBeLessThan(before * 0.5);
  // Teto de referência para o tamanho do arquivo.
  expect(after).toBeLessThan(250_000);
});

it("o editor grava os pontos compactados e preserva o gesto da sessão", async () => {
  const saved: unknown[] = [];
  const editor = new Editor([], "pc", async (entries) => {
    saved.push(...entries);
  });
  const gesture: Point[] = [
    [0.123456789, 0.5, 0.1001221090555191],
    [0.123456789, 0.5, 0.1001221090555191],
    [0.2, 0.6, 0.2],
  ];
  await editor.draw({ page: 1, points: gesture });
  expect(editor.strokes[0].points).toEqual([
    [0.12346, 0.5, 0.1],
    [0.2, 0.6, 0.2],
  ]);
  expect(gesture).toHaveLength(3);
  expect(saved).toHaveLength(1);
});
