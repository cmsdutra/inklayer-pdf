import { expect, it } from "vitest";
import { createEntry } from "../src/document";
import { createNote } from "../src/notes";
import { exportAnnotations, fill } from "../src/export";

const path = "Apostilas/Fluxo de Caixa.pdf";
const date = new Date("2026-12-21T12:00:00Z");

function highlight(page: number, y: number, text: string, color = "#ffde00") {
  return createEntry(
    {
      page,
      points: text ? [] : [[0.1, y, 0.5]],
      text: text || null,
      rects: text ? [[0.1, y, 0.3, 0.02]] : undefined,
      selection: text ? [1, 0, 1, 9] : undefined,
      color,
      opacity: 0.35,
    },
    "tablet",
  );
}

function sample() {
  const quote = highlight(3, 0.2, "Caixa líquido\nno período");
  const green = highlight(3, 0.6, "Depreciação", "#00805e");
  const free = highlight(5, 0.4, "");
  const removed = {
    ...highlight(4, 0.1, "Apagado"),
    deletedAt: date.toISOString(),
  };
  const pen = createEntry({ page: 3, points: [[0.5, 0.5, 0.5]] }, "tablet");
  const strokes = [green, free, removed, pen, quote];
  const notes = [
    createNote(3, [0.5, 0.2], "Comparar com o DRE", "tablet", quote.strokeId),
    createNote(3, [0.5, 0.6], "Ver nota 4", "tablet", green.strokeId),
    createNote(1, [0.5, 0.5], "Ideia geral", "tablet"),
    createNote(4, [0.5, 0.1], "Órfão", "tablet", removed.strokeId),
    {
      ...createNote(2, [0.5, 0.5], "Excluído", "tablet"),
      deletedAt: date.toISOString(),
    },
  ];
  return { strokes, notes };
}

it("gera material em ordem de leitura, sem exclusões nem duplicatas", () => {
  const { strokes, notes } = sample();
  const result = exportAnnotations(path, strokes, notes, { date });
  expect(result).toMatchObject({ highlights: 3, notes: 4 });
  expect(result.markdown).toBe(
    [
      "# Anotações de Fluxo de Caixa",
      "",
      "Fonte: [[Apostilas/Fluxo de Caixa.pdf|Fluxo de Caixa]] · exportado em 2026-12-21 · 3 grifo(s), 4 post-it(s)",
      "",
      "## Página 1",
      "",
      "> [!note] Comentário:",
      "> Ideia geral",
      "> \\- [[Apostilas/Fluxo de Caixa.pdf#page=1|p. 1]]",
      "",
      "## Página 3",
      "",
      "> [!quote] Trecho Destacado (Amarelo)",
      "> Caixa líquido",
      "> no período",
      "> \\- [[Apostilas/Fluxo de Caixa.pdf#page=3&selection=1,0,1,9|p. 3]]",
      "",
      "> [!note] Comentário:",
      "> Comparar com o DRE",
      "> \\- [[Apostilas/Fluxo de Caixa.pdf#page=3|p. 3]]",
      "",
      "> [!quote] Trecho Destacado (Verde)",
      "> Depreciação",
      "> \\- [[Apostilas/Fluxo de Caixa.pdf#page=3&selection=1,0,1,9|p. 3]]",
      "",
      "> [!note] Comentário:",
      "> Ver nota 4",
      "> \\- [[Apostilas/Fluxo de Caixa.pdf#page=3|p. 3]]",
      "",
      "## Página 4",
      "",
      "> [!note] Comentário:",
      "> Órfão",
      "> \\- [[Apostilas/Fluxo de Caixa.pdf#page=4|p. 4]]",
      "",
      "## Página 5",
      "",
      "- Grifo Amarelo sem texto: [[Apostilas/Fluxo de Caixa.pdf#page=5|p. 5]]",
      "",
    ].join("\n"),
  );
});

it("filtra por cor e páginas e omite post-its quando pedido", () => {
  const { strokes, notes } = sample();
  const green = exportAnnotations(path, strokes, notes, {
    colors: ["#00805E"],
    date,
  });
  // O comentário do grifo amarelo sai junto com ele.
  expect(green.markdown).not.toContain("Comparar com o DRE");
  expect(green.markdown).toContain("Ver nota 4");
  expect(green.markdown).toContain("Ideia geral");
  expect(green).toMatchObject({ highlights: 1, notes: 3 });

  const range = exportAnnotations(path, strokes, notes, {
    from: 3,
    to: 4,
    notes: false,
    date,
  });
  expect(range).toMatchObject({ highlights: 2, notes: 0 });
  expect(range.markdown).not.toContain("## Página 1");
  expect(range.markdown).not.toContain("## Página 5");
});

it("aceita modelos próprios e não substitui chaves digitadas no texto", () => {
  const { strokes, notes } = sample();
  const result = exportAnnotations(path, strokes, [], {
    from: 3,
    to: 3,
    date,
    templates: {
      highlight: "- {{color}} p. {{page}}: {{text}} ({{link}})",
      bare: "- {{page}}",
      comment: "{{note}}",
    },
  });
  expect(result.markdown).toContain(
    "- Verde p. 3: Depreciação ([[Apostilas/Fluxo de Caixa.pdf#page=3&selection=1,0,1,9|p. 3]])",
  );
  void notes;
  expect(fill("> {{note}} {{outro}}", { note: "a {{page}}\n\nb" })).toBe(
    "> a {{page}}\n>\n> b {{outro}}",
  );
});

it("exporta 500 páginas com 100 grifos em menos de 1 s", () => {
  const strokes = Array.from({ length: 100 }, (_, i) =>
    highlight(((i * 5) % 500) + 1, (i % 10) / 10, "Trecho " + i),
  );
  const notes = Array.from({ length: 50 }, (_, i) =>
    createNote(i * 10 + 1, [0.5, 0.5], "Nota " + i, "tablet"),
  );
  const start = performance.now();
  const result = exportAnnotations(path, strokes, notes, { date });
  expect(performance.now() - start).toBeLessThan(1000);
  expect(result).toMatchObject({ highlights: 100, notes: 50 });
});
