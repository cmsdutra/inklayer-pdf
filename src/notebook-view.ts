import {
  FileView,
  Menu,
  Notice,
  type App,
  type Plugin,
  type TFile,
} from "obsidian";
import { NotebookStore, readNotebook } from "./notebook";
import { mountSheet } from "./notebook-sheet";

import {
  BookPdfs,
  beside,
  openPdf,
  notebooksForPdf,
  type Actions,
} from "./notebook-links";

import { registerCreation, suggestedName } from "./notebook-create";
import { organizeFile } from "./notebook-organize";
import { OrganizeModal } from "./notebook-organize-modal";

const viewType = "inklayer-notebook";

/** O arquivo aberto acompanha renomeações no cofre. Uma leitura atrasada
 * nunca deve remontar a folha anterior sobre a nova aba. */
export class NotebookView extends FileView {
  sheet?: ReturnType<typeof mountSheet>;
  store?: NotebookStore;
  private generation = 0;
  private release?: () => Promise<void>;
  delay = 1500;
  /** A caneta escreve e o dedo navega, conforme as configurações. */
  automatic = () => false;
  getViewType() {
    return viewType;
  }
  getIcon() {
    return "notebook-pen";
  }
  canAcceptExtension(extension: string) {
    return extension === "ink";
  }
  async onLoadFile(file: TFile) {
    const token = ++this.generation;
    const previous = this.release;
    this.release = undefined;
    this.sheet = undefined;
    this.store = undefined;
    this.contentEl.replaceChildren();
    try {
      await previous?.();
      const { vault } = this.app;
      const book = readNotebook(await vault.read(file));
      if (token !== this.generation) return;
      const root = this.contentEl.ownerDocument.createElement("div");
      root.className = "ink-book";
      this.contentEl.replaceChildren(root);
      const status = root.ownerDocument.createElement("button");
      status.className = "ink-book-status";
      status.setAttribute("aria-live", "polite");
      status.textContent = "Salvo";
      status.title = "Salvar agora";
      const store = new NotebookStore(
        book,
        vault.getName(),
        (change) => vault.process(file, change),
        (text) => {
          status.textContent = text;
          if (text.startsWith("Falha"))
            new Notice(
              "Não foi possível salvar " +
                file.path +
                ". Confira o arquivo e tente novamente.",
            );
        },
        this.delay,
      );
      status.onclick = () => void store.flush();
      const sheet = mountSheet(
        root,
        store,
        status,
        {
          open: (number, button) => this.openLinked(store, number, button),
          manage: (number) =>
            new BookPdfs(this.app, store, number, () => {
              if (token === this.generation) this.sheet?.refreshLinks();
            }).open(),
        },
        (number) =>
          new OrganizeModal(
            this.app,
            number,
            store.pages.length,
            store.removedCount,
            suggestedName(vault, file.parent ?? vault.getRoot()),
            async (action) => {
              if (token !== this.generation || this.file !== file)
                throw Error("A aba mudou. Abra novamente o caderno.");
              const duplicate = this.app.workspace
                .getLeavesOfType(viewType)
                .some(
                  (leaf) =>
                    leaf.view !== this &&
                    leaf.view instanceof NotebookView &&
                    leaf.view.file === file,
                );
              if (duplicate)
                throw Error(
                  "Feche a outra aba deste caderno para organizar as folhas sem perder edições.",
                );
              root.inert = true;
              try {
                const result = await organizeFile(vault, file, store, action);
                if (action.kind !== "copy" && token === this.generation) {
                  await this.onLoadFile(file);
                  if (this.file === file) this.sheet?.go(result.position);
                }
                if (result.path) new Notice("Caderno criado em " + result.path);
              } finally {
                root.inert = false;
              }
            },
          ).open(),
        this.automatic(),
      );
      this.store = store;
      this.sheet = sheet;
      this.release = () => {
        sheet.dispose();
        return store.flush();
      };
    } catch (error) {
      if (token === this.generation)
        this.contentEl.textContent =
          "Não foi possível abrir o caderno. " + String(error);
    }
  }
  /** Abre a página marcada na folha ou, sem marcador, o PDF do caderno. */
  private openLinked(
    store: NotebookStore,
    number: number,
    button: HTMLElement,
  ) {
    const marker = store.pages[number - 1].source?.value;
    const pdfs = store.pdfs;
    // Refazer o vínculo após uma mudança no PDF vale também para os marcadores.
    if (marker)
      return void openPdf(
        this.app,
        pdfs.find((pdf) => pdf.path === marker.path) ?? marker,
        marker.page,
      );
    if (pdfs.length === 1) return void openPdf(this.app, pdfs[0]);
    const menu = new Menu();
    for (const pdf of pdfs)
      menu.addItem((item) =>
        item
          .setTitle(pdf.path)
          .setIcon("file-text")
          .onClick(() => void openPdf(this.app, pdf)),
      );
    const box = button.getBoundingClientRect();
    menu.showAtPosition({ x: box.left, y: box.top });
  }
  async onUnloadFile() {
    ++this.generation;
    const release = this.release;
    this.release = undefined;
    this.sheet = undefined;
    this.store = undefined;
    this.contentEl.replaceChildren();
    await release?.();
  }
  async onClose() {
    await this.onUnloadFile();
    await super.onClose();
  }
}

