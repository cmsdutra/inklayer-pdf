// @vitest-environment jsdom
import { afterEach, it, expect, vi } from "vitest";
import { FileView, Modal, type App, type TFile } from "obsidian";
import { pdfFingerprint } from "../src/catalog";
import {
  BookPdfs,
  notebooksForPdf,
  openPdf,
  type Actions,
} from "../src/notebook-links";
import { PdfViewerAdapter } from "../src/viewer";
import { newNotebook, readNotebook, NotebookStore } from "../src/notebook";
import { linkedPdfs, property, samePdf } from "../src/notebook-properties";
import { organize } from "../src/notebook-organize";
import { mountSheet } from "../src/notebook-sheet";
import { createEntry } from "../src/document";

const source = {
  path: "Pasta/Teste.pdf",
  page: 3,
  fingerprint: "sha256-64kb:" + "a".repeat(64) + ":size:4",
};
afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

it("prefere o indicador nativo e usa a maior área visível como alternativa", () => {
  const root = document.createElement("div");
  root.innerHTML =
    '<input class="pdf-page-input" value="3"><div class="page" data-page-number="3"></div><div class="page" data-page-number="4"></div>';
  root.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
  const [first, second] = root.querySelectorAll(".page");
  first.getBoundingClientRect = () => new DOMRect(0, -70, 100, 100);
  second.getBoundingClientRect = () => new DOMRect(0, 35, 100, 100);
  expect(PdfViewerAdapter.currentPage(root)).toBe(3);
  root.querySelector("input")!.remove();
  expect(PdfViewerAdapter.currentPage(root)).toBe(4);
  root.replaceChildren();
  expect(PdfViewerAdapter.currentPage(root)).toBeNull();
});

const pdf = { path: source.path, fingerprint: source.fingerprint };
function opener(initial = JSON.stringify(newNotebook())) {
  const file = { data: initial };
  const open = () =>
    new NotebookStore(
      readNotebook(file.data),
      "teste",
      async (change) => (file.data = change(file.data)),
      vi.fn(),
      500,
    );
  return { file, open };
}

it("valida o PDF vinculado e o marcador de página", () => {
  const book = newNotebook(source);
  // O caderno guarda o PDF, sem marcar a página de onde foi criado.
  expect(linkedPdfs(readNotebook(JSON.stringify(book)))).toEqual([pdf]);
  expect(book.pages[0].source).toBeUndefined();
  for (const patch of [
    { path: "../fora.pdf" },
    { path: "Pasta/Arquivo.md" },
    { fingerprint: "" },
  ])
    expect(() => newNotebook({ ...source, ...patch })).toThrow();
  const { open } = opener();
  for (const page of [0, 1.5])
    expect(() => open().setSource(1, { ...source, page })).toThrow();
  const link = book.pdfs![0];
  expect(() =>
    readNotebook(JSON.stringify({ ...book, pdfs: [link, link] })),
  ).toThrow("repetido");
  expect(samePdf(pdf, { ...pdf, path: "Outro.pdf" })).toBe(false);
});

it("vincula vários PDFs ao caderno e mescla duas abas pelo diário", async () => {
  const { file, open } = opener();
  const a = open();
  const stroke = createEntry({ page: 1, points: [[0.2, 0.3, 0.5]] }, "A");
  await a.save([stroke]);
  a.linkPdf(pdf);
  a.linkPdf({ ...pdf, path: "Lista.pdf" });
  // Interrupção antes da gravação: o diário recupera os vínculos.
  const b = open();
  expect(b.pdfs.map((item) => item.path)).toEqual([pdf.path, "Lista.pdf"]);
  b.unlinkPdf("Lista.pdf");
  await b.flush();
  // A gravação atrasada da outra aba não ressuscita o vínculo removido.
  await a.flush();
  const book = readNotebook(file.data);
  expect(linkedPdfs(book)).toEqual([pdf]);
  expect(book.pages[0].strokes).toEqual([stroke]);
  // O caderno separado continua ligado ao mesmo PDF.
  const { created } = organize(book, { kind: "copy", range: "1", name: "x" });
  expect(linkedPdfs(created!)).toEqual([pdf]);
});

it("reconhece cadernos só com marcadores e não os desvincula ao tirar o marcador", async () => {
  const old = newNotebook();
  old.pages[0].source = property(source);
  const { file, open } = opener(JSON.stringify(old));
  const store = open();
  expect(store.pdfs).toEqual([pdf]);
  store.setSource(1, null);
  expect(store.pages[0].source?.value).toBeNull();
  expect(store.pdfs).toEqual([pdf]);
  // Desvincular o PDF retira também os marcadores.
  store.setSource(1, { ...source, page: 7 });
  store.unlinkPdf(pdf.path);
  await store.flush();
  const book = readNotebook(file.data);
  expect(book.pages[0].source?.value).toBeNull();
  expect(linkedPdfs(book)).toEqual([]);
});

