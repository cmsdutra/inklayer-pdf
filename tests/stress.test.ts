// @vitest-environment jsdom
/**
 * Testes de estresse.
 *
 * Reproduzem no computador as cargas de um tablet: PDF com
 * 500 páginas, 200 traços numa só página, interrupção durante a gravação e
 * dois aparelhos editando a mesma página. Os tempos daqui não substituem a
 * medição no tablet. Servem para pegar regressões grosseiras antes dela.
 */
import { SidecarStore, decode, encode } from "./sample";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  createEntry,
  merge,
  newId,
  type Entry,
  type Identity,
  type Item,
} from "../src/document";
import { Editor, intersects } from "../src/editor";
import { drawStroke } from "../src/render";
import { compactPoints } from "../src/simplify";
import type { Point } from "../src/ink";
import { fakeVault, memoryStorage } from "./vault";

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const book: Identity = {
  version: 2,
  documentId: "0f3c2b9e-7d41-4c8a-9e2f-5b6a1d0c4e73",
  pdfPath: "Estudo/Livro grande.pdf",
  pageCount: 520,
  fingerprint: "sha256-64kb:" + "ab".repeat(32) + ":size:73400320",
};

function random(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}
const next = random(2026);
function handwriting(count = 35): Point[] {
  let x = 0.1 + next() * 0.7,
    y = 0.1 + next() * 0.8;
  return Array.from({ length: count }, () => {
    x = Math.min(1, Math.max(0, x + (next() - 0.4) * 0.004));
    y = Math.min(1, Math.max(0, y + (next() - 0.5) * 0.004));
    return [x, y, Math.round(next() * 1800 + 400) / 4095] as Point;
  });
}
const pen = (page: number, device = "tablet") =>
  createEntry({ page, points: compactPoints(handwriting()) }, device);
const highlight = (page: number) =>
  createEntry(
    {
      page,
      points: [],
      text: "Trecho grifado na página " + page,
      rects: [[0.1, 0.1 + (page % 8) * 0.1, 0.6, 0.02]],
      opacity: 0.35,
      color: "#ffde00",
    },
    "pc",
  );

/** Livro de 520 páginas: 4 traços e 1 grifo por página e 200 traços na 250. */
function heavyBook() {
  const items: Entry[] = [];
  for (let page = 1; page <= 520; page++) {
    for (let i = 0; i < 4; i++) items.push(pen(page));
    items.push(highlight(page));
  }
  for (let i = 0; i < 200; i++) items.push(pen(250));
  return items;
}

const active = (items: Iterable<Item>) =>
  [...items].filter((item) => !item.deletedAt);

it("abre, grava e reabre um PDF de 520 páginas com 200 traços numa página", async () => {
  const { adapter, files } = fakeVault();
  const store = new SidecarStore(adapter, vi.fn(), localStorage, book);
  const items = heavyBook();
  files.set(store.path, encode(merge(items), book));

  let start = performance.now();
  const opened = await store.open();
  const openTime = performance.now() - start;
  expect(opened).toHaveLength(items.length);

  const editor = new Editor(opened as Entry[], store.device, (changed) =>
    store.change(changed),
  );
  await editor.draw({ page: 250, points: handwriting() });
  start = performance.now();
  await store.flush();
  const saveTime = performance.now() - start;

  const saved = decode(files.get(store.path)!, book);
  expect(saved.size).toBe(items.length + 1);
  expect(store.count).toBe(0);
  // Folga ampla para a máquina de testes. O tablet tem a medição própria.
  expect(openTime).toBeLessThan(2000);
  expect(saveTime).toBeLessThan(2000);
});

it("borracha percorre 200 traços da página em um gesto e desfaz numa ação", async () => {
  const strokes = Array.from({ length: 200 }, () => pen(1));
  const saved: Entry[] = [];
  const editor = new Editor(strokes, "tablet", async (changed) => {
    saved.push(...changed);
  });
  // Página de 1.632 × 2.112 px, como a 100% com densidade 2.
  const box = { width: 1632, height: 2112 } as DOMRect;
  // Gesto em zigue-zague com 120 amostras cobrindo a página inteira.
  const gesture: Point[] = Array.from({ length: 120 }, (_, i) => [
    i % 2 ? 0.95 : 0.05,
    i / 119,
    0.5,
  ]);
  const hit = new Set<string>();
  const start = performance.now();
  for (let i = 1; i < gesture.length; i++)
    for (const entry of editor.strokes)
      if (
        !hit.has(entry.strokeId) &&
        intersects(entry, gesture[i - 1], gesture[i], box)
      )
        hit.add(entry.strokeId);
  const elapsed = performance.now() - start;
  // Cada amostra precisa caber com folga num quadro de 16 ms do tablet.
  expect(elapsed / gesture.length).toBeLessThan(4);
  expect(hit.size).toBeGreaterThan(150);

  await editor.erase([...hit]);
  expect(editor.strokes).toHaveLength(200 - hit.size);
  expect(editor.history.undo).toHaveLength(1);
  await editor.step("undo");
  expect(editor.strokes).toHaveLength(200);
  expect(new Set(saved.map((e) => e.strokeId)).size).toBe(hit.size);
});

