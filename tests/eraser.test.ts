// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createEntry } from "../src/document";
import { Editor } from "../src/editor";
import { cut, EraserGesture, eraserRadius, partialEraser } from "../src/eraser";
import type { Point, Stroke } from "../src/ink";
import { inkDiameter } from "../src/instruments";
import { newNotebook, NotebookStore, readNotebook } from "../src/notebook";
import { mountSheet } from "../src/notebook-sheet";

const box = new DOMRect(0, 0, 1000, 1000);
const line: Stroke = {
  page: 1,
  color: "#393647",
  width: 0.0015,
  medium: "graphite",
  points: [
    [0.1, 0.5, 0.2],
    [0.9, 0.5, 0.4],
  ],
};
const at = (x: number, y = 0.5): Point => [x, y, 0.5];

beforeEach(() => localStorage.clear());
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("retira só o trecho tocado, com bordas exatas e pressão interpolada", () => {
  const entry = createEntry(line, "teste");
  const [left, right] = cut(entry.points, entry, at(0.5), at(0.5), box)!;
  const reach = (p: Point) => eraserRadius + inkDiameter(entry, 1000, p[2]) / 2;
  const a = left[left.length - 1],
    b = right[0];
  expect(left[0]).toEqual(line.points[0]);
  expect(right[1]).toEqual(line.points[1]);
  expect(500 - a[0] * 1000).toBeCloseTo(reach(a), 1);
  expect(b[0] * 1000 - 500).toBeCloseTo(reach(b), 1);
  expect(a[2]).toBeCloseTo(0.2 + (0.2 * (a[0] - 0.1)) / 0.8, 5);
});

it("corta no percurso entre duas amostras e preserva o que está longe", () => {
  const entry = createEntry(line, "teste");
  // Gesto rápido na vertical: nenhuma das duas amostras encosta na linha.
  expect(
    cut(entry.points, entry, at(0.3, 0.1), at(0.3, 0.9), box),
  ).toHaveLength(2);
  expect(cut(entry.points, entry, at(0.3, 0.1), at(0.3, 0.4), box)).toBe(
    undefined,
  );
  // Nas pontas sobra um pedaço. Ao longo da linha inteira não sobra nada.
  expect(cut(entry.points, entry, at(0.1), at(0.1), box)).toHaveLength(1);
  expect(cut(entry.points, entry, at(0.1), at(0.9), box)).toEqual([]);
  const dot = { ...entry, points: [at(0.5)] };
  expect(cut(dot.points, dot, at(0.5), at(0.5), box)).toEqual([]);
  expect(cut(dot.points, dot, at(0.6), at(0.6), box)).toBe(undefined);
});

it("equivale a uma amostragem densa em laços com gestos aleatórios", () => {
  const points = Array.from({ length: 60 }, (_, i): Point => {
    const t = i / 5;
    return [
      0.2 + i / 100 + 0.03 * Math.sin(t),
      0.5 + 0.05 * Math.cos(t),
      0.5 + 0.4 * Math.sin(i / 7),
    ];
  });
  const entry = createEntry({ ...line, points }, "teste");
  let seed = 7;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 40; n++) {
    const from = at(0.2 + 0.6 * random(), 0.4 + 0.2 * random());
    const to = at(0.2 + 0.6 * random(), 0.4 + 0.2 * random());
    const distance = (p: Point) => {
      const dx = to[0] - from[0],
        dy = to[1] - from[1];
      const t = Math.max(
        0,
        Math.min(
          1,
          ((p[0] - from[0]) * dx + (p[1] - from[1]) * dy) / (dx * dx + dy * dy),
        ),
      );
      return (
        1000 * Math.hypot(p[0] - from[0] - t * dx, p[1] - from[1] - t * dy)
      );
    };
    const outside = (p: Point) =>
      distance(p) - eraserRadius - inkDiameter(entry, 1000, p[2]) / 2;
    const parts = cut(points, entry, from, to, box) ?? [points];
    // Nada do que restou pode estar sob a borracha.
    for (const part of parts)
      for (let i = 1; i < part.length; i++)
        for (let s = 0; s <= 10; s++)
          expect(
            outside(
              part[i].map(
                (v, k) => part[i - 1][k] + ((v - part[i - 1][k]) * s) / 10,
              ) as Point,
            ),
          ).toBeGreaterThan(-0.05);
    // Toda amostra claramente fora dela continua no traço.
    const kept = new Set(parts.flat());
    for (const p of points) if (outside(p) > 3) expect(kept.has(p)).toBe(true);
  }
});

