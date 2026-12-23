// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import type { App } from "obsidian";
import { createEntry } from "../src/document";
import { createNote } from "../src/notes";
import { ExportView } from "../src/export-view";
import { ExportModal, exportNotePath } from "../src/export-modal";

const path = "Apostilas/Fluxo.pdf";
function highlight(page: number, text: string, color: string) {
  return createEntry(
    {
      page,
      points: [],
      text,
      rects: [[0.1, 0.2, 0.3, 0.02]],
      color,
      opacity: 0.35,
    },
    "tablet",
  );
}
const strokes = [
  highlight(2, "Amarelo", "#ffde00"),
  highlight(6, "Verde", "#00805e"),
];
const notes = [createNote(9, [0.5, 0.5], "Post-it", "tablet")];

it("filtra por cor, página e post-its e entrega o Markdown", () => {
  // O jsdom só dispara `change` em elementos ligados ao documento.
  const root = document.body.appendChild(document.createElement("div"));
  const view = new ExportView(root, path, strokes, notes);
  const onExport = vi.fn();
  view.onExport = onExport;
  const labels = [...root.querySelectorAll("label")].map((l) =>
    l.textContent!.trim(),
  );
  expect(labels).toEqual([
    "Amarelo",
    "Verde",
    "Post-its",
    "Da página",
    "até a página",
  ]);
  const [from, to] =
    root.querySelectorAll<HTMLInputElement>("input[type=number]");
  expect(to.value).toBe("9");
  const summary = () =>
    root.querySelector(".inklayer-export-summary")!.textContent;
  expect(summary()).toBe("2 grifo(s) e 1 post-it(s).");

  root.querySelector<HTMLInputElement>('[data-color="#ffde00"]')!.click();
  expect(summary()).toBe("1 grifo(s) e 1 post-it(s).");
  from.value = "7";
  from.dispatchEvent(new Event("input"));
  expect(summary()).toBe("0 grifo(s) e 1 post-it(s).");

  const send = [...root.querySelectorAll("button")].find(
    (b) => b.textContent === "Enviar à nota de destino",
  )!;
  send.click();
  expect(onExport).toHaveBeenCalledWith(
    "send",
    expect.stringContaining("> Post-it"),
  );
  expect(onExport.mock.calls[0][1]).not.toContain("Verde");

  // Sem post-its, nada sobra: os botões de entrega ficam desativados.
  const boxes = root.querySelectorAll<HTMLInputElement>("input[type=checkbox]");
  boxes[boxes.length - 1].click();
  expect(summary()).toBe("Nada a exportar com esses filtros.");
  expect(send.disabled).toBe(true);
  expect(root.querySelector("pre")!.textContent).toContain("# Anotações");
});

it("cria a nota ao lado do PDF sem sobrescrever outra", async () => {
  const existing = new Set([
    "Apostilas/Fluxo - anotações.md",
    "Apostilas/Fluxo - anotações 2.md",
  ]);
  expect(exportNotePath(path, (p) => existing.has(p))).toBe(
    "Apostilas/Fluxo - anotações 3.md",
  );

  const file = { path: "Apostilas/Fluxo - anotações.md" };
  const leaf = { openFile: vi.fn(async () => {}) };
  const app = {
    vault: {
      getAbstractFileByPath: () => null,
      create: vi.fn(async () => file),
    },
    workspace: { getLeaf: vi.fn(() => leaf) },
  };
  const modal = new ExportModal(
    app as unknown as App,
    path,
    strokes,
    notes,
    () => true,
  );
  modal.onOpen();
  const create = [...modal.contentEl.querySelectorAll("button")].find(
    (b) => b.textContent === "Criar nota",
  )!;
  create.click();
  await vi.waitFor(() => expect(leaf.openFile).toHaveBeenCalled());
  expect(app.vault.create).toHaveBeenCalledWith(
    "Apostilas/Fluxo - anotações.md",
    expect.stringContaining("## Página 6"),
  );
  expect(leaf.openFile).toHaveBeenCalledWith(file, { active: false });
});

it("usa os modelos das configurações na prévia e no resultado", () => {
  const root = document.createElement("div");
  const view = new ExportView(
    root,
    path,
    [highlight(2, "Caixa operacional", "#ffde00")],
    [],
    new Date("2026-12-21T12:00:00Z"),
    {
      highlight: "- {{text}} (p. {{page}}, {{color}})",
      bare: "- {{link}}",
      comment: "- {{note}}",
    },
  );
  const onExport = vi.fn();
  view.onExport = onExport;
  expect(root.textContent).toContain("- Caixa operacional (p. 2, Amarelo)");
  [...root.querySelectorAll("button")]
    .find((b) => b.textContent === "Copiar")!
    .click();
  expect(onExport.mock.calls[0][1]).toContain(
    "- Caixa operacional (p. 2, Amarelo)",
  );
});
