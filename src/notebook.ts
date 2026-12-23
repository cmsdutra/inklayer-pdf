import { readWriting, type Writing } from "./writing";
import {
  checkPdfLink,
  checkProperties,
  linkedPdfs,
  mergePdfLink,
  mergeProperties,
  property,
  type LinkedBook,
  type Paper,
  type Tint,
  type PdfFile,
  type PdfLink,
  type PdfSource,
  type PageProperties,
} from "./notebook-properties";
import { checkEntry, inkOf, merge, newId, uuid, type Entry } from "./document";
import { localPrefix } from "./local-keys";

/** Folha do caderno. O arquivo usa o formato 1 com uma folha e o 2 com várias. */
export type NotebookPage = PageProperties & {
  id: string;
  widthMm: number;
  heightMm: number;
  strokes: Entry[];
};
export type Notebook = {
  format: string;
  version: number;
  id: string;
  pages: NotebookPage[];
  removed?: { position: number; page: NotebookPage }[];
  /** PDFs vinculados ao caderno inteiro. */
  pdfs?: PdfLink[];
};
function blankPage(id = newId()): NotebookPage {
  return { id, widthMm: 210, heightMm: 297, strokes: [] as Entry[] };
}
export function newNotebook(pdf?: PdfFile): Notebook {
  const book: Notebook = {
    format: "inklayer",
    version: 1,
    id: newId(),
    pages: [blankPage()],
  };
  if (pdf) {
    const { path, fingerprint } = pdf;
    const link = property({ path, fingerprint, linked: true });
    checkPdfLink(link);
    book.pdfs = [link];
  }
  return book;
}

function validateStrokes(entries: Entry[], number: number) {
  if (!Array.isArray(entries)) throw Error("Lista de traços inválida.");
  const ids = new Set<string>();
  for (const entry of entries) {
    checkEntry(entry, { pageCount: number });
    if (
      entry.page !== number ||
      ids.has(entry.strokeId) ||
      entry.tool !== "pen" ||
      !/^#[a-f0-9]{6}$/i.test(entry.color) ||
      entry.opacity !== 1 ||
      entry.width > 1
    )
      throw Error("Traço incompatível com o caderno.");
    ids.add(entry.strokeId);
  }
}

export function readNotebook(data: string): Notebook {
  const book = JSON.parse(data) as Notebook;

  if (
    book?.format !== "inklayer" ||
    ![1, 2].includes(book.version) ||
    !Array.isArray(book.pages) ||
    !book.pages.length ||
    (book.version === 1 && book.pages.length !== 1) ||
    typeof book.id !== "string" ||
    !uuid.test(book.id)
  )
    throw Error("Formato de caderno inválido ou incompatível.");
  const ids = new Set<string>();
  function validatePage(page: NotebookPage, position: number) {
    if (
      typeof page?.id !== "string" ||
      !uuid.test(page.id) ||
      ids.has(page.id) ||
      page.widthMm !== 210 ||
      page.heightMm !== 297
    )
      throw Error("Folha inválida ou repetida.");
    ids.add(page.id);
    checkProperties(page);
    validateStrokes(page.strokes, position);
  }
  book.pages.forEach((page, index) => validatePage(page, index + 1));
  if (book.pdfs !== undefined) {
    if (!Array.isArray(book.pdfs)) throw Error("Lista de PDFs inválida.");
    book.pdfs.forEach(checkPdfLink);
    if (new Set(book.pdfs.map((l) => l.value.path)).size !== book.pdfs.length)
      throw Error("PDF repetido na lista de vínculos.");
  }
  if (book.removed !== undefined) {
    if (!Array.isArray(book.removed)) throw Error("Lixeira inválida.");
    for (const item of book.removed) {
      if (!Number.isSafeInteger(item?.position) || item.position < 1)
        throw Error("Posição inválida na lixeira.");
      validatePage(item.page, item.position);
    }
  }
  return book;
}

/** O número registra a posição na aba de origem. O UUID identifica a folha
 * mesmo quando outra aba acrescenta uma página antes da gravação. */