it("corta outra vez os pedaços do mesmo gesto e apaga grifos inteiros", () => {
  const pen = createEntry(line, "teste");
  const highlight = createEntry(
    { ...line, medium: undefined, text: null, opacity: 0.35 },
    "teste",
  );
  const gesture = new EraserGesture(true);
  expect(gesture.move([pen, highlight], at(0.3), at(0.3), box)).toHaveLength(2);
  gesture.move([pen, highlight], at(0.7), at(0.7), box);
  expect(gesture.pieces).toHaveLength(3);
  expect(gesture.pieces.every((p) => p.tool === "pen")).toBe(true);
  expect(gesture.erased).toEqual(new Set([pen.strokeId, highlight.strokeId]));
  const whole = new EraserGesture(false);
  whole.move([pen], at(0.3), at(0.3), box);
  expect(whole.pieces).toEqual([]);
  expect(whole.erased.size).toBe(1);
});

it("desfaz e refaz o corte numa ação só e conserva o instrumento", async () => {
  const save = vi.fn().mockResolvedValue(undefined);
  const editor = new Editor([], "teste", save);
  await editor.draw(line);
  const original = editor.strokes[0];
  const gesture = new EraserGesture(true);
  gesture.move(editor.strokes, at(0.5), at(0.5), box);
  await editor.erase([...gesture.erased], gesture.pieces);
  expect(save).toHaveBeenCalledTimes(2);
  expect(save.mock.lastCall![0]).toHaveLength(3);
  const pieces = editor.strokes.map((s) => s.strokeId);
  expect(pieces).toHaveLength(2);
  for (const piece of editor.strokes)
    expect(piece).toMatchObject({ medium: "graphite", color: "#393647" });
  await editor.step("undo");
  expect(editor.strokes).toHaveLength(1);
  expect(editor.strokes[0]).toMatchObject({
    strokeId: original.strokeId,
    points: original.points,
  });
  await editor.step("redo");
  expect(editor.strokes.map((s) => s.strokeId)).toEqual(pieces);
});

it("escolhe o trecho pelo segundo toque na borracha e grava os pedaços no caderno", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    new Proxy({}, { get: () => () => {}, set: () => true }) as never,
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 210, 297),
  );
  HTMLElement.prototype.setPointerCapture = vi.fn();
  const book = newNotebook();
  book.pages[0].strokes.push(createEntry(line, "teste"));
  const file = { text: JSON.stringify(book) };
  const store = new NotebookStore(
    readNotebook(file.text),
    "Teste",
    async (change) => (file.text = change(file.text)),
    vi.fn(),
    500,
  );
  const root = document.createElement("div");
  document.body.append(root);
  const sheet = mountSheet(root, store, document.createElement("button"));
  const eraser = root.querySelector<HTMLButtonElement>(
    '[aria-label="Borracha"]',
  )!;
  const menu = root.querySelector<HTMLElement>(
    '[aria-label="Opções da borracha"]',
  )!;
  eraser.click();
  expect(menu.hidden).toBe(true);
  eraser.click();
  expect(menu.hidden).toBe(false);
  menu.querySelectorAll("button")[1].click();
  expect(menu.hidden).toBe(true);
  expect(partialEraser()).toBe(true);
  eraser.click();
  const canvas = root.querySelector("canvas")!;
  for (const type of ["pointerdown", "pointerup"])
    canvas.dispatchEvent(
      Object.assign(
        new MouseEvent(type, { clientX: 105, clientY: 148.5, bubbles: true }),
        { pointerId: 1, pointerType: "pen", pressure: 0.5 },
      ),
    );
  // O contato fora fecha o painel e, no mesmo toque, já apaga.
  expect(menu.hidden).toBe(true);
  await store.flush();
  const strokes = readNotebook(file.text).pages[0].strokes;
  expect(strokes.map((s) => !!s.deletedAt)).toEqual([true, false, false]);
  sheet.dispose();
  root.remove();
  await store.flush();
});
