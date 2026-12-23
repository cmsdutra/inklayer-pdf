// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createEntry, type Entry } from "../src/document";
import { Editor } from "../src/editor";
import { NoteBoard, createNote, type Note } from "../src/notes";
import { OutlinePanel, visibleLimit } from "../src/outline-panel";
import { Session } from "../src/session";
import { PdfViewerAdapter } from "../src/viewer";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function highlight(page: number, text: string, color = "#ffde00", y = 0.2) {
  return createEntry(
    {
      page,
      points: [],
      text,
      rects: [[0.1, y, 0.3, 0.02]],
      selection: [1, 0, 1, 5],
      color,
      opacity: 0.35,
    },
    "tablet",
  );
}

function panel(strokes: Entry[], notes: Note[] = []) {
  const jump = vi.fn();
  const outline = new OutlinePanel(
    () => ({ strokes, notes }),
    jump,
    new AbortController().signal,
  );
  document.body.appendChild(outline.panel);
  const search = outline.panel.querySelector("input")!;
  const type = (text: string) => {
    search.value = text;
    search.dispatchEvent(new Event("input"));
  };
  const rows = () =>
    [
      ...outline.panel.querySelectorAll<HTMLElement>(
        ".inklayer-outline-list > *",
      ),
    ].map((row) => row.textContent);
  return { outline, jump, search, type, rows };
}

it("lista páginas, grifos, post-its e rabiscos e salta ao tocar", () => {
  const pen = createEntry({ page: 7, points: [[0.5, 0.5, 0.5]] }, "pc");
  const { outline, jump, rows } = panel(
    [highlight(3, "Fluxo de caixa"), pen],
    [createNote(3, [0.5, 0.9], "Revisar\nsegunda linha", "pc")],
  );
  expect(outline.open).toBe(false);
  outline.toggle();
  expect(rows()).toEqual([
    "Página 3 · 1 grifo(s) · 1 post-it(s)",
    "Fluxo de caixa",
    "Post-it: Revisar",
    "Página 7 · 1 rabisco(s)",
  ]);
  expect(outline.panel.textContent).toContain(
    "2 páginas · 1 grifo · 1 post-it · 1 página com rabiscos",
  );
  const items = outline.panel.querySelectorAll<HTMLElement>(
    ".inklayer-outline-list button",
  );
  items[1].click();
  expect(jump).toHaveBeenLastCalledWith(
    3,
    expect.objectContaining({ kind: "highlight", text: "Fluxo de caixa" }),
  );
  items[3].click();
  expect(jump).toHaveBeenLastCalledWith(7);
});

it("busca sem acentos, filtra por cor e isola as teclas do leitor", () => {
  const { outline, type, rows, search } = panel(
    [highlight(1, "Ação imediata"), highlight(2, "Caixa", "#00805e")],
    [createNote(2, [0, 0], "Ação no post-it", "pc")],
  );
  outline.show();
  type("acao");
  expect(rows()).toEqual([
    "Página 1 · 1 grifo(s)",
    "Ação imediata",
    "Página 2 · 1 grifo(s) · 1 post-it(s)",
    "Post-it: Ação no post-it",
  ]);
  const chips = [
    ...outline.panel.querySelectorAll<HTMLButtonElement>(
      ".inklayer-outline-filters button",
    ),
  ];
  expect(chips.map((c) => c.textContent)).toEqual([
    "Tudo",
    "Post-its",
    "Amarelo",
    "Verde",
  ]);
  chips[1].click();
  expect(rows()).toEqual([
    "Página 2 · 1 grifo(s) · 1 post-it(s)",
    "Post-it: Ação no post-it",
  ]);
  type("inexistente");
  expect(rows()).toEqual(["Nenhuma anotação encontrada."]);
  const keys = vi.fn();
  document.body.addEventListener("keydown", keys);
  search.dispatchEvent(
    new KeyboardEvent("keydown", { key: "n", bubbles: true }),
  );
  expect(keys).not.toHaveBeenCalled();
  search.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  expect(outline.open).toBe(false);
  // A busca e o filtro permanecem ao reabrir.
  outline.show();
  expect(search.value).toBe("inexistente");
});

it("não recria a lista sem mudança e limita as linhas exibidas", () => {
  const strokes = Array.from({ length: visibleLimit + 5 }, (_, i) =>
    highlight(1 + i, "Grifo " + i),
  );
  const { outline } = panel(strokes);
  outline.show();
  expect(outline.panel.textContent).toContain(
    "Mais " +
      (visibleLimit / 2 + 5) +
      " resultados. Refine a busca para vê-los.",
  );
  const list = outline.panel.querySelector(".inklayer-outline-list")!;
  const observer = vi.fn();
  new MutationObserver(observer).observe(list, { childList: true });
  outline.refresh();
  return Promise.resolve().then(() => expect(observer).not.toHaveBeenCalled());
});