it("redesenha uma página com 200 traços e 50 grifos sem chamadas extras", () => {
  const strokes = [
    ...Array.from({ length: 200 }, () => pen(1)),
    ...Array.from({ length: 50 }, () => highlight(1)),
  ];
  const calls = { stroke: 0, fill: 0 };
  const ctx = new Proxy(
    {},
    {
      get: (_, key) =>
        key === "stroke"
          ? () => calls.stroke++
          : key === "fill"
            ? () => calls.fill++
            : () => {},
      set: () => true,
    },
  ) as CanvasRenderingContext2D;
  const start = performance.now();
  for (const stroke of strokes) drawStroke(ctx, stroke, 1632, 2112);
  expect(performance.now() - start).toBeLessThan(100);
  const points = strokes.reduce((sum, s) => sum + s.points.length, 0);
  // Um segmento por ponto na caneta (pressão variável) e um preenchimento por grifo.
  expect(calls.stroke).toBe(points);
  expect(calls.fill).toBe(50);
});

it("interrupção na gravação mantém o diário e recupera sem perda", async () => {
  const { adapter, files } = fakeVault();
  const store = new SidecarStore(adapter, vi.fn(), localStorage, book);
  files.set(store.path, encode(merge([pen(1)]), book));
  await store.open();
  for (let i = 0; i < 30; i++) await store.change([pen(2)]);
  const process = adapter.process;
  // O app fecha no meio da gravação: o arquivo não chega a ser trocado.
  adapter.process = async () => {
    throw Error("app encerrado");
  };
  await expect(store.flush()).rejects.toThrow("app encerrado");
  expect(decode(files.get(store.path)!, book).size).toBe(1);

  adapter.process = process;
  vi.clearAllTimers();
  const restarted = new SidecarStore(adapter, vi.fn(), localStorage, book);
  expect(await restarted.open()).toHaveLength(31);
  expect(decode(files.get(store.path)!, book).size).toBe(31);
});

it("interrupção depois de gravar, antes de limpar o diário, não duplica", async () => {
  const { adapter, files } = fakeVault();
  const store = new SidecarStore(adapter, vi.fn(), localStorage, book);
  await store.open();
  for (let i = 0; i < 30; i++) await store.change([pen(3)]);
  const journal = Object.fromEntries(
    Object.keys(localStorage).map((key) => [key, localStorage.getItem(key)!]),
  );
  await store.flush();
  const written = files.get(store.path)!;
  // O app fechou antes de apagar o diário: ele volta inteiro na reabertura.
  for (const [key, value] of Object.entries(journal))
    localStorage.setItem(key, value);

  const restarted = new SidecarStore(adapter, vi.fn(), localStorage, book);
  expect(await restarted.open()).toHaveLength(30);
  expect(files.get(store.path)).toBe(written);
  expect(restarted.count).toBe(0);
});

it("PC e tablet editam a mesma página em paralelo e convergem", async () => {
  const { adapter, files } = fakeVault();
  const pcStore = new SidecarStore(
    adapter,
    vi.fn(),
    memoryStorage(),
    book,
    "cofre",
  );
  const tabletStore = new SidecarStore(
    adapter,
    vi.fn(),
    memoryStorage(),
    book,
    "cofre",
  );
  await pcStore.open();
  await tabletStore.open();
  const pc = new Editor([], pcStore.device, (c) => pcStore.change(c));
  const tablet = new Editor([], tabletStore.device, (c) =>
    tabletStore.change(c),
  );
  for (let i = 0; i < 100; i++) {
    await pc.draw({ page: 7, points: handwriting() });
    await tablet.draw({ page: 7, points: handwriting() });
  }
  await pcStore.flush();
  await tabletStore.flush();
  await pcStore.flush();

  // Cada aparelho reabre o arquivo sincronizado e apaga parte da tinta do
  // outro, enquanto o outro apaga a própria. Os conjuntos se sobrepõem.
  const pcIds = pc.strokes.map((s) => s.strokeId);
  const reopenPc = new Editor(
    (await pcStore.open()) as Entry[],
    pcStore.device,
    (c) => pcStore.change(c),
  );
  const reopenTablet = new Editor(
    (await tabletStore.open()) as Entry[],
    tabletStore.device,
    (c) => tabletStore.change(c),
  );
  expect(reopenPc.strokes).toHaveLength(200);
  expect(reopenTablet.strokes).toHaveLength(200);
  await reopenTablet.erase(pcIds.slice(0, 50));
  await reopenPc.erase(pcIds.slice(25, 75));
  await reopenPc.draw({ page: 7, points: handwriting() });
  await tabletStore.flush();
  await pcStore.flush();

  const final = decode(files.get(pcStore.path)!, book);
  expect(final.size).toBe(201);
  expect(active(final.values())).toHaveLength(201 - 75);
  expect(active(await tabletStore.open())).toHaveLength(126);
  expect(active(await pcStore.open())).toHaveLength(126);
  expect(
    encode(merge([...final.values()].reverse()), book) ===
      files.get(pcStore.path),
  ).toBe(true);
});

it("gera identificadores únicos em 10.000 traços", () => {
  const ids = new Set(Array.from({ length: 10_000 }, newId));
  expect(ids.size).toBe(10_000);
});
