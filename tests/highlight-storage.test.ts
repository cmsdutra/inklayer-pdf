// @vitest-environment jsdom
import { SidecarStore, decode, encode, sample, sidecar } from "./sample";
import { beforeEach, expect, it, vi } from "vitest";
import { createEntry, merge } from "../src/document";
import { fakeVault } from "./vault";
import { Catalog } from "../src/catalog";
import { Editor, intersects } from "../src/editor";

beforeEach(() => localStorage.clear());
const pen = createEntry({ page: 6, points: [[0.1, 0.5, 0.3]] }, "pc");
const free = createEntry(
  { page: 6, points: [[0.2, 0.5, 0.4]], opacity: 0.35, color: "#ffde00" },
  "tablet",
);
const guided = createEntry(
  {
    page: 6,
    points: [],
    text: "fluxo de caixa",
    selection: [1, 0, 2, 5],
    rects: [
      [0.2, 0.3, 0.4, 0.05],
      [0.2, 0.4, 0.1, 0.05],
    ],
    opacity: 0.35,
    color: "#00805e",
  },
  "tablet",
);
const old = encode(merge([pen, free]));

it("lê v1 sem regravar e migra com backup, preservando traços e exclusões", async () => {
  const { adapter, files } = fakeVault();
  files.set(sidecar, old);
  const store = new SidecarStore(adapter, vi.fn());
  expect(await store.open()).toHaveLength(2);
  expect(files.get(sidecar)).toBe(old);
  expect(files.size).toBe(1);
  await store.change([guided]);
  await store.flush();
  const backup = [...files.keys()].find((path) => path.endsWith(".v1.backup"))!;
  expect(files.get(backup)).toBe(old);
  const raw = files.get(sidecar)!;
  const doc = JSON.parse(raw);
  expect(doc.version).toBe(2);
  expect(Object.keys(doc.pages[6].strokes)).toEqual([pen.strokeId]);
  expect(doc.pages[6].highlights[free.strokeId]).toMatchObject({
    text: null,
    points: free.points,
  });
  expect(decode(raw).get(guided.strokeId)).toEqual(guided);
  const pc = new SidecarStore(adapter, vi.fn());
  await pc.open();
  const deleted = { ...free, revision: 2, deletedAt: free.updatedAt };
  await store.change([deleted]);
  await store.flush();
  const other = createEntry(
    { page: 1, points: [[0, 0, 0.5]], text: null, opacity: 0.35 },
    "pc",
  );
  await pc.change([other]);
  await pc.flush();
  const records = decode(files.get(sidecar)!);
  expect(records.size).toBe(4);
  expect(records.get(free.strokeId)?.deletedAt).toBe(free.updatedAt);
  expect(records.get(pen.strokeId)).toEqual(pen);
  expect(records.get(guided.strokeId)).toEqual(guided);
  expect(files.size).toBe(2);
  expect(merge(records.values(), decode(old).values()).size).toBe(4);
});

it.each(["backup", "concorrência"])(
  "preserva o diário e o original após falha de %s",
  async (mode) => {
    const { adapter, files } = fakeVault();
    files.set(sidecar, old);
    const store = new SidecarStore(adapter, vi.fn());
    await store.open();
    await store.change([guided]);
    const changed = old + "\n";
    const write = adapter.write;
    adapter.write = async (path, content) => {
      if (mode === "concorrência") files.set(sidecar, changed);
      await write(path, mode === "backup" ? "" : content);
    };
    await expect(store.flush()).rejects.toThrow(/Backup|migração/);
    expect(files.get(sidecar)).toBe(mode === "backup" ? old : changed);
    expect(store.count).toBe(1);
    adapter.write = write;
    const recovered = new SidecarStore(adapter, vi.fn());
    expect(await recovered.open()).toContainEqual(guided);
    expect(decode(files.get(sidecar)!).size).toBe(3);
  },
);

it("reconhece o vínculo v2 depois da renomeação", async () => {
  const { adapter, files } = fakeVault();
  const catalog = new Catalog(adapter);
  const size = (await adapter.readBinary(sample.pdfPath)).byteLength;
  const doc = await catalog.identify("A.pdf", size, 1, 6);
  const store = new SidecarStore(adapter, vi.fn(), localStorage, doc);
  files.set(store.path, encode(merge([guided]), doc));
  await catalog.moved("A.pdf", "B.pdf");
  const moved = await catalog.identify("B.pdf", size, 2, 6);
  expect(moved).toMatchObject({ version: 2, documentId: doc.documentId });
  expect(
    await new SidecarStore(adapter, vi.fn(), localStorage, moved).open(),
  ).toEqual([guided]);
});

it("rejeita campos de grifo inválidos e coleções ainda sem suporte", () => {
  const doc = JSON.parse(encode(merge([guided])));
  const page = doc.pages[6];
  for (const change of [
    { rects: [[0, 0, 2, 1]] },
    { text: " " },
    { color: "azul" },
    { selection: [5, 1, 2, 4] },
    { points: [[1, 0, 1]] },
  ]) {
    const { page: number, ...item } = guided;
    doc.pages[number].highlights[guided.strokeId] = { ...item, ...change };
    expect(() => decode(JSON.stringify(doc))).toThrow();
    page.highlights[guided.strokeId] = item;
  }
  page.notes = { um: {} };
  expect(() => decode(JSON.stringify(doc))).toThrow();
});

it("apaga o grifo inteiro pelo cruzamento com uma linha e desfaz sem perder o texto", async () => {
  const box = { width: 100, height: 100 } as DOMRect;
  expect(intersects(guided, [0.25, 0, 1], [0.25, 1, 1], box)).toBe(true);
  expect(intersects(guided, [0, 0.38, 1], [1, 0.38, 1], box)).toBe(false);
  const editor = new Editor([guided], "pc", async () => {});
  await editor.erase([guided.strokeId]);
  expect(editor.strokes).toHaveLength(0);
  await editor.step("undo");
  expect(editor.strokes[0]).toMatchObject({
    text: guided.text,
    rects: guided.rects,
    revision: 3,
  });
});
