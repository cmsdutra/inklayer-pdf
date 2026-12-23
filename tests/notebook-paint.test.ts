import { createCanvas } from "@napi-rs/canvas";
import { expect, it, vi } from "vitest";
import { createEntry } from "../src/document";
import { type Point, type Stroke } from "../src/ink";
import { pagePainter } from "../src/notebook-paint";
import { compactPoints } from "../src/simplify";
import { previewNib } from "../src/nib";
import { drawSegment } from "../src/render";

function surface(width: number, height: number) {
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
  return {
    ctx,
    painter: pagePainter(ctx, width, height),
    pixels: () =>
      new Uint32Array(ctx.getImageData(0, 0, width, height).data.buffer),
  };
}

// Um inteiro por pixel RGBA. Mostrar a posição da primeira diferença
// evita despejar uma folha inteira no relatório de falha.
function compare(
  sheet: ReturnType<typeof surface>,
  reference: ReturnType<typeof surface>,
) {
  const actual = sheet.pixels();
  const expected = reference.pixels();
  expect(actual.length).toEqual(expected.length);
  expect(actual.findIndex((color, i) => color !== expected[i])).toBe(-1);
}

function line(points: Point[], brush?: Stroke["brush"]) {
  return createEntry(
    {
      page: 1,
      points,
      width: 0.003,
      color: brush ? "#c93732" : "#2553ab",
      brush,
    },
    "teste",
  );
}

it.each([320, 720, 1440])(
  "o redesenho parcial a %i px preserva cruzamentos, pontas e bordas como no redesenho integral",
  (width) => {
    const height = Math.round((width * 297) / 210);
    const sheet = surface(width, height);
    const reference = surface(width, height);
    const entries = [
      line(
        [
          [0, 0.5, 0.6],
          [1, 0.5, 0.9],
        ],
        "fountain",
      ),
      line([
        [0.9, 0.7, 1],
        [0.4, 0.3, 0.4],
        [0.2, 0.1, 0.7],
      ]),
      line(
        [
          [0.05, 0.9, 1],
          [0.2, 0.9, 0.7],
        ],
        "fountain",
      ),
    ];
    sheet.painter.paint(entries);
    for (const stroke of [
      line(
        [
          [0.400006, 0.450007, 0.4],
          [0.55, 0.55, 0.9],
          [0.6, 0.4, 0.1],
        ],
        "fountain",
      ),
      line([
        [0.501234, 0.445678, 1],
        [0.52, 0.599999, 0.1],
      ]),
      line([[1, 1, 1]], "fountain"),
      line([
        [0, 0, 1],
        [0.05, 0.07, 0.6],
      ]),
    ]) {
      const preview = stroke.brush ? previewNib : drawSegment;
      stroke.points.forEach((point, i) =>
        preview(
          sheet.ctx,
          stroke.points[i - 1] ?? point,
          point,
          stroke,
          width,
          height,
        ),
      );
      entries.push({ ...stroke, points: compactPoints(stroke.points) });
      sheet.painter.repaint(entries, [stroke]);
      reference.painter.paint(entries);
      compare(sheet, reference);
    }
    const erased = new Set<string>();
    for (const batch of [[entries[3]], [entries[4], entries[5]]]) {
      batch.forEach((entry) => erased.add(entry.strokeId));
      sheet.painter.repaint(entries, batch, erased);
      reference.painter.paint(
        entries.filter((entry) => !erased.has(entry.strokeId)),
      );
      compare(sheet, reference);
    }
  },
);

it("redesenha só um dos 200 traços separados ao concluir um gesto curto", () => {
  const { painter, ctx } = surface(1440, 2036);
  const entries = Array.from({ length: 200 }, (_, i) =>
    line(
      [[((i % 10) + 0.5) / 10, (Math.floor(i / 10) + 0.5) / 20, 0.5]],
      "fountain",
    ),
  );
  painter.paint(entries);
  const fill = vi.spyOn(ctx, "fill");
  painter.repaint(entries, [entries[37]]);
  expect(fill).toHaveBeenCalledTimes(1);
});

it("mantém a ordem e as exclusões em uma cadeia longa de sobreposições", () => {
  const sheet = surface(720, 500);
  const reference = surface(720, 500);
  const entries = Array.from({ length: 90 }, (_, i) =>
    line(
      [
        [0.05 + i / 100, 0.45, 0.8],
        [0.061 + i / 100, 0.55, 0.7],
      ],
      i % 2 ? "fountain" : undefined,
    ),
  );
  sheet.painter.paint(entries);
  const erased = new Set([entries[0].strokeId]);
  sheet.painter.repaint(entries, [entries[0]], erased);
  reference.painter.paint(entries.slice(1));
  compare(sheet, reference);
});
