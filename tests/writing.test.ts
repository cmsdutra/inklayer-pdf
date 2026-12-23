import { it, expect, vi } from "vitest";
import { adjustPoint, readWriting, normalWriting } from "../src/writing";
import { type Point } from "../src/ink";
import { Editor, nearestStroke } from "../src/editor";
import { createEntry } from "../src/document";
import { pageWindow } from "../src/notebook-window";

it("reduz oscilações pequenas sem deslocar extremidades ou mudar o padrão", () => {
  const prev: Point = [0.4, 0.5, 0.4],
    point: Point = [0.401, 0.5, 0.5];
  const settings = { steady: 100, sensitivity: 100 };
  expect(adjustPoint(point, prev, normalWriting, true)).toEqual(point);
  expect(adjustPoint(point, undefined, settings, true)).toEqual(point);
  expect(adjustPoint(point, prev, settings, true, true)).toEqual(point);
  const filtered = adjustPoint(point, prev, settings, true);
  expect(filtered[0]).toBeGreaterThan(0.4);
  expect(filtered[0]).toBeLessThan(0.4005);
  expect(adjustPoint([0.6, 0.5, 0.2], prev, settings, true)[0]).toBeCloseTo(
    0.6,
    3,
  );
});

it("altera só a pressão da caneta e ignora preferências corrompidas", () => {
  const point: Point = [0, 1, 0.4];
  const light = { steady: 0, sensitivity: 150 };
  expect(adjustPoint(point, undefined, light, false)).toEqual(point);
  expect(adjustPoint(point, undefined, light, true)[2]).toBeGreaterThan(0.4);
  expect(
    adjustPoint(point, undefined, { ...light, sensitivity: 50 }, true)[2],
  ).toBeLessThan(0.4);
  expect(readWriting("{")).toEqual(normalWriting);
  expect(readWriting('{"steady":50,"sensitivity":0}')).toEqual(normalWriting);
  expect(readWriting(JSON.stringify(light))).toEqual(light);
});

it("troca o instrumento do traço mais próximo, desfaz e refaz sem perder as amostras", async () => {
  const base = createEntry(
    {
      page: 1,
      color: "#505050",
      brush: "fountain",
      width: 0.003,
      points: [
        [0.1, 0.2, 0.1],
        [0.9, 0.2, 0.8],
      ],
    },
    "tablet",
  );
  const other = createEntry({ page: 1, points: [[0.4, 0.205, 0.5]] }, "tablet");
  const editor = new Editor(
    [base, other],
    "pc",
    vi.fn(async () => {}),
  );
  const box = { width: 1000, height: 1400 } as DOMRect;
  expect(nearestStroke(editor.strokes, [0.4, 0.2, 0], box)).toBe(base);
  expect(nearestStroke(editor.strokes, [0.8, 0.7, 0], box)).toBeUndefined();
  await editor.changeInstrument(base.strokeId, { medium: "graphite" });
  expect(editor.strokes[0]).toMatchObject({
    medium: "graphite",
    points: base.points,
    width: base.width,
    color: base.color,
    revision: 2,
    strokeId: base.strokeId,
  });
  expect(editor.strokes[0]).not.toHaveProperty("brush");
  await editor.step("undo");
  expect(editor.strokes[0].brush).toBe("fountain");
  expect(editor.strokes[0]).not.toHaveProperty("medium");
  await editor.step("redo");
  expect(editor.strokes[0].medium).toBe("graphite");
  await editor.changeInstrument(base.strokeId, {});
  expect(editor.strokes[0]).not.toHaveProperty("medium");
  expect(editor.strokes[1]).toEqual(other);
});

it.each([0.5, 1, 2.5, 3])(
  "a janela cobre a parte visível a %sx sem extrapolar 4 MP",
  (zoom) => {
    const width = 1200 * zoom,
      height = (width * 297) / 210;
    const view = { width: 1010, height: 790, left: 0, top: 0 } as DOMRect;
    for (const dpr of [1, 2, 3])
      for (const position of [0, 0.45, 1]) {
        const x = Math.max(0, width - view.width) * position,
          y = Math.max(0, height - view.height) * position;
        const page = { width, height, left: -x, top: -y } as DOMRect;
        const frame = pageWindow(page, view, dpr);
        const { left, right, top, bottom } = frame;
        expect((right - left) * (bottom - top)).toBeLessThanOrEqual(4000000);
        expect(left).toBeLessThanOrEqual((x * frame.width) / width + 0.00001);
        expect(right).toBeGreaterThanOrEqual(
          (Math.min(width, x + view.width) * frame.width) / width - 0.00001,
        );
        expect(top).toBeLessThanOrEqual((y * frame.height) / height + 0.00001);
        expect(bottom).toBeGreaterThanOrEqual(
          (Math.min(height, y + view.height) * frame.height) / height - 0.00001,
        );
        expect(pageWindow(page, view, dpr, frame)).toBe(frame);
        if (zoom >= 2.5 && dpr === 2) expect(frame.width).toBe(width * 2);
      }
  },
);
