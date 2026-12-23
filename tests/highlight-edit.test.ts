// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { createEntry, type Entry } from "../src/document";
import { Editor } from "../src/editor";
import { Session } from "../src/session";
import { NoteBoard } from "../src/notes";
import { PdfViewerAdapter } from "../src/viewer";
import type { Stroke } from "../src/ink";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function guided(): Entry {
  return createEntry(
    {
      page: 1,
      points: [],
      text: "Fluxo de caixa",
      rects: [[0.1, 0.1, 0.4, 0.05]],
      selection: [0, 0, 0, 14],
      color: "#ffde00",
      opacity: 0.35,
    },
    "tablet",
  );
}

function free(): Entry {
  return createEntry(
    {
      page: 1,
      points: [
        [0.6, 0.6, 0.5],
        [0.8, 0.6, 0.5],
      ],
      text: null,
      color: "#00805e",
      width: 0.025,
      opacity: 0.35,
    },
    "tablet",
  );
}

it("edita a cor e o trecho como revisões novas e desfaz pelo histórico", async () => {
  const saved: Entry[][] = [];
  const original = guided();
  const editor = new Editor([original], "pc", async (entries) => {
    saved.push(entries);
  });
  await editor.edit(original.strokeId, { color: "#cd3535" });
  expect(editor.strokes[0]).toMatchObject({
    strokeId: original.strokeId,
    color: "#cd3535",
    revision: 2,
    deviceId: "pc",
    text: "Fluxo de caixa",
  });
  // Trecho refeito sobre página sem posição no texto: `selection` sai.
  await editor.edit(original.strokeId, {
    text: "Fluxo de caixa operacional",
    rects: [[0.1, 0.1, 0.6, 0.05]],
    selection: undefined,
  });
  expect(editor.strokes[0].text).toBe("Fluxo de caixa operacional");
  expect("selection" in editor.strokes[0]).toBe(false);
  expect(editor.history.undo).toHaveLength(2);

  await editor.step("undo");
  expect(editor.strokes[0]).toMatchObject({
    text: "Fluxo de caixa",
    selection: [0, 0, 0, 14],
    color: "#cd3535",
    revision: 4,
  });
  await editor.step("undo");
  expect(editor.strokes[0].color).toBe("#ffde00");
  await editor.step("redo");
  expect(editor.strokes[0].color).toBe("#cd3535");
  // Cada passo grava só o grifo alterado.
  expect(saved.every((batch) => batch.length === 1)).toBe(true);
  expect(saved[saved.length - 1][0].revision).toBe(6);

  await editor.erase([original.strokeId]);
  expect(editor.edit(original.strokeId, { color: "#000000" })).toBeUndefined();
});

function setup(strokes: Entry[]) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 600, 800),
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const root = document.createElement("div");
  root.innerHTML =
    '<div class="page" data-page-number="1"><span>texto</span></div>';
  document.body.appendChild(root);
  const persist = vi.fn(async (entries: Entry[]) => void entries);
  const created = vi.fn(async () => {});
  const board = new NoteBoard([], "tablet", created);
  const session = new Session(
    root,
    new Editor(strokes, "tablet", persist),
    () => {},
    undefined,
    undefined,
    undefined,
    "Apostilas/Fluxo.pdf",
    undefined,
    board,
  );
  const span = root.querySelector("span")!;
  /** Toque em Ler no ponto normalizado da página 600 × 800. */
  const tap = (x: number, y: number) => {
    const init = {
      bubbles: true,
      cancelable: true,
      clientX: x * 600,
      clientY: y * 800,
    };
    span.dispatchEvent(new MouseEvent("pointerdown", init));
    span.dispatchEvent(new MouseEvent("click", init));
  };
  const panel = root.querySelector<HTMLElement>(".inklayer-highlight-editor")!;
  const button = (label: string) =>
    [...panel.querySelectorAll("button")].find(
      (b) => b.textContent === label && !b.hidden,
    );
  return { root, session, persist, board, tap, panel, button };
}

