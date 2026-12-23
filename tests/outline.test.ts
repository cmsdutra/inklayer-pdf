import { expect, it } from "vitest";
import { createEntry, type Entry } from "../src/document";
import { createNote, editNote } from "../src/notes";
import { buildOutline, normalize, searchOutline } from "../src/outline";

function highlight(page: number, y: number, text: string, color = "#ffde00") {
  return createEntry(
    {
      page,
      points: [],
      text,
      rects: [[0.1, y, 0.3, 0.02]],
      selection: [0, 0, 0, 4],
      color,
      opacity: 0.35,
    },
    "tablet",
  );
}
function pen(page: number) {
  return createEntry({ page, points: [[0.5, 0.5, 0.5]] }, "tablet");
}

it("ordena por página e posição e conta rabiscos por página", () => {
  const top = highlight(2, 0.1, "Topo");
  const note = createNote(2, [0.4, 0.1], "Comentário", "tablet", top.strokeId);
  const outline = buildOutline(
    [highlight(2, 0.6, "Base", "#00805e"), top, pen(5), pen(5)],
    [note, createNote(1, [0.5, 0.9], "Primeira", "tablet")],
  );
  expect(outline.items.map((i) => i.text)).toEqual([
    "Primeira",
    "Topo",
    "Comentário",
    "Base",
  ]);
  expect(outline.items[2]).toMatchObject({ kind: "note", linked: true });
  expect(outline.items[1].selection).toEqual([0, 0, 0, 4]);
  expect(outline.pages).toEqual([
    { page: 1, highlights: 0, notes: 1, ink: 0 },
    { page: 2, highlights: 2, notes: 1, ink: 0 },
    { page: 5, highlights: 0, notes: 0, ink: 2 },
  ]);
  expect(outline.colors).toEqual(["#00805e", "#ffde00"]);
});

it("omite itens apagados e posiciona o grifo livre pelos pontos", () => {
  const free = createEntry(
    {
      page: 3,
      points: [
        [0.2, 0.7, 0.5],
        [0.4, 0.65, 0.5],
      ],
      text: null,
      opacity: 0.35,
      color: "#CD3535",
    },
    "tablet",
  );
  const erased: Entry = {
    ...highlight(3, 0.1, "Apagado"),
    deletedAt: new Date().toISOString(),
  };
  const removed = editNote(createNote(3, [0, 0], "x", "pc"), "pc", {
    deleted: true,
  });
  const outline = buildOutline([free, erased], [removed]);
  expect(outline.items).toHaveLength(1);
  expect(outline.items[0]).toMatchObject({
    text: "",
    top: 0.65,
    left: 0.2,
    color: "#cd3535",
  });
});

it("busca sem acentos, com todas as palavras, em grifos e post-its", () => {
  const outline = buildOutline(
    [highlight(1, 0.1, "Fluxo de Caixa: AÇÃO"), highlight(2, 0.1, "Caixa")],
    [createNote(4, [0, 0], "revisar a ação\nsegunda linha", "tablet")],
  );
  expect(normalize("Ação É")).toBe("acao e");
  const found = searchOutline(outline, { query: "  acao caixa " });
  expect(found.items.map((i) => i.page)).toEqual([1]);
  expect(found.pages.map((p) => p.page)).toEqual([1]);
  expect(searchOutline(outline, { query: "SEGUNDA" }).items[0].kind).toBe(
    "note",
  );
  expect(searchOutline(outline, { query: "inexistente" }).pages).toEqual([]);
});

it("filtra por cor ou só post-its e mantém o índice sem filtro", () => {
  const outline = buildOutline(
    [
      highlight(1, 0.1, "Amarelo"),
      highlight(1, 0.2, "Verde", "#00805e"),
      pen(9),
    ],
    [createNote(2, [0, 0], "Nota", "tablet")],
  );
  expect(searchOutline(outline)).toBe(outline);
  expect(
    searchOutline(outline, { only: "#00805e" }).items.map((i) => i.text),
  ).toEqual(["Verde"]);
  const notes = searchOutline(outline, { only: "notes", query: "nota" });
  expect(notes.items.map((i) => i.text)).toEqual(["Nota"]);
  expect(notes.pages.map((p) => p.page)).toEqual([2]);
});

it("indexa e busca 500 páginas com 100 grifos em menos de 100 ms", () => {
  const strokes: Entry[] = [];
  for (let i = 0; i < 100; i++)
    strokes.push(
      highlight(1 + ((i * 5) % 500), (i % 10) / 10, "Trecho número " + i),
    );
  for (let page = 1; page <= 500; page++) strokes.push(pen(page));
  const notes = Array.from({ length: 50 }, (_, i) =>
    createNote(1 + i * 10, [0.5, 0.5], "Comentário " + i, "tablet"),
  );
  const start = performance.now();
  const outline = buildOutline(strokes, notes);
  const found = searchOutline(outline, { query: "numero 42" });
  const elapsed = performance.now() - start;
  expect(found.items).toHaveLength(1);
  expect(found.items[0].page).toBe(211);
  expect(outline.pages).toHaveLength(500);
  expect(elapsed).toBeLessThan(100);
});
