import {
  FileView,
  Modal,
  Notice,
  type App,
  type TFile,
  type WorkspaceLeaf,
} from "obsidian";
import { pdfFingerprint } from "./catalog";
import { PdfViewerAdapter } from "./viewer";
import { readNotebook, type NotebookStore } from "./notebook";
import {
  linkedPdfs,
  samePdf,
  type LinkedBook,
  type PdfFile,
  type PdfSource,
} from "./notebook-properties";

/**
 * Vínculo entre cadernos e PDFs, nos dois sentidos.
 *
 * O caderno inteiro se vincula a um ou mais PDFs. A folha pode ter, além
 * disso, um marcador opcional com a página do PDF. A lista de cadernos de um
 * PDF é montada na hora, lendo os arquivos `.ink`: não há um índice separado
 * que possa ficar desatualizado após a sincronização.
 */

/** O que o vínculo precisa saber dos cadernos e das abas abertas. */
export interface Actions {
  /** Estado de um caderno já aberto, que pode estar à frente do arquivo. */
  live: (file: TFile) => LinkedBook | undefined;
  create: (pdf: PdfFile) => void;
  /** Abre o caderno; `link` o vincula antes. */
  show: (file: TFile, source: PdfSource, link: boolean) => Promise<void>;
}

const message = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

async function identify(app: App, file: TFile): Promise<PdfFile> {
  const path = file.path;
  return {
    path,
    fingerprint: await pdfFingerprint(app.vault.adapter, path, file.stat.size),
  };
}

function leafOf(app: App, type: string, path: string) {
  return app.workspace
    .getLeavesOfType(type)
    .find((leaf) => leaf.getViewState().state?.file === path);
}

/** Reutiliza uma aba aberta do arquivo exato ou cria uma divisão à direita. */
export function beside(app: App, type: string, file: TFile): WorkspaceLeaf {
  return (
    leafOf(app, type, file.path) ?? app.workspace.getLeaf("split", "vertical")
  );
}

/**
 * Abre o PDF vinculado. Com `page`, vai ao início dela. Sem marcador, um PDF
 * já aberto só recebe o foco, para preservar o ponto da leitura.
 */
export async function openPdf(app: App, pdf: PdfFile, page?: number) {
  try {
    const file = app.vault.getFileByPath(pdf.path);
    if (!file || file.extension.toLowerCase() !== "pdf")
      throw Error("PDF ausente: " + pdf.path + ". O caderno continua aberto.");
    if (!samePdf(await identify(app, file), pdf))
      throw Error("O PDF mudou. Refaça o vínculo em Vínculos com PDFs.");
    const open = leafOf(app, "pdf", file.path);
    const leaf = open ?? beside(app, "pdf", file);
    if (!open || page)
      await leaf.openFile(
        file,
        page ? { eState: { subpath: "#page=" + page } } : undefined,
      );
    await app.workspace.revealLeaf(leaf);
    app.workspace.setActiveLeaf(leaf, { focus: true });
    const view = leaf.view;
    if (page && view instanceof FileView && view.file === file) {
      const win = view.contentEl.ownerDocument.defaultView;
      win?.requestAnimationFrame(() =>
        win.requestAnimationFrame(() => {
          if (
            leaf.view === view &&
            view.file === file &&
            view.getViewType() === "pdf"
          )
            PdfViewerAdapter.scrollToPage(view.contentEl, page);
        }),
      );
    }
  } catch (error) {
    new Notice(message(error));
  }
}

interface FoundBook {
  file: TFile;
  linked: boolean;
}

/** Lê os cadernos do cofre e separa os que já estão vinculados ao PDF. */
export async function findBooks(app: App, pdf: PdfFile, live: Actions["live"]) {
  const books: FoundBook[] = [];
  let skipped = 0;
  const files = app.vault
    .getFiles()
    .filter((f) => f.extension === "ink")
    .sort((a, b) => a.path.localeCompare(b.path));
  for (const file of files)
    try {
      const book = live(file) ?? readNotebook(await app.vault.read(file));
      books.push({
        file,
        linked: linkedPdfs(book).some((item) => samePdf(item, pdf)),
      });
    } catch {
      skipped++;
    }
  return { books, skipped };
}

/**
 * Cadernos do PDF ativo. Com um único caderno vinculado, abre-o direto; nos
 * demais casos, ou com `manage`, mostra a janela de escolha e vínculo.
 */
export async function notebooksForPdf(
  app: App,
  actions: Actions,
  manage = false,
) {
  try {
    const view = app.workspace.getActiveViewOfType(FileView);
    const file = view?.file;
    if (!view || view.getViewType() !== "pdf" || !file)
      throw Error("Abra um PDF para ver os cadernos dele.");
    const page = PdfViewerAdapter.currentPage(view.contentEl) ?? 1;
    const source = { ...(await identify(app, file)), page };
    const { books, skipped } = await findBooks(app, source, actions.live);
    // A leitura dos arquivos demora; o usuário pode ter mudado de aba.
    if (
      view.file !== file ||
      file.path !== source.path ||
      app.workspace.getActiveViewOfType(FileView) !== view
    )
      return;
    const linked = books.filter((book) => book.linked);
    if (!manage && linked.length === 1)
      return await actions.show(linked[0].file, source, false);
    new PdfBooks(app, source, books, skipped, actions).open();
  } catch (error) {
    new Notice(message(error));
  }
}

