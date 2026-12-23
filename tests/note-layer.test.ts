// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createEntry } from "../src/document";
import { NoteBoard, type Note } from "../src/notes";
import { NoteLayer } from "../src/note-layer";
import { PdfViewerAdapter } from "../src/viewer";

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

// Página de 600 × 800 px na origem, como nos demais testes do leitor.
function setup(notes: Note[] = []) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    right: 600,
    bottom: 800,
    width: 600,
    height: 800,
  } as DOMRect);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const root = document.createElement("div");
  root.innerHTML =
    '<div class="page" data-page-number="1"></div>' +
    '<div class="page" data-page-number="2"></div>';
  document.body.appendChild(root);
  const highlight = createEntry(
    {
      page: 1,
      points: [],
      text: "trecho",
      rects: [[0.1, 0.1, 0.3, 0.05]],
      opacity: 0.35,
      color: "#ffde00",
    },
    "tablet",
  );
  const viewer = new PdfViewerAdapter(root, [highlight]);
  const saved: Note[][] = [];
  const board = new NoteBoard(notes, "tablet", async (n) => {
    saved.push(n);
  });
  const layer = new NoteLayer(
    root,
    board,
    (e) => viewer.pointOnPage(e),
    () => {},
    new AbortController().signal,
  );
  const pages = new Map(
    [...root.querySelectorAll<HTMLElement>(".page")].map((p) => [
      Number(p.dataset.pageNumber),
      p,
    ]),
  );
  layer.sync(pages);
  const tap = (target: Element, x: number, y: number) => {
    const down = new MouseEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
    });
    target.dispatchEvent(down);
    target.dispatchEvent(
      new MouseEvent("click", { bubbles: true, clientX: x, clientY: y }),
    );
    return down;
  };
  return { root, layer, board, saved, highlight, pages, tap, viewer };
}

it("cria post-it vinculado a um grifo ao tocar sobre ele", () => {
  vi.useFakeTimers();
  const { root, layer, saved, highlight, pages, tap } = setup();
  layer.toggleCreate();
  expect(layer.placing).toBe(true);
  const down = tap(pages.get(1)!, 120, 90);
  // O toque não inicia seleção de texto no leitor.
  expect(down.defaultPrevented).toBe(true);
  expect(layer.panel.hidden).toBe(false);
  expect(layer.panel.textContent).toContain("vinculado a um grifo");
  const field = layer.panel.querySelector("textarea")!;
  field.value = "Linha um\nação e opção";
  field.dispatchEvent(new Event("input"));
  vi.advanceTimersByTime(1000);
  expect(saved).toHaveLength(1);
  expect(saved[0][0]).toMatchObject({
    page: 1,
    anchor: [0.2, 0.1125],
    highlightId: highlight.strokeId,
    text: "Linha um\nação e opção",
  });
  const marker = root.querySelector<HTMLElement>(".inklayer-note-marker")!;
  expect(marker.style.left).toBe("20%");
  expect(marker.classList).toContain("inklayer-note-linked");
});

it("recolher e expandir não grava e as teclas não chegam ao leitor", () => {
  const { root, layer, board, saved } = setup();
  void board.create(2, [0.5, 0.5], "Texto");
  saved.length = 0;
  layer.render();
  const marker = root.querySelector<HTMLElement>(".inklayer-note-marker")!;
  marker.click();
  expect(layer.panel.hidden).toBe(false);
  const keys = vi.fn();
  root.addEventListener("keydown", keys);
  const field = layer.panel.querySelector("textarea")!;
  field.dispatchEvent(
    new KeyboardEvent("keydown", { key: "n", bubbles: true }),
  );
  expect(keys).not.toHaveBeenCalled();
  layer.close();
  marker.click();
  layer.close();
  expect(saved).toHaveLength(0);
});

it("descarta nota nova sem texto e não recria marcadores sem mudança", () => {
  const { root, layer, saved, pages, tap } = setup();
  layer.toggleCreate();
  tap(pages.get(2)!, 300, 400);
  layer.close();
  expect(saved).toHaveLength(0);
  expect(root.querySelector(".inklayer-note-marker")).toBeNull();
  const host = root.querySelector<HTMLElement>(".inklayer-notes")!;
  const observer = vi.fn();
  new MutationObserver(observer).observe(root, {
    childList: true,
    subtree: true,
  });
  layer.render();
  layer.render();
  return Promise.resolve().then(() => {
    expect(observer).not.toHaveBeenCalled();
    expect(host.isConnected).toBe(true);
  });
});

it("move a nota apenas dentro da mesma página", () => {
  const { layer, board, saved, pages, tap, root } = setup();
  void board.create(1, [0.5, 0.5], "Mover");
  layer.render();
  root.querySelector<HTMLElement>(".inklayer-note-marker")!.click();
  const move = [...layer.panel.querySelectorAll("button")].find(
    (b) => b.textContent === "Mover",
  )!;
  move.click();
  tap(pages.get(2)!, 60, 80);
  expect(layer.placing).toBe(true);
  tap(pages.get(1)!, 60, 80);
  expect(layer.placing).toBe(false);
  expect(saved[saved.length - 1][0].anchor).toEqual([0.1, 0.1]);
});

it("exige confirmação para excluir", () => {
  const { layer, board, root } = setup();
  void board.create(1, [0.5, 0.5], "Apagar");
  layer.render();
  root.querySelector<HTMLElement>(".inklayer-note-marker")!.click();
  const remove = [...layer.panel.querySelectorAll("button")].find(
    (b) => b.textContent === "Excluir",
  )!;
  remove.click();
  expect(board.active).toHaveLength(1);
  remove.click();
  expect(board.active).toHaveLength(0);
  expect(root.querySelector(".inklayer-note-marker")).toBeNull();
});
