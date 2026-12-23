// @vitest-environment jsdom
import { SidecarStore, decode, sample } from "./sample";
import { beforeEach, it, expect, vi } from "vitest";
import { Catalog, pathFor } from "../src/catalog";
import { Editor, History, intersects } from "../src/editor";
import { createEntry, inkOf } from "../src/document";
import { fakeVault } from "./vault";
import type { Stroke } from "../src/ink";

const line: Stroke = {
  page: 178,
  color: "#cd3535",
  width: 0.003,
  points: [
    [0.3, 0.5, 0.1],
    [0.7, 0.5, 0.43],
  ],
};
const book = "Biblioteca/Estudo.pdf";
beforeEach(() => localStorage.clear());

it("distingue cópias, preserva o vínculo ao renomear e reabre a página 178", async () => {
  const { adapter, files } = fakeVault();
  const catalog = new Catalog(adapter);
  const size = (await adapter.readBinary(book)).byteLength;
  const doc = await catalog.identify(book, size, 1, 178);
  const copy = await catalog.identify("Outra.pdf", size, 1, 178);
  expect(copy.documentId).not.toBe(doc.documentId);
  expect(
    (await new Catalog(adapter).identify(book, size, 2, null)).documentId,
  ).toBe(doc.documentId);
  const store = new SidecarStore(adapter, vi.fn(), localStorage, doc);
  await store.open();
  await store.add(line);
  await store.flush();
  expect(files.size).toBe(1);
  expect(decode(files.get(pathFor(doc))!, doc).size).toBe(1);
  await catalog.moved("Biblioteca", "Renomeada");
  const fresh = new Catalog(adapter);
  const moved = await fresh.identify("Renomeada/Estudo.pdf", size, 2, 178);
  expect(moved.documentId).toBe(doc.documentId);
  expect((await fresh.identify(book, size, 2, 178)).documentId).not.toBe(
    doc.documentId,
  );
  const reopened = new SidecarStore(adapter, vi.fn(), localStorage, moved);
  expect(await reopened.open()).toEqual([expect.objectContaining(line)]);
  await expect(fresh.identify(moved.pdfPath, size, 2, 177)).rejects.toThrow(
    "paginação",
  );
});
it("isola o diário de dois PDFs", async () => {
  const { adapter, files } = fakeVault();
  const catalog = new Catalog(adapter);
  const size = (await adapter.readBinary(book)).byteLength;
  const a = await catalog.identify(book, size, 1, null);
  const b = await catalog.identify("outra.pdf", size, 1, null);
  const first = new SidecarStore(adapter, vi.fn(), localStorage, a);
  await first.open();
  await first.add(line);
  const second = new SidecarStore(adapter, vi.fn(), localStorage, b);
  expect(await second.open()).toHaveLength(0);
  await first.flush();
  expect(files.has(pathFor(b))).toBe(false);
});
it("detecta cruzamentos, aproximações e pontos isolados sem apagar traços distantes", () => {
  const s = createEntry(line, "tablet");
  const box = new DOMRect(0, 0, 600, 800);
  expect(intersects(s, [0.5, 0.2, 1], [0.5, 0.8, 1], box)).toBe(true);
  expect(intersects(s, [0.6, 0.51, 1], [0.6, 0.51, 1], box)).toBe(true);
  expect(intersects(s, [0.3, 0.6, 1], [0.3, 0.9, 1], box)).toBe(false);
  expect(
    intersects(
      { ...s, points: [[0.3, 0.5, 1]] },
      [0.3, 0.5, 1],
      [0.3, 0.5, 1],
      box,
    ),
  ).toBe(true);
});
it("desfaz a borracha em grupo após reabrir e invalida o refazer ao escrever", async () => {
  const { adapter } = fakeVault();
  const doc = {
    ...sample,
    pdfPath: book,
    pageCount: 178,
    documentId: crypto.randomUUID(),
  };
  const store = new SidecarStore(adapter, vi.fn(), localStorage, doc);
  await store.open();
  const history = new History();
  const editor = new Editor(
    [],
    "tablet",
    (entries) => store.change(entries),
    history,
  );
  await editor.draw(line);
  await editor.draw(line);
  await editor.erase(editor.strokes.map((s) => s.strokeId));
  await store.flush();
  expect(await store.open()).toHaveLength(0);
  const reopened = new Editor(
    inkOf(store.entries()),
    "tablet",
    (entries) => store.change(entries),
    history,
  );
  await reopened.step("undo");
  expect(reopened.strokes.map((s) => s.revision)).toEqual([3, 3]);
  await reopened.step("redo");
  expect(reopened.strokes).toHaveLength(0);
  await reopened.step("undo");
  await reopened.draw(line);
  expect(history.redo).toHaveLength(0);
  await store.flush();
  expect(await store.open()).toHaveLength(3);
});

it("não descarta a exclusão feita durante a gravação do traço", async () => {
  const { adapter } = fakeVault();
  const store = new SidecarStore(adapter, vi.fn());
  await store.open();
  const entry = createEntry({ ...line, page: 1 }, store.device);
  await store.change([entry]);
  const write = adapter.write;
  adapter.write = async (path, data) => {
    await store.change([{ ...entry, revision: 2, deletedAt: entry.updatedAt }]);
    await write(path, data);
  };
  await store.flush();
  expect(store.count).toBe(1);
  await store.flush();
  expect(await store.open()).toHaveLength(0);
  expect(store.entries()[0].revision).toBe(2);
});
