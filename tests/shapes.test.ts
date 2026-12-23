// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { Point } from "../src/ink";
import { newNotebook, NotebookStore, readNotebook } from "../src/notebook";
import { mountSheet } from "../src/notebook-sheet";
import {
  shapes,
  shapeStrokes,
  sheetHeight,
  sheetWidth,
  type ShapeKind,
} from "../src/shapes";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const mm = ([x, y]: Point) => [x * sheetWidth, y * sheetHeight];
const make = (kind: ShapeKind, seed = 1) =>
  shapeStrokes(kind, [40, 60], [120, 120], seed);

it.each(shapes)("$name ocupa a área arrastada, com pontos válidos", (item) => {
  for (let seed = 0; seed < 30; seed++) {
    const points = make(item.kind, seed).flat();
    for (const p of points) {
      expect(p.every((n) => n >= 0 && n <= 1)).toBe(true);
      expect(p[2]).toBeGreaterThan(0.1);
      expect(p[2]).toBeLessThan(0.5);
    }
    // A mão desvia pouco: a forma não sai de perto da área pedida.
    const xs = points.map((p) => mm(p)[0]),
      ys = points.map((p) => mm(p)[1]);
    const near = (value: number, wanted: number, slack: number) =>
      expect(Math.abs(value - wanted)).toBeLessThan(slack);
    near(Math.min(...xs), 40, 3);
    near(Math.max(...xs), 120, 4);
    near(Math.min(...ys), 60, 3);
    near(Math.max(...ys), 120, 4);
  }
});

it("é irregular como à mão, sem repetir a forma nem tremer no arraste", () => {
  const [line] = shapeStrokes("line", [20, 50], [180, 50], 3);
  const offsets = line.map((p) => mm(p)[1] - 50);
  const spread = Math.max(...offsets) - Math.min(...offsets);
  expect(spread).toBeGreaterThan(0.2);
  expect(spread).toBeLessThan(1.5);
  // Oscilação lenta: pontos vizinhos quase não mudam de altura.
  for (let i = 1; i < offsets.length; i++)
    expect(Math.abs(offsets[i] - offsets[i - 1])).toBeLessThan(0.12);
  expect(new Set(line.map((p) => p[2])).size).toBeGreaterThan(20);
  expect(make("rectangle", 1)).not.toEqual(make("rectangle", 2));
  expect(make("rectangle", 1)).toEqual(make("rectangle", 1));
  // Meio milímetro a mais no arraste desloca cada ponto em proporção.
  const before = shapeStrokes("ellipse", [40, 60], [120, 110], 5)[0];
  const after = shapeStrokes("ellipse", [40, 60], [120.5, 110], 5)[0];
  const at = (list: Point[], t: number) =>
    mm(list[Math.round(t * (list.length - 1))]);
  for (const t of [0, 0.25, 0.5, 0.75, 1]) {
    const a = at(before, t),
      b = at(after, t);
    expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(1.5);
  }
});

it("alinha retas quase horizontais, arredonda o círculo e ignora toques", () => {
  const [line] = shapeStrokes("line", [20, 50], [180, 57], 3);
  expect(Math.abs(mm(line[line.length - 1])[1] - 50)).toBeLessThan(1);
  const [circle] = shapeStrokes("ellipse", [40, 40], [100, 94], 3);
  const xs = circle.map((p) => mm(p)[0]),
    ys = circle.map((p) => mm(p)[1]);
  const width = Math.max(...xs) - Math.min(...xs),
    height = Math.max(...ys) - Math.min(...ys);
  expect(width / height).toBeCloseTo(1, 1);
  for (const { kind } of shapes)
    expect(shapeStrokes(kind, [40, 40], [41, 41], 3)).toEqual([]);
  // Junto à borda, os pontos continuam dentro da folha.
  for (const { kind } of shapes)
    for (const p of shapeStrokes(kind, [0, 0], [210, 297], 8).flat())
      expect(p.every((n) => n >= 0 && n <= 1)).toBe(true);
});

it("insere o razonete com o Lápis em uma ação e volta à escrita", async () => {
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
  const file = { text: JSON.stringify(newNotebook()) };
  const store = new NotebookStore(
    readNotebook(file.text),
    "Teste",
    async (change) => (file.text = change(file.text)),
    vi.fn(),
    500,
  );
  const root = document.createElement("div");
  const sheet = mountSheet(root, store, document.createElement("button"));
  const get = (name: string) =>
    root.querySelector<HTMLButtonElement>('[aria-label="' + name + '"]')!;
  const canvas = root.querySelector("canvas")!;
  const send = (type: string, x: number, y: number) =>
    canvas.dispatchEvent(
      Object.assign(new MouseEvent(type, { clientX: x, clientY: y }), {
        pointerId: 1,
        pointerType: "pen",
        pressure: 0.4,
      }),
    );
  const active = async () => {
    await store.flush();
    return readNotebook(file.text).pages[0].strokes.filter((s) => !s.deletedAt);
  };
  const pressed = () => get("Formas").getAttribute("aria-pressed");
  get("Lápis").click();
  get("Formas").click();
  get("Razonete").click();
  // A cor pode mudar depois de escolher a forma.
  get("Vermelho").click();
  expect(pressed()).toBe("true");
  // Um gesto interrompido não deixa rastro e mantém a forma escolhida.
  send("pointerdown", 40, 60);
  send("pointermove", 100, 120);
  expect(root.querySelectorAll("canvas")).toHaveLength(2);
  send("pointercancel", 100, 120);
  expect(root.querySelectorAll("canvas")).toHaveLength(1);
  expect(await active()).toHaveLength(0);
  expect(pressed()).toBe("true");
  send("pointerdown", 40, 60);
  send("pointermove", 80, 90);
  send("pointerup", 100, 120);
  const strokes = await active();
  expect(strokes).toHaveLength(2);
  for (const stroke of strokes)
    expect(stroke).toMatchObject({ medium: "graphite", color: "#cd3535" });
  expect(pressed()).toBe("false");
  expect(root.querySelectorAll("canvas")).toHaveLength(1);
  send("pointerdown", 40, 200);
  send("pointerup", 60, 200);
  expect(await active()).toHaveLength(3);
  get("Desfazer").click();
  get("Desfazer").click();
  expect(await active()).toHaveLength(0);
  get("Refazer").click();
  expect(await active()).toHaveLength(2);
  sheet.dispose();
  await store.flush();
});