it("abre o painel ao tocar no grifo, troca a cor e exclui com confirmação", () => {
  const highlight = guided();
  const { session, persist, tap, panel, button } = setup([highlight]);
  try {
    expect(panel.hidden).toBe(true);
    tap(0.2, 0.12);
    expect(panel.hidden).toBe(false);
    expect(panel.textContent).toContain("Página 1 · grifo");
    expect(panel.textContent).toContain("Fluxo de caixa");
    expect(
      panel
        .querySelector('[aria-label="Amarelo"]')!
        .getAttribute("aria-pressed"),
    ).toBe("true");
    panel.querySelector<HTMLButtonElement>('[aria-label="Vermelho"]')!.click();
    expect(persist).toHaveBeenLastCalledWith([
      expect.objectContaining({
        strokeId: highlight.strokeId,
        color: "#cd3535",
        revision: 2,
      }),
    ]);
    expect(
      panel
        .querySelector('[aria-label="Vermelho"]')!
        .getAttribute("aria-pressed"),
    ).toBe("true");
    // Excluir pede um segundo toque.
    button("Excluir")!.click();
    expect(persist).toHaveBeenCalledTimes(1);
    button("Confirmar exclusão")!.click();
    expect(persist).toHaveBeenLastCalledWith([
      expect.objectContaining({
        strokeId: highlight.strokeId,
        deletedAt: expect.any(String),
      }),
    ]);
    expect(panel.hidden).toBe(true);
    // O grifo apagado não abre mais o painel.
    tap(0.2, 0.12);
    expect(panel.hidden).toBe(true);
  } finally {
    session.destroy();
  }
});

it("oferece só cor, post-it e exclusão ao grifo livre e fecha ao tocar fora", () => {
  const { session, tap, panel, button } = setup([free()]);
  try {
    tap(0.7, 0.6);
    expect(panel.hidden).toBe(false);
    expect(panel.textContent).toContain("grifo livre");
    expect(button("Enviar à nota")).toBeUndefined();
    expect(button("Copiar citação")).toBeUndefined();
    expect(button("Ajustar trecho")).toBeUndefined();
    expect(button("Post-it")).toBeDefined();
    expect(button("Excluir")).toBeDefined();
    tap(0.3, 0.9);
    expect(panel.hidden).toBe(true);
  } finally {
    session.destroy();
  }
});

it("cria o post-it já vinculado ao grifo", () => {
  const highlight = guided();
  const { session, root, board, tap, button } = setup([highlight]);
  try {
    tap(0.2, 0.12);
    button("Post-it")!.click();
    const editor = root.querySelector<HTMLElement>(
      ".inklayer-note-editor:not(.inklayer-highlight-editor)",
    )!;
    expect(editor.hidden).toBe(false);
    expect(editor.textContent).toContain("vinculado a um grifo");
    const field = editor.querySelector("textarea")!;
    field.value = "Comparar com o DRE";
    [...editor.querySelectorAll("button")]
      .find((b) => b.textContent === "Recolher")!
      .click();
    expect(board.active).toEqual([
      expect.objectContaining({
        highlightId: highlight.strokeId,
        page: 1,
        anchor: [0.5, 0.1],
        text: "Comparar com o DRE",
      }),
    ]);
  } finally {
    session.destroy();
  }
});

it("refaz o trecho do mesmo grifo com um arrasto, inclusive com o dedo", () => {
  const highlight = guided();
  // O cálculo das palavras é testado em guided.test.ts. Aqui, o guia
  // devolve um trecho fixo conforme o arrasto avança.
  const guide = vi
    .spyOn(PdfViewerAdapter.prototype, "guided")
    .mockReturnValue((stroke: Stroke) => {
      stroke.text = "Fluxo de caixa operacional";
      stroke.rects = [[0.1, 0.1, 0.6, 0.05]];
      stroke.selection = [0, 0, 0, 26];
    });
  const { session, root, persist, tap, panel, button } = setup([highlight]);
  const input = root.querySelector<HTMLElement>(".inklayer-input")!;
  input.setPointerCapture = vi.fn();
  const drag = (type: string, pointerType: string) => {
    const e = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: 300,
      clientY: 90,
    });
    Object.assign(e, { pointerType, pointerId: 5, pressure: 0.5 });
    input.dispatchEvent(e);
  };
  try {
    tap(0.2, 0.12);
    button("Ajustar trecho")!.click();
    expect(input.hidden).toBe(false);
    expect(button("Cancelar ajuste")).toBeDefined();
    // Cancelar devolve a leitura sem gravar.
    button("Cancelar ajuste")!.click();
    expect(input.hidden).toBe(true);
    expect(persist).not.toHaveBeenCalled();

    button("Ajustar trecho")!.click();
    drag("pointerdown", "touch");
    drag("pointermove", "touch");
    drag("pointerup", "touch");
    expect(guide).toHaveBeenCalled();
    expect(persist).toHaveBeenCalledTimes(1);
    expect(persist).toHaveBeenLastCalledWith([
      expect.objectContaining({
        strokeId: highlight.strokeId,
        text: "Fluxo de caixa operacional",
        rects: [[0.1, 0.1, 0.6, 0.05]],
        selection: [0, 0, 0, 26],
        color: "#ffde00",
        revision: 2,
      }),
    ]);
    expect(input.hidden).toBe(true);
    expect(panel.hidden).toBe(false);
    expect(panel.textContent).toContain("Fluxo de caixa operacional");
    expect(button("Ajustar trecho")).toBeDefined();
  } finally {
    session.destroy();
  }
});