type Change = PageProperties & {
  pageId: string;
  number: number;
  entries: Entry[];
  append?: boolean;
  /** Vínculo do caderno inteiro; a folha indicada serve só de referência. */
  pdf?: PdfLink;
};
function recover(data: string, first: string): Change {
  const raw = JSON.parse(data) as Change | Entry[];
  // Uma lista simples de traços pertence à primeira folha.
  const change: Change = Array.isArray(raw)
    ? { pageId: first, number: 1, entries: raw }
    : raw;
  if (
    typeof change?.pageId !== "string" ||
    !uuid.test(change.pageId) ||
    !Number.isSafeInteger(change.number) ||
    change.number < 1 ||
    (change.append !== undefined &&
      (change.append !== true ||
        change.number < 2 ||
        change.entries?.length !== 0))
  )
    throw Error("Diário do caderno inválido.");
  checkProperties(change);
  if (change.pdf) checkPdfLink(change.pdf);
  validateStrokes(change.entries, change.number);
  return change;
}

function applyChanges(book: Notebook, changes: Change[]) {
  const positions = new Map(book.pages.map((page, index) => [page.id, index]));
  // O armazenamento local não garante a ordem de enumeração das chaves.
  for (const change of changes
    .filter((c) => c.append)
    .sort((a, b) => a.number - b.number)) {
    if (positions.has(change.pageId)) continue;
    positions.set(change.pageId, book.pages.length);
    book.pages.push(blankPage(change.pageId));
    book.version = 2;
  }
  const groups = new Map<number, Entry[]>();
  for (const change of changes) {
    if (change.pdf) mergePdfLink((book.pdfs ??= []), change.pdf);
    const index = positions.get(change.pageId);
    if (index === undefined) throw Error("Folha ausente no caderno.");
    mergeProperties(book.pages[index], change);
    if (!change.entries.length) continue;
    const entries = groups.get(index) ?? [];
    for (const entry of change.entries)
      entries.push({ ...entry, page: index + 1 });
    groups.set(index, entries);
  }
  for (const [index, entries] of groups) {
    const page = book.pages[index];
    page.strokes = inkOf(merge(page.strokes, entries).values());
  }
}

type UpdateFile = (change: (data: string) => string) => Promise<string>;

/**
 * Diário por gesto. Cada chave é exclusiva para não apagar, ao concluir uma
 * gravação, alterações feitas durante a espera ou em outra aba. A mesclagem
 * ocorre dentro de Vault.process, sempre sobre a versão atual do arquivo.
 */
