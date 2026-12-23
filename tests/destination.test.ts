// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { MarkdownView, type Workspace } from "obsidian";
import { insertCitation, openNotes } from "../src/destination";
import { Session } from "../src/session";
import { Editor } from "../src/editor";
import { createEntry } from "../src/document";
import { NoteBoard } from "../src/notes";
import { DocumentState } from "../src/metrics";

function fixture() {
  const file = { path: "Estudo/Revisão.md" };
  let content = "AntesDepois";
  let at = 5;
  const editor = {
    getCursor: () => at,
    posToOffset: (offset: number) => offset,
    offsetToPos: (offset: number) => Math.min(offset, content.length),
    getRange: (a: number, b: number) => content.slice(a, b),
    listSelections: () => [{}],
    somethingSelected: () => false,
    replaceRange: vi.fn((value: string, pos: number) => {
      content = content.slice(0, pos) + value + content.slice(pos);
    }),
    setCursor: (pos: number) => {
      at = pos;
    },
  };
  const view = Object.assign(Object.create(MarkdownView.prototype), {
    file,
    editor,
    getMode: () => "source",
    app: { vault: { getFileByPath: () => file } },
  });
  const leaves = [{ view }];
  const workspace = { getLeavesOfType: () => leaves } as unknown as Workspace;
  return {
    file,
    editor,
    view,
    leaves,
    workspace,
    target: openNotes(workspace)[0],
    content: () => content,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
  localStorage.clear();
});

it("insere blocos consecutivos no cursor sem substituir o texto adjacente", () => {
  const { workspace, target, content } = fixture();
  insertCitation(workspace, target, "> trecho");
  insertCitation(workspace, target, "> outro");
  expect(content()).toBe("Antes\n\n> trecho\n\n> outro\n\nDepois");
});

it.each(["fechada", "trocada", "renomeada", "leitura", "seleção", "cursores"])(
  "protege o destino com alteração de estado: %s",
  (condition) => {
    const { workspace, target, editor, leaves, view, file } = fixture();
    if (condition === "fechada") leaves.pop();
    if (condition === "trocada") view.file = { path: file.path };
    if (condition === "renomeada") file.path = "Outra.md";
    if (condition === "leitura") view.getMode = () => "preview";
    if (condition === "seleção") editor.somethingSelected = () => true;
    if (condition === "cursores") editor.listSelections = () => [{}, {}];
    expect(() => insertCitation(workspace, target, "texto")).toThrow();
    expect(editor.replaceRange).not.toHaveBeenCalled();
  },
);

it("só envia por botão, mesmo com preferência antiga de Auto-copy", () => {
  const { workspace, editor, content } = fixture();
  localStorage.setItem("inklayer-pdf:auto-copy", "true");
  const writeText = vi.fn();
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const root = document.createElement("div");
  document.body.append(root);
  root.innerHTML =
    '<div class="page" data-page-number="4"><div class="textLayer"><span data-idx="9">trecho</span></div></div>';
  const session = new Session(
    root,
    new Editor([], "pc", async () => {}),
    () => {},
    undefined,
    undefined,
    undefined,
    "Livro.pdf",
    workspace,
  );
  try {
    const node = root.querySelector(".textLayer span")!.firstChild!;
    document.getSelection()!.setBaseAndExtent(node, 0, node, 6);
    document.dispatchEvent(new Event("selectionchange"));
    const trigger = root.querySelector<HTMLButtonElement>(".inklayer-trigger")!;
    trigger.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    trigger.click();
    document.getSelection()?.removeAllRanges();
    const select = root.querySelector<HTMLSelectElement>(
      ".inklayer-destination",
    )!;
    select.selectedIndex = 1;
    select.dispatchEvent(new Event("change"));
    expect(editor.replaceRange).not.toHaveBeenCalled();
    const send = [...root.querySelectorAll(".inklayer-tools button")].find(
      (b) => b.textContent === "Enviar à nota",
    ) as HTMLButtonElement;
    send.click();
    send.click();
    expect(content()).toContain(
      "> [!quote] Trecho Destacado\n> trecho\n> \\- [[Livro.pdf#page=4&selection=9,0,9,6|p. 4]]",
    );
    expect(editor.replaceRange).toHaveBeenCalledOnce();
    expect(writeText).not.toHaveBeenCalled();
  } finally {
    session.destroy();
  }
});