/** Métodos que o Obsidian acrescenta aos elementos, usados pelas janelas. */
function obsidianDom() {
  type Options = {
    text?: string;
    cls?: string;
    value?: string;
    attr?: Record<string, string>;
  };
  function createEl(this: HTMLElement, tag: string, options: Options = {}) {
    const el = document.createElement(tag);
    if (options.text) el.textContent = options.text;
    if (options.cls) el.className = options.cls;
    if (options.value) (el as HTMLOptionElement).value = options.value;
    for (const [k, v] of Object.entries(options.attr ?? {}))
      el.setAttribute(k, v);
    this.append(el);
    return el;
  }
  Object.assign(HTMLElement.prototype, {
    createEl,
    createDiv(this: HTMLElement, o?: Options) {
      return createEl.call(this, "div", o);
    },
    createSpan(this: HTMLElement, o?: Options) {
      return createEl.call(this, "span", o);
    },
    addClass(this: HTMLElement, name: string) {
      this.classList.add(name);
    },
  });
  const opened: Modal[] = [];
  vi.spyOn(Modal.prototype, "open").mockImplementation(function (this: Modal) {
    opened.push(this);
    void this.onOpen();
  });
  return {
    opened,
    button: (modal: Modal, text: string) =>
      [...modal.contentEl.querySelectorAll("button")].find(
        (b) => b.textContent === text,
      )!,
  };
}

/** Cofre com um PDF aberto na página 3 e os cadernos informados. */
async function pdfApp(books: Record<string, string>) {
  const bytes = new Uint8Array([1, 2, 3, 4]).buffer;
  const file = { path: pdf.path, extension: "pdf", stat: { size: 4 } };
  const contentEl = document.createElement("div");
  contentEl.innerHTML = '<input class="pdf-page-input" value="3">';
  const view = Object.assign(
    new (FileView as unknown as new () => FileView)(),
    {
      file,
      contentEl,
      getViewType: () => "pdf",
    },
  );
  const adapter = { readBinary: async () => bytes };
  const app = {
    vault: {
      adapter,
      getFiles: () => [
        file,
        ...Object.keys(books).map((path) => ({ path, extension: "ink" })),
      ],
      read: async (f: TFile) => books[f.path],
    },
    workspace: {
      getActiveViewOfType: () => view,
      getLeavesOfType: (type: string) => (type === "pdf" ? [{ view }] : []),
    },
  } as unknown as App;
  return { app, fingerprint: await pdfFingerprint(adapter as never, "", 4) };
}

it("abre direto o único caderno do PDF e oferece os demais na janela", async () => {
  const { opened, button } = obsidianDom();
  const books: Record<string, string> = {
    "Livre.ink": JSON.stringify(newNotebook()),
    "Quebrado.ink": "{",
  };
  const { app, fingerprint } = await pdfApp(books);
  const actions: Actions = {
    live: () => undefined,
    create: vi.fn(),
    show: vi.fn(async () => {}),
  };
  // Nenhum vínculo: a janela permite criar ou vincular.
  await notebooksForPdf(app, actions);
  expect(actions.show).not.toHaveBeenCalled();
  expect(opened[0].contentEl.textContent).toContain("Nenhum caderno vinculado");
  expect(opened[0].contentEl.textContent).toContain("ser lidos: 1");
  button(opened[0], "Vincular e abrir").click();
  expect(actions.show).toHaveBeenLastCalledWith(
    expect.objectContaining({ path: "Livre.ink" }),
    { path: pdf.path, fingerprint, page: 3 },
    true,
  );
  // Um vínculo: abre sem janela, de qualquer página.
  books["Fluxo.ink"] = JSON.stringify(
    newNotebook({ path: pdf.path, fingerprint }),
  );
  await notebooksForPdf(app, actions);
  expect(opened).toHaveLength(1);
  expect(actions.show).toHaveBeenLastCalledWith(
    expect.objectContaining({ path: "Fluxo.ink" }),
    expect.objectContaining({ page: 3 }),
    false,
  );
  // Pelo menu, a janela aparece mesmo com um só caderno.
  await notebooksForPdf(app, actions, true);
  expect(button(opened[1], "Fluxo.ink")).toBeTruthy();
  // Dois vínculos: é preciso escolher.
  books["Outro.ink"] = books["Fluxo.ink"];
  await notebooksForPdf(app, actions);
  expect(opened).toHaveLength(3);
});