export class NotebookStore {
  private pending = new Map<string, Change>();
  private prefix: string;
  private timer?: ReturnType<typeof setTimeout>;
  private queue = Promise.resolve();
  readonly device: string;
  private readonly writingKey: string;
  get writing() {
    return readWriting(this.storage.getItem(this.writingKey));
  }
  saveWriting(value: Writing) {
    try {
      this.storage.setItem(this.writingKey, JSON.stringify(value));
    } catch {
      this.status("Ajustes válidos só nesta aba. Armazenamento indisponível.");
    }
  }
  get pages() {
    return this.book.pages;
  }
  get removedCount() {
    return this.book.removed?.length ?? 0;
  }
  /** Uma alteração estrutural exige as mesmas folhas exibidas na confirmação.
   * A versão recém-lida do disco contém também a tinta gravada por outras abas. */
  async beforeOrganizing() {
    await this.flush();
    if (this.pending.size)
      throw Error(
        "Não foi possível salvar a escrita antes de organizar o caderno.",
      );
    return this.book;
  }
  get initial() {
    return this.pages[0].strokes;
  }
  constructor(
    private book: Notebook,
    vault: string,
    private update: UpdateFile,
    private status: (text: string) => void,
    private delay: number,
    private storage: Storage = localStorage,
  ) {
    const base = localPrefix(vault) + "notebook:";
    this.writingKey = base + "writing";
    this.device = storage.getItem(base + "device") || newId();
    storage.setItem(base + "device", this.device);
    this.prefix = base + book.id + ":" + book.pages[0].id + ":";
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (!key?.startsWith(this.prefix)) continue;
      this.pending.set(key, recover(storage.getItem(key)!, book.pages[0].id));
    }
    applyChanges(book, [...this.pending.values()]);
    if (this.pending.size) {
      this.status("Salvando…");
      void this.flush();
    }
  }

  private changePage(number: number, change: PageProperties) {
    const page = this.pages[number - 1];
    checkProperties(change);
    mergeProperties(page, change);
    void this.record({ number, pageId: page.id, entries: [], ...change });
  }

  setPaper(number: number, value: Paper) {
    const page = this.pages[number - 1];
    this.changePage(number, { paper: property(value, page.paper) });
  }

  setTint(number: number, value: Tint) {
    const page = this.pages[number - 1];
    if ((page.tint?.value ?? "white") === value) return;
    this.changePage(number, { tint: property(value, page.tint) });
  }

  get pdfs() {
    return linkedPdfs(this.book);
  }
  /** Vínculos e marcadores atuais, inclusive os ainda não gravados. */
  get links(): LinkedBook {
    return this.book;
  }
  private changePdf(pdf: PdfFile, linked: boolean) {
    const { path, fingerprint } = pdf;
    const links = (this.book.pdfs ??= []);
    const link = property(
      { path, fingerprint, linked },
      links.find((l) => l.value.path === path),
    );
    checkPdfLink(link);
    mergePdfLink(links, link);
    void this.record({
      number: 1,
      pageId: this.pages[0].id,
      entries: [],
      pdf: link,
    });
  }
  linkPdf(pdf: PdfFile) {
    this.changePdf(pdf, true);
  }
  /** Desvincula o PDF e retira os marcadores que apontam para ele. */
  unlinkPdf(path: string) {
    const pdf = this.pdfs.find((item) => item.path === path);
    if (!pdf) return;
    this.pages.forEach((page, i) => {
      if (page.source?.value?.path === path) this.setSource(i + 1, null);
    });
    this.changePdf(pdf, false);
  }

  /** Marca a página do PDF a que a folha se refere, ou retira o marcador. */
  setSource(number: number, value: PdfSource | null) {
    const page = this.pages[number - 1];
    // Há cadernos que só têm marcadores. Registrar o vínculo do caderno evita
    // que retirar o último marcador o desvincule sem aviso.
    const pdf = value ?? page.source?.value;
    if (
      pdf &&
      !this.book.pdfs?.some((l) => l.value.linked && l.value.path === pdf.path)
    )
      this.linkPdf(pdf);
    this.changePage(number, { source: property(value, page.source) });
  }

  appendPage(paper: Paper = "plain", tint: Tint = "white") {
    const page = blankPage();
    if (paper !== "plain") page.paper = property(paper);
    if (tint !== "white") page.tint = property(tint);
    checkProperties(page);
    const number = this.pages.push(page);
    this.book.version = 2;
    void this.record({
      pageId: page.id,
      number,
      append: true,
      entries: [],
      paper: page.paper,
      tint: page.tint,
    });
    return number;
  }

  save(entries: Entry[]) {
    const number = entries[0].page;
    return this.record({ number, pageId: this.pages[number - 1].id, entries });
  }

  private async record(change: Change) {
    const key = this.prefix + newId();
    this.pending.set(key, change);
    try {
      this.storage.setItem(key, JSON.stringify(change));
    } catch {
      // Se o armazenamento local lotar, tentar gravar diretamente no cofre.
      return this.flush();
    }
    this.status("Salvando…");
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), this.delay);
  }

  flush() {
    clearTimeout(this.timer);
    this.queue = this.queue.then(async () => {
      if (!this.pending.size) return;
      const batch = new Map(this.pending);
      try {
        await this.update((data) => {
          const current = readNotebook(data);
          const page = current.pages[0];
          if (current.id !== this.book.id || page.id !== this.book.pages[0].id)
            throw Error("O caderno foi substituído.");
          applyChanges(current, [...batch.values()]);
          return JSON.stringify(current);
        });
        for (const key of batch.keys()) {
          this.storage.removeItem(key);
          this.pending.delete(key);
        }
        if (!this.pending.size) this.status("Salvo");
      } catch {
        this.status("Falha ao salvar. Tentar novamente");
      }
    });
    return this.queue;
  }
}