/** Janela aberta a partir do PDF. */
class PdfBooks extends Modal {
  constructor(
    app: App,
    private source: PdfSource,
    private books: FoundBook[],
    private skipped: number,
    private actions: Actions,
  ) {
    super(app);
  }
  onOpen() {
    const root = this.contentEl;
    root.addClass("ink-book-links");
    this.titleEl.textContent = "Cadernos deste PDF";
    root.createEl("small", { text: this.source.path });
    const show = (file: TFile, link: boolean) => {
      this.close();
      void this.actions
        .show(file, this.source, link)
        .catch((error) => new Notice(message(error)));
    };
    const results = root.createDiv();
    for (const { file } of this.books.filter((book) => book.linked))
      results.createEl("button", { text: file.path }).onclick = () =>
        show(file, false);
    if (!results.childElementCount)
      results.textContent = "Nenhum caderno vinculado a este PDF.";
    if (this.skipped)
      root.createEl("p", {
        text: "Cadernos que não puderam ser lidos: " + this.skipped,
      });
    root.createEl("button", { text: "Criar caderno vinculado" }).onclick =
      () => {
        this.close();
        this.actions.create(this.source);
      };
    const others = this.books.filter((book) => !book.linked);
    if (!others.length) return;
    root.createEl("strong", { text: "Vincular um caderno existente" });
    const select = root.createEl("select", {
      attr: { "aria-label": "Caderno" },
    });
    others.forEach(({ file }, i) =>
      select.createEl("option", { text: file.path, value: String(i) }),
    );
    root.createEl("button", {
      text: "Vincular e abrir",
      cls: "mod-cta",
    }).onclick = () => show(others[Number(select.value)].file, true);
  }
}

/** PDFs em abas carregadas, com a página visível em cada um. */
function openPdfs(app: App) {
  const found = new Map<string, { file: TFile; page: number | null }>();
  for (const { view } of app.workspace.getLeavesOfType("pdf"))
    if (view instanceof FileView && view.file && !found.has(view.file.path))
      found.set(view.file.path, {
        file: view.file,
        page: PdfViewerAdapter.currentPage(view.contentEl),
      });
  return found;
}

/** Janela aberta a partir do caderno: PDFs vinculados e marcador da folha. */
export class BookPdfs extends Modal {
  constructor(
    app: App,
    private store: NotebookStore,
    /** Folha selecionada, a partir de 1. */
    private number: number,
    private changed: () => void,
  ) {
    super(app);
  }
  onOpen() {
    this.titleEl.textContent = "Vínculos com PDFs";
    this.contentEl.addClass("ink-book-links");
    this.render();
  }
  private apply(change: () => void) {
    change();
    this.changed();
    this.render();
  }
  private render() {
    const root = this.contentEl;
    root.replaceChildren();
    const { store, number } = this;
    const open = openPdfs(this.app);
    const linked = store.pdfs;
    const row = (text: string, action: string, run: () => void) => {
      const line = root.createDiv({ cls: "ink-book-link" });
      line.createSpan({ text });
      const button = line.createEl("button", { text: action });
      button.onclick = run;
      return button;
    };

    root.createEl("strong", { text: "PDFs deste caderno" });
    if (!linked.length) root.createEl("p", { text: "Nenhum PDF vinculado." });
    for (const pdf of linked) {
      // Desvincular também retira os marcadores: pedir um segundo toque.
      let armed = false;
      const button = row(pdf.path, "Desvincular", () => {
        if (armed) return this.apply(() => store.unlinkPdf(pdf.path));
        armed = true;
        button.textContent = "Confirmar";
      });
    }
    for (const [path, { file }] of open)
      if (!linked.some((pdf) => pdf.path === path))
        row(path + " (aberto)", "Vincular", () => {
          identify(this.app, file)
            .then((pdf) => this.apply(() => store.linkPdf(pdf)))
            .catch((error) => new Notice(message(error)));
        });
    if (!linked.length && !open.size)
      root.createEl("p", {
        text: "Abra um PDF em outra aba para vinculá-lo a este caderno.",
      });

    if (!linked.length) return;
    root.createEl("strong", { text: "Página do PDF na folha " + number });
    const marker = store.pages[number - 1].source?.value;
    if (marker)
      row(marker.path + " · p. " + marker.page, "Remover", () =>
        this.apply(() => store.setSource(number, null)),
      );
    let available = false;
    for (const pdf of linked) {
      const page = open.get(pdf.path)?.page;
      if (!page) continue;
      available = true;
      if (marker?.path === pdf.path && marker.page === page) continue;
      row(pdf.path + " · p. " + page, "Marcar", () =>
        this.apply(() => store.setSource(number, { ...pdf, page })),
      );
    }
    if (!available)
      root.createEl("p", {
        text: "Opcional. Abra o PDF na página desejada para marcá-la.",
      });
  }
}