it("busca e desenha 500 páginas com 100 grifos em menos de 100 ms", () => {
  const strokes: Entry[] = [];
  for (let i = 0; i < 100; i++)
    strokes.push(highlight(1 + i * 5, "Trecho número " + i));
  for (let page = 1; page <= 500; page++)
    strokes.push(createEntry({ page, points: [[0.1, 0.1, 0.5]] }, "pc"));
  const { outline, type } = panel(strokes);
  outline.show();
  expect(
    outline.panel.querySelector(".inklayer-outline-list")!.children,
  ).toHaveLength(visibleLimit + 1);
  // O melhor de três descarta pausas da máquina alheias ao código medido.
  const times = [40, 41, 42].map((n) => {
    type("numero " + n);
    return outline.lastSearch;
  });
  expect(Math.min(...times)).toBeLessThan(100);
  expect(outline.panel.querySelectorAll(".inklayer-outline-item")).toHaveLength(
    1,
  );
});

it("rola o contêiner do leitor até a posição do item", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const root = document.createElement("div");
  root.innerHTML =
    '<div class="scroller" style="overflow-y: auto">' +
    '<div class="page" data-page-number="1"></div>' +
    '<div class="page" data-page-number="2"></div></div>';
  document.body.appendChild(root);
  const scroller = root.querySelector<HTMLElement>(".scroller")!;
  Object.defineProperty(scroller, "scrollHeight", { value: 2000 });
  Object.defineProperty(scroller, "clientHeight", { value: 600 });
  scroller.scrollTop = 100;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const page = Number(this.dataset.pageNumber);
      const top = page ? 50 + (page - 1) * 800 : 0;
      return { top, left: 0, width: 600, height: 800 } as DOMRect;
    },
  );
  const viewer = new PdfViewerAdapter(root, []);
  expect(viewer.reveal(2, 0.5)).toBe(true);
  // 100 + (850 - 0) + 0,5 × 800 - 600 / 3
  expect(scroller.scrollTop).toBe(1150);
  expect(viewer.reveal(9)).toBe(false);
  viewer.destroy();
});

it("no leitor, abre o post-it e prepara o grifo para Enviar à nota", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  Element.prototype.scrollIntoView = vi.fn();
  const root = document.createElement("div");
  root.innerHTML =
    '<div class="page" data-page-number="1"></div>' +
    '<div class="page" data-page-number="2"></div>';
  document.body.appendChild(root);
  const grifo = highlight(2, "Trecho guardado");
  const note = createNote(1, [0.5, 0.5], "Minha nota", "pc");
  const board = new NoteBoard([note], "pc", async () => {});
  const session = new Session(
    root,
    new Editor([grifo], "pc", async () => {}),
    () => {},
    undefined,
    undefined,
    undefined,
    "Pasta/Apostila.pdf",
    undefined,
    board,
  );
  const tools = root.querySelector<HTMLElement>(".inklayer-tools")!;
  root.querySelector<HTMLButtonElement>(".inklayer-trigger")!.click();
  [...tools.querySelectorAll("button")]
    .find((b) => b.textContent === "Anotações do PDF")!
    .click();
  expect(tools.hidden).toBe(true);
  const items = [
    ...root.querySelectorAll<HTMLElement>(".inklayer-outline-item"),
  ];
  expect(items.map((i) => i.textContent)).toEqual([
    "Post-it: Minha nota",
    "Trecho guardado",
  ]);
  items[0].click();
  expect(session.outline.open).toBe(false);
  const editor = root.querySelector<HTMLElement>(".inklayer-note-editor")!;
  expect(editor.hidden).toBe(false);
  expect(editor.querySelector("textarea")!.value).toBe("Minha nota");
  session.notes.close();
  // O grifo escolhido no painel passa a valer como seleção para a citação.
  const writeText = vi.fn(async () => {});
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  session.toggleOutline();
  root.querySelectorAll<HTMLElement>(".inklayer-outline-item")[1].click();
  expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(2);
  root.querySelector<HTMLButtonElement>(".inklayer-trigger")!.click();
  [...tools.querySelectorAll("button")]
    .find((b) => b.textContent === "Copiar citação")!
    .click();
  expect(writeText).toHaveBeenCalledWith(
    expect.stringContaining("Trecho guardado"),
  );
  expect(writeText).toHaveBeenCalledWith(
    expect.stringContaining("#page=2&selection=1,0,1,5"),
  );
  // A exportação parte do painel e do menu ⋯, e recolhe os dois.
  const onExport = (session.onExport = vi.fn());
  const press = (label: string) =>
    [...root.querySelectorAll("button")]
      .find((b) => b.textContent === label)!
      .click();
  session.toggleOutline();
  press("Exportar");
  expect(session.outline.open).toBe(false);
  if (tools.hidden) session.toggleMenu();
  press("Anotações para Markdown");
  expect(tools.hidden).toBe(true);
  press("Cópia do PDF com a tinta");
  expect(onExport.mock.calls).toEqual([["markdown"], ["markdown"], ["copy"]]);
  session.destroy();
  expect(root.querySelector(".inklayer-outline")).toBeNull();
});