it("envia o post-it vinculado com a citação do grifo e um callout", async () => {
  const { workspace, editor, content } = fixture();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const root = document.createElement("div");
  document.body.append(root);
  root.innerHTML = '<div class="page" data-page-number="4"></div>';
  const highlight = createEntry(
    {
      page: 4,
      points: [],
      text: "trecho grifado",
      selection: [9, 0, 9, 14],
      rects: [[0.1, 0.1, 0.3, 0.05]],
      opacity: 0.35,
      color: "#ffde00",
    },
    "pc",
  );
  const board = new NoteBoard([], "pc", async () => {});
  const note = await board.create(
    4,
    [0.2, 0.12],
    "Primeira ideia\n\nSegunda",
    highlight.strokeId,
  );
  const state = new DocumentState();
  const session = new Session(
    root,
    new Editor([highlight], "pc", async () => {}),
    () => {},
    state,
    undefined,
    undefined,
    "Livro.pdf",
    workspace,
    board,
  );
  try {
    const panelSend = () =>
      [...session.notes.panel.querySelectorAll("button")].find(
        (b) => b.textContent === "Enviar à nota",
      )!;
    session.notes.open(note.noteId);
    // Sem destino escolhido, nada é inserido e o painel continua aberto.
    panelSend().click();
    expect(editor.replaceRange).not.toHaveBeenCalled();
    expect(session.notes.panel.hidden).toBe(false);
    state.destination = openNotes(workspace)[0];
    panelSend().click();
    expect(content()).toContain(
      "> [!quote] Trecho Destacado\n> trecho grifado\n" +
        "> \\- [[Livro.pdf#page=4&selection=9,0,9,14|p. 4]]\n\n" +
        "> [!note] Comentário:\n> Primeira ideia\n>\n> Segunda\n" +
        "> \\- [[Livro.pdf#page=4|p. 4]]",
    );
    expect(session.notes.panel.hidden).toBe(true);
  } finally {
    session.destroy();
  }
});

it("restaura a nota lembrada só se ela estiver aberta em edição", () => {
  const { workspace, view, leaves, content } = fixture();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const root = document.createElement("div");
  document.body.append(root);
  root.innerHTML = '<div class="page" data-page-number="2"></div>';
  let remembered: string | undefined = "Estudo/Revisão.md";
  const memory = {
    get: () => remembered,
    set: vi.fn((note?: string) => void (remembered = note)),
  };
  const state = new DocumentState();
  const session = new Session(
    root,
    new Editor([], "pc", async () => {}),
    () => {},
    state,
    undefined,
    undefined,
    "Livro.pdf",
    workspace,
    new NoteBoard([], "pc", async () => {}),
    memory,
  );
  try {
    // Sem abrir o menu: o envio já encontra a nota lembrada.
    expect(session.deliver("> um", "Teste")).toBe(true);
    expect(content()).toContain("> um");

    // A nota foi para Leitura: nada é escolhido no lugar dela.
    view.getMode = () => "preview";
    expect(session.deliver("> dois", "Teste")).toBe(false);
    expect(state.destination).toBeUndefined();
    view.getMode = () => "source";

    // Remover o vínculo no menu também esquece a nota.
    const trigger = root.querySelector<HTMLButtonElement>(".inklayer-trigger")!;
    trigger.click();
    const select = root.querySelector<HTMLSelectElement>(
      ".inklayer-destination",
    )!;
    expect(select.selectedIndex).toBe(1);
    select.selectedIndex = 0;
    select.dispatchEvent(new Event("change"));
    expect(memory.set).toHaveBeenLastCalledWith(undefined);
    expect(session.deliver("> três", "Teste")).toBe(false);

    // Uma outra nota aberta nunca é escolhida sozinha.
    remembered = "Outra.md";
    leaves.length = 0;
    expect(session.deliver("> quatro", "Teste")).toBe(false);
  } finally {
    session.destroy();
  }
});