/**
 * Registra os cadernos e retorna as ações oferecidas no leitor de PDF: `open`
 * abre o caderno vinculado, e `link` sempre mostra a janela de vínculos.
 * `applySettings` leva a alternância automática aos cadernos já abertos.
 */
export function registerNotebooks(
  plugin: Plugin,
  app: App,
  delay: () => number,
  automatic: () => boolean,
):
  | { open: () => void; link: () => void; applySettings: () => void }
  | undefined {
  plugin.registerView(viewType, (leaf) => {
    const view = new NotebookView(leaf);
    view.delay = delay();
    view.automatic = automatic;
    return view;
  });
  try {
    plugin.registerExtensions(["ink"], viewType);
  } catch {
    new Notice(
      "A extensão .ink está indisponível. Confira se outro plugin já a utiliza.",
    );
    return;
  }
  const createLinked = registerCreation(plugin, app, viewType);
  const actions: Actions = {
    live: (file) =>
      app.workspace
        .getLeavesOfType(viewType)
        .map((leaf) => leaf.view)
        .find(
          (view): view is NotebookView =>
            view instanceof NotebookView && view.file === file,
        )?.store?.links,
    create: createLinked,
    show: async (file, source, link) => {
      const leaf = beside(app, viewType, file);
      if (!(leaf.view instanceof NotebookView) || leaf.view.file !== file)
        await leaf.openFile(file);
      await app.workspace.revealLeaf(leaf);
      app.workspace.setActiveLeaf(leaf, { focus: true });
      const view = leaf.view;
      if (
        !(view instanceof NotebookView) ||
        view.file !== file ||
        !view.sheet ||
        !view.store
      )
        throw Error("Falha ao abrir o caderno.");
      if (link) {
        view.store.linkPdf(source);
        view.sheet.refreshLinks();
        await view.store.flush();
      } else view.sheet.showSource(source.path, source.page);
    },
  };
  const open = () => void notebooksForPdf(app, actions);
  const link = () => void notebooksForPdf(app, actions, true);
  plugin.addCommand({
    id: "notebooks-for-pdf",
    name: "Abrir caderno deste PDF",
    callback: open,
  });
  plugin.addCommand({
    id: "link-notebook",
    name: "Vincular caderno a este PDF",
    callback: link,
  });
  const applySettings = () => {
    for (const { view } of app.workspace.getLeavesOfType(viewType))
      if (view instanceof NotebookView) view.sheet?.setAutomatic(automatic());
  };
  return { open, link, applySettings };
}