it("vincula, marca a página e desvincula a partir do caderno", async () => {
  const { opened, button } = obsidianDom();
  const { app, fingerprint } = await pdfApp({});
  const store = opener().open();
  const changed = vi.fn();
  new BookPdfs(app, store, 1, changed).open();
  const modal = opened[0];
  button(modal, "Vincular").click();
  await vi.waitFor(() => expect(store.pdfs).toHaveLength(1));
  expect(store.pdfs[0]).toEqual({ path: pdf.path, fingerprint });
  button(modal, "Marcar").click();
  expect(store.pages[0].source?.value?.page).toBe(3);
  button(modal, "Remover").click();
  expect(store.pages[0].source?.value).toBeNull();
  // Desvincular pede confirmação no mesmo botão.
  button(modal, "Desvincular").click();
  expect(store.pdfs).toHaveLength(1);
  button(modal, "Confirmar").click();
  expect(store.pdfs).toHaveLength(0);
  expect(changed).toHaveBeenCalledTimes(4);
  await store.flush();
});

it("mostra no rodapé o PDF do caderno e a página marcada na folha", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  // Contexto que aceita qualquer chamada de desenho.
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    new Proxy({}, { get: () => () => {}, set: () => true }) as never,
  );
  const root = document.createElement("div");
  const store = opener().open();
  const links = { open: vi.fn(), manage: vi.fn() };
  const sheet = mountSheet(
    root,
    store,
    document.createElement("button"),
    links,
  );
  const buttons = [...root.querySelectorAll<HTMLButtonElement>("button")];
  const manage = buttons.find((b) => b.title === "Vínculos com PDFs")!;
  const origin = root.querySelector<HTMLButtonElement>(
    ".ink-book-navigation button:last-child",
  )!;
  expect(origin.hidden).toBe(true);
  manage.click();
  expect(links.manage).toHaveBeenCalledWith(1);
  store.linkPdf(pdf);
  sheet.refreshLinks();
  expect(origin.hidden).toBe(false);
  expect(origin.textContent).toBe("PDF");
  store.setSource(1, source);
  sheet.refreshLinks();
  expect(origin.textContent).toBe("PDF · p. 3");
  origin.click();
  expect(links.open).toHaveBeenCalledWith(1, origin);
  sheet.dispose();
  await store.flush();
  vi.unstubAllGlobals();
});

it("só abre a página do PDF conferido, inclusive quando a aba já existe", async () => {
  const file = { path: source.path, extension: "pdf", stat: { size: 4 } };
  const leaf = {
    openFile: vi.fn(),
    getViewState: () => ({ state: { file: file.path } }),
  };
  const lookup = vi.fn().mockReturnValue(null);
  const app = {
    vault: {
      getFileByPath: lookup,
      adapter: { readBinary: async () => new Uint8Array([1, 2, 3, 4]).buffer },
    },
    workspace: {
      getLeavesOfType: () => [leaf],
      revealLeaf: vi.fn(),
      setActiveLeaf: vi.fn(),
    },
  } as unknown as App;
  await openPdf(app, source, 3);
  lookup.mockReturnValue(file);
  await openPdf(app, source, 3);
  expect(leaf.openFile).not.toHaveBeenCalled();
  const fingerprint = await pdfFingerprint(app.vault.adapter, file.path, 4);
  await openPdf(app, { ...source, fingerprint }, 3);
  expect(leaf.openFile).toHaveBeenCalledWith(file, {
    eState: { subpath: "#page=3" },
  });
  expect(app.workspace.setActiveLeaf).toHaveBeenCalledWith(leaf, {
    focus: true,
  });
  // Sem marcador, a aba já aberta recebe o foco sem perder a rolagem.
  await openPdf(app, { ...source, fingerprint });
  expect(leaf.openFile).toHaveBeenCalledTimes(1);
  expect(app.workspace.setActiveLeaf).toHaveBeenCalledTimes(2);
});

it("reposiciona o topo da página ao voltar ao PDF em tela dividida", () => {
  const root = document.createElement("div");
  root.innerHTML =
    '<div style="overflow-y:auto"><div class="page" data-page-number="3"></div></div>';
  const box = root.firstElementChild as HTMLElement;
  Object.defineProperties(box, {
    scrollHeight: { value: 4000 },
    clientHeight: { value: 620 },
  });
  box.scrollTop = 1764;
  box.getBoundingClientRect = () => new DOMRect(0, 120, 470, 620);
  box.firstElementChild!.getBoundingClientRect = () =>
    new DOMRect(0, -468, 470, 588);
  expect(PdfViewerAdapter.scrollToPage(root, 3)).toBe(true);
  expect(box.scrollTop).toBe(1176);
  expect(PdfViewerAdapter.scrollToPage(root, 20)).toBe(false);
});
