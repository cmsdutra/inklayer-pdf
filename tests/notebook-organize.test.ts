// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import type { TFile } from "obsidian";
import { createEntry } from "../src/document";
import { newNotebook, readNotebook, NotebookStore } from "../src/notebook";
import {
  notebookName,
  organize,
  organizeFile,
  pageNumbers,
} from "../src/notebook-organize";
import { property } from "../src/notebook-properties";

afterEach(() => localStorage.clear());

function sampleBook() {
  const book = newNotebook();
  book.version = 2;
  book.pages = Array.from({ length: 5 }, (_, i) => {
    const page = newNotebook().pages[0];
    page.paper = property("grid");
    page.source = property({
      path: "Estudo.pdf",
      page: 10 + i,
      fingerprint: "sha256-64kb:" + "a".repeat(64) + ":size:40",
    });
    page.strokes.push(
      createEntry({ page: i + 1, points: [[0.5, 0.5, 0.4]] }, "teste"),
    );
    if (i === 3) page.strokes[0].deletedAt = page.strokes[0].createdAt;
    return page;
  });
  return book;
}

it("valida seleção, deduplica intervalos e rejeita caminhos de destino", () => {
  expect([...pageNumbers("2, 2-4, 5", 5)]).toEqual([2, 3, 4, 5]);
  for (const invalid of [
    "",
    "0",
    "3-2",
    "1,",
    "-1",
    "1.5",
    "6",
    "1-9999999999",
  ])
    expect(() => pageNumbers(invalid, 5)).toThrow();
  for (const name of ["../fora", "a/b", "a\\b", "  ", ".ink"])
    expect(() => notebookName(name)).toThrow();
  expect(notebookName(" Resoluções.ink ")).toBe("Resoluções.ink");
});

it("exclui a primeira e a última, recupera em ordem inversa após reabrir e preserva o conteúdo", () => {
  const book = sampleBook();
  const roundTrip = (data: unknown) => readNotebook(JSON.stringify(data));
  const first = roundTrip(
    organize(book, { kind: "delete", number: 1 }).original,
  );
  expect(first.pages[0].strokes[0].page).toBe(1);
  const last = roundTrip(
    organize(first, { kind: "delete", number: 4 }).original,
  );
  const restored = organize(
    roundTrip(organize(last, { kind: "restore" }).original),
    { kind: "restore" },
  ).original;
  expect(restored.pages).toEqual(book.pages);
  expect(() =>
    organize(newNotebook(), { kind: "delete", number: 1 }),
  ).toThrow();
  expect(() =>
    roundTrip({ ...first, removed: [{ page: first.pages[0], position: 1 }] }),
  ).toThrow();
});

it("move folhas em ordem original preservando traços apagados, fundos e vínculos", () => {
  const book = sampleBook();
  const { original, created } = organize(book, {
    kind: "move",
    range: "4, 2-3",
    name: "Parte",
  });
  expect(created!.id).not.toBe(book.id);
  expect(created!.pages.map((p) => p.id)).toEqual(
    book.pages.slice(1, 4).map((p) => p.id),
  );
  expect(created!.pages.map((p) => p.source?.value?.page)).toEqual([
    11, 12, 13,
  ]);
  expect(created!.pages[2].paper?.value).toBe("grid");
  expect(created!.pages[2].strokes[0].deletedAt).toBeTruthy();
  for (const result of [original, created])
    expect(readNotebook(JSON.stringify(result))).toEqual(result);
  expect(original.pages.map((p) => p.strokes[0].page)).toEqual([1, 2]);
  expect(() =>
    organize(book, { kind: "move", range: "1-5", name: "Tudo" }),
  ).toThrow();
});

function fixture() {
  const file = { path: "Pasta/Original.ink" } as TFile;
  const files = new Map([[file.path, JSON.stringify(sampleBook())]]);
  const vault = {
    read: async (f: TFile) => files.get(f.path)!,
    create: async (path: string, data: string) => {
      files.set(path, data);
      return { path } as TFile;
    },
    getAbstractFileByPath: (path: string) => (files.has(path) ? file : null),
    process: async (f: TFile, change: (raw: string) => string) => {
      const data = change(files.get(f.path)!);
      files.set(f.path, data);
      return data;
    },
  };
  const store = new NotebookStore(
    readNotebook(files.get(file.path)!),
    "teste",
    (change) => vault.process(file, change),
    vi.fn(),
    1000,
  );
  return { file, files, vault, store };
}

it("copia com UUIDs próprios e consolida a escrita pendente antes de separar", async () => {
  const { file, vault, store } = fixture();
  const stroke = createEntry({ page: 2, points: [[0.1, 0.2, 0.3]] }, "teste");
  await store.save([stroke]);
  const result = await organizeFile(vault, file, store, {
    kind: "copy",
    range: "2",
    name: "Outra",
  });
  expect(result.path).toBe("Pasta/Outra.ink");
  const copy = readNotebook(await vault.read({ path: result.path } as TFile));
  expect(copy.pages[0].id).not.toBe(store.pages[1].id);
  expect(copy.pages[0].strokes[1]).toEqual({ ...stroke, page: 1 });
  expect(readNotebook(await vault.read(file)).pages).toHaveLength(5);
  await expect(
    organizeFile(vault, file, store, {
      kind: "move",
      range: "1",
      name: "Outra",
    }),
  ).rejects.toThrow(/existe/);
});

it("preserva o original se a cópia falhar na conferência ou houver uma edição concorrente", async () => {
  for (const conflict of [true, false]) {
    const { file, files, vault, store } = fixture();
    const before = files.get(file.path)!;
    const read = vault.read;
    vault.read = async (f) => {
      if (f.path === file.path) return read(f);
      if (!conflict) return "";
      files.set(file.path, before + " ");
      return read(f);
    };
    await expect(
      organizeFile(vault, file, store, {
        kind: "move",
        range: "1",
        name: "Outra",
      }),
    ).rejects.toThrow();
    expect(files.get(file.path)).toBe(before + (conflict ? " " : ""));
  }
});
