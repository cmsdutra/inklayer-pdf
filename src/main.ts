import { registerNotebooks } from "./notebook-view";
import type { Stroke } from "./ink";
import { Plugin, Notice, FileView, Platform, apiVersion } from "obsidian";
import { buildReport, reportName } from "./benchmark";
import { SidecarStore } from "./store";
import { installCitationLinks } from "./citation-links";
import { Catalog } from "./catalog";
import { inkOf, notesOf } from "./document";
import { NoteBoard } from "./notes";
import { Editor } from "./editor";
import { HeaderActions } from "./header-actions";
import { Session } from "./session";
import type { ExportKind } from "./toolbar";
import { DocumentState } from "./metrics";
import { PdfViewerAdapter } from "./viewer";
import { AuditModal } from "./audit-modal";
import { pendingAfterMove, type NoteSource } from "./audit";
import type { PdfInventory } from "./references";
import {
  backlinksByPage,
  signature,
  type Backlink,
  type NoteLink,
} from "./backlinks";
import { BacklinkLayer } from "./backlink-layer";
import { ExportModal } from "./export-modal";
import { MoveHistory } from "./move-history";
import { DestinationMemory } from "./destination-memory";
import { canvasToPng, saveCrop } from "./crop-save";
import {
  normalizeFolder,
  normalizeSettings,
  type InkSettings,
} from "./settings";
import { InkSettingTab, type SettingsHost } from "./settings-tab";
import { setPalette } from "./palette";
import { ensureFolder, moveInkFolder } from "./ink-folder";
import { copyMessage, exportAnnotatedCopy } from "./annotated-copy";

export default class InkLayer extends Plugin implements SettingsHost {
  /** Configurações do Lidas de `data.json` ao carregar. */
  settings!: InkSettings;
  private applyTimer?: number;
  private removeCitationLinks?: () => void;
  private session?: Session;
  /** Botões no cabeçalho da aba do PDF ativo. */
  private header?: HeaderActions;
  private notebooks?: ReturnType<typeof registerNotebooks>;
  private view?: FileView;
  private path?: string;
  private states = new Map<string, DocumentState>();
  // Estado do documento aberto, usado pelos comandos de medição.
  private measured?: DocumentState["metrics"];
  private generation = 0;
  private disposed = false;
  private store?: SidecarStore;
  private catalog!: Catalog;
  // As trocas de aba e as renomeações esperam a última gravação em disco.
  private ready: Promise<void> = Promise.resolve();
  // Movimentações feitas pelo Obsidian neste aparelho (antigo →
  // novo) e caminhos antigos que ainda aguardam a conferência dos links.
  private history!: MoveHistory;
  // Última nota de destino de cada PDF, lembrada entre sessões.
  private destinations!: DestinationMemory;
  private movedPending = new Map<string, string>();
  private moveTimer?: number;
  // Marcadores de backlinks do PDF aberto.
  private backlinks?: {
    layer: BacklinkLayer;
    controller: AbortController;
    signature: string;
  };
  private backlinkTimer?: number;

  private flush = () => {
    if (!this.store?.count) return;
    const store = this.store;
    this.ready = this.ready
      .then(() => store.flush())
      .catch((error) => {
        new Notice("Falha ao consolidar a tinta. " + String(error));
      });
  };

  async onload() {
    this.disposed = false;
    const { workspace, vault } = this.app;
    this.settings = normalizeSettings(await this.loadData(), vault.configDir);
    this.notebooks = registerNotebooks(
      this,
      this.app,
      () => this.settings.saveDelay,
      () => this.settings.autoSwitch,
    );
    setPalette(this.settings.palette);
    this.addSettingTab(new InkSettingTab(this.app, this, this));
    this.destinations = new DestinationMemory(vault.getName());
    // Abrir um PDF pelo link de uma nota torna essa nota o destino dele.
    this.removeCitationLinks = installCitationLinks(this.app, (pdf, note) =>
      this.destinations.set(pdf, note),
    );
    this.catalog = new Catalog(vault.adapter, this.settings.folder);
    this.history = new MoveHistory(vault.getName());
    this.addCommand({
      id: "reload-annotations",
      name: "Abrir ou recarregar anotações do PDF",
      callback: () => void this.start(true),
    });
    const toggleTools = async () => {
      if (!this.session) await this.start(true);
      this.session?.toggleMenu();
    };
    this.addCommand({
      id: "toggle-tools",
      name: "Abrir ou recolher menu de ferramentas",
      callback: toggleTools,
    });
    this.addCommand({
      id: "toggle-outline",
      name: "Abrir ou recolher painel de anotações do PDF",
      callback: async () => {
        if (!this.session) await this.start(true);
        this.session?.toggleOutline();
      },
    });
    this.addCommand({
      id: "crop-area",
      name: "Recortar área do PDF como imagem",
      callback: async () => {
        if (!this.session) await this.start(true);
        this.session?.toggleCrop();
      },
    });
    this.addCommand({
      id: "audit-references",
      name: "Auditar referências a PDFs nas notas",
      callback: () =>
        new AuditModal(this.app, this.notes(), () => this.inventory()).open(),
    });
    this.addCommand({
      id: "export-markdown",
      name: "Exportar anotações do PDF para Markdown",
      callback: () => void this.exportAs("markdown"),
    });
    this.addCommand({
      id: "export-annotated-copy",
      name: "Exportar cópia do PDF com a tinta",
      callback: () => void this.exportAs("copy"),
    });
    this.addCommand({
      id: "export-measurements",
      name: "Exportar medições de desempenho",
      callback: () => void this.exportMeasurements(),
    });
    this.addCommand({
      id: "reset-measurements",
      name: "Zerar medições de desempenho do PDF",
      callback: () => {
        if (!this.measured) {
          new Notice("Abra um PDF com o InkLayer ativo.");
          return;
        }
        this.measured.resetPerformance();
        new Notice(
          "Medições zeradas. Feche a aba do PDF e reabra para medir a abertura.",
        );
      },
    });
    // Manter um caminho de volta no próprio Obsidian mesmo sem o botão.
    this.registerEvent(
      workspace.on("file-menu", (menu, file) => {
        const active = workspace.getActiveViewOfType(FileView);
        if (active?.getViewType() !== "pdf" || active.file?.path !== file.path)
          return;
        menu.addItem((item) =>
          item
            .setTitle("Ferramentas do InkLayer")
            .setIcon("pencil")
            .onClick(toggleTools),
        );
      }),
    );
    const refresh = () => void this.start(false);
    this.registerEvent(workspace.on("active-leaf-change", refresh));
    this.registerEvent(workspace.on("file-open", refresh));
    this.registerEvent(
      vault.on("rename", (file, oldPath) => {
        // Notas, PDFs e pastas: manter válidos os destinos lembrados.
        this.destinations.moved(oldPath, file.path);
        if (!oldPath.toLowerCase().endsWith(".pdf") && !("children" in file))
          return;
        const affected =
          this.path === oldPath || this.path?.startsWith(oldPath + "/");
        if (affected) this.detach();
        this.ready = this.ready
          .then(() => this.catalog.moved(oldPath, file.path))
          .catch((error) => {
            new Notice("Falha ao atualizar o vínculo do PDF. " + String(error));
          });
        if (affected) void this.ready.then(refresh);
        this.history.add(oldPath, file.path);
        this.checkMove(oldPath, file.path);
      }),
    );
    // O Obsidian avisa depois de reindexar notas alteradas. Esperar um pouco
    // agrupa a digitação em uma única atualização dos marcadores.
    this.registerEvent(
      this.app.metadataCache.on("resolved", () => {
        window.clearTimeout(this.backlinkTimer);
        this.backlinkTimer = window.setTimeout(
          () => this.refreshBacklinks(),
          300,
        );
      }),
    );
    this.registerDomEvent(document, "visibilitychange", () => {
      if (document.hidden) this.flush();
    });
    this.registerDomEvent(window, "pagehide", this.flush);
    workspace.onLayoutReady(refresh);
  }
  /**
   * Grava e aplica as configurações. A paleta, a espera para
   * gravar e a escrita automática valem ao reabrir as ferramentas do PDF,
   * o que é feito aqui sozinho, sem reiniciar o Obsidian. Esperar um pouco
   * agrupa a digitação de um nome de cor em uma única reabertura.
   */
  async updateSettings(change: Partial<InkSettings>) {
    const { folder } = this.settings;
    this.settings = normalizeSettings(
      { ...this.settings, ...change, folder },
      this.app.vault.configDir,
    );
    setPalette(this.settings.palette);
    this.fitColors();
    this.notebooks?.applySettings();
    await this.saveData(this.settings);
    window.clearTimeout(this.applyTimer);
    this.applyTimer = window.setTimeout(() => this.reopen(), 400);
  }
  /**
   * Muda a pasta de tinta levando os arquivos existentes. Antes, consolida
   * o diário e fecha o PDF anotado, para nenhuma gravação cair na pasta
   * antiga durante a mudança.
   */
  async changeFolder(raw: string) {
    const folder = normalizeFolder(raw, this.app.vault.configDir);
    if (!folder) {
      new Notice(
        "Pasta inválida. Use um caminho dentro do cofre, fora de " +
          this.app.vault.configDir +
          ', sem “..” nem os caracteres : * ? " < > |.',
      );
      return false;
    }
    const previous = this.settings.folder;
    if (folder === previous) return false;
    this.detach();
    let changed = false;
    const work = this.ready.then(async () => {
      const result = await moveInkFolder(
        this.app.vault.adapter,
        previous,
        folder,
      );
      if ("conflict" in result) {
        new Notice(
          "A pasta escolhida já tem arquivos de tinta com o mesmo nome. Nada foi movido. Confira: " +
            result.conflict.slice(0, 3).join(", "),
          12000,
        );
        return;
      }
      if ("error" in result) {
        new Notice(
          "Falha ao mover os arquivos de tinta. " +
            result.error +
            (result.moved
              ? " " + result.moved + " já estão na nova pasta: confira as duas."
              : ""),
          12000,
        );
        // Com arquivos nas duas pastas, ficar com a nova: a tinta movida
        // não some da tela, e os demais podem ser levados à mão.
        if (!result.moved) return;
      } else
        new Notice(
          result.moved
            ? result.moved + " arquivo(s) de tinta movido(s) para " + folder
            : "Pasta de tinta: " + folder,
        );
      this.settings = { ...this.settings, folder };
      this.catalog = new Catalog(this.app.vault.adapter, folder);
      await this.saveData(this.settings);
      changed = true;
    });
    this.ready = work.catch((error) => {
      new Notice("Falha ao mudar a pasta de tinta. " + String(error));
    });
    await this.ready;
    void this.start(false);
    return changed;
  }
  /**
   * Uma cor removida da paleta deixa de ser a cor ativa: a caneta passa à
   * primeira cor e o marca-texto à última, como no padrão (azul e amarelo).
   */
  private fitColors() {
    const colors = this.settings.palette.map((swatch) => swatch.color);
    for (const state of this.states.values()) {
      if (!colors.includes(state.color)) state.color = colors[0];
      if (!colors.includes(state.markerColor))
        state.markerColor = colors[colors.length - 1];
    }
  }
  /** Reabre as ferramentas do PDF ativo com as configurações atuais. */
  private reopen() {
    if (this.disposed || !this.session) return;
    this.detach();
    void this.start(false);
  }
  /** Exportação pedida pela paleta, pelo menu ⋯ ou pelo painel. */
  private async exportAs(kind: ExportKind) {
    if (!this.session) await this.start(true);
    const session = this.session;
    const path = this.path;
    if (!session || !path) return;
    const { strokes, notes } = session.annotations();
    if (kind === "copy") return this.exportCopy(path, strokes);
    new ExportModal(
      this.app,
      path,
      strokes,
      notes,
      (markdown) => session.deliver(markdown, "Exportação"),
      this.settings.templates,
    ).open();
  }
  /**
   * Grava `<nome>-anotado.pdf` ao lado do original, com a tinta
   * incorporada às páginas. O original só é lido.
   */
  private async exportCopy(path: string, strokes: readonly Stroke[]) {
    const vault = this.app.vault;
    const file = (target: string) => {
      const found = vault.getFileByPath(target);
      if (!found) throw Error("PDF não encontrado: " + target);
      return found;
    };
    try {
      const report = await exportAnnotatedCopy(
        path,
        strokes,
        {
          read: (target) => vault.readBinary(file(target)),
          exists: (target) => !!vault.getAbstractFileByPath(target),
          write: async (target, data) =>
            (await vault.createBinary(target, data)).path,
        },
        (message) => new Notice(message),
      );
      if (report) new Notice(copyMessage(report), 12000);
    } catch (error) {
      new Notice("Falha ao gerar a cópia anotada. " + String(error));
    }
  }
  /** Notas Markdown do cofre, para a auditoria de referências. */
  private notes(): NoteSource {
    const vault = this.app.vault;
    const file = (path: string) => {
      const note = vault.getFileByPath(path);
      if (!note) throw Error("Nota não encontrada: " + path);
      return note;
    };
    return {
      notes: () => vault.getMarkdownFiles().map((note) => note.path),
      read: (path) => vault.cachedRead(file(path)),
      process: (path, update) => vault.process(file(path), update),
    };
  }
  /** PDFs atuais, documentos anotados e movimentações da sessão. */
  private async inventory(): Promise<PdfInventory> {
    await this.ready;
    return {
      pdfs: this.app.vault
        .getFiles()
        .filter((file) => file.extension.toLowerCase() === "pdf")
        .map((file) => file.path),
      documents: await this.catalog.documents(),
      moves: this.history.moves,
    };
  }
  /**
   * Depois de mover um PDF ou uma pasta, o Obsidian pode atualizar os links
   * sozinho. Esperar alguns segundos e só avisar se algo ainda apontar para
   * o caminho antigo. As notas nunca são alteradas aqui: o reparo passa pela
   * prévia da auditoria.
   */
  private checkMove(oldPath: string, newPath: string) {
    this.movedPending.set(oldPath, newPath);
    window.clearTimeout(this.moveTimer);
    window.clearTimeout(this.backlinkTimer);
    this.moveTimer = window.setTimeout(async () => {
      const paths = [...this.movedPending];
      this.movedPending.clear();
      if (this.disposed) return;
      try {
        const inventory = await this.inventory();
        let count = 0;
        for (const [from, to] of paths)
          count += (await pendingAfterMove(this.notes(), inventory, from, to))
            .length;
        if (count)
          new Notice(
            count +
              " link(s) ainda apontam para o caminho antigo do PDF. Use “Auditar referências a PDFs nas notas” para revisar.",
            10000,
          );
      } catch (error) {
        new Notice(
          "Falha ao conferir os links após mover o PDF. " + String(error),
        );
      }
    }, 4000);
  }
  /**
   * Links das notas que o Obsidian resolveu para o PDF, agrupados por página.
   * `resolvedLinks` limita a leitura às notas que citam o arquivo.
   */
  private backlinkIndex(pdfPath: string) {
    const { metadataCache, vault } = this.app;
    const links: NoteLink[] = [];
    for (const [note, targets] of Object.entries(metadataCache.resolvedLinks)) {
      if (!targets[pdfPath]) continue;
      const file = vault.getFileByPath(note);
      const cache = file && metadataCache.getFileCache(file);
      if (!cache) continue;
      for (const ref of [...(cache.links ?? []), ...(cache.embeds ?? [])])
        links.push({
          note,
          link: ref.link,
          line: ref.position.start.line,
          display: ref.displayText,
        });
    }
    return backlinksByPage(
      pdfPath,
      links,
      (linkpath, note) =>
        metadataCache.getFirstLinkpathDest(linkpath, note)?.path,
    );
  }
  /** Recalcula os backlinks do PDF aberto e redesenha se algo mudou. */
  private refreshBacklinks() {
    const current = this.backlinks;
    if (!current || !this.path) return;
    const index = this.backlinkIndex(this.path);
    const next = signature(index);
    if (next === current.signature) return;
    current.signature = next;
    current.layer.update(index);
  }
  /**
   * Abre a nota na linha do link, ao lado do PDF. A aba da nota não recebe o
   * foco: o PDF continua ativo e as ferramentas permanecem abertas.
   */
  private async openBacklink(backlink: Backlink) {
    const { workspace, vault } = this.app;
    const file = vault.getFileByPath(backlink.note);
    if (!file) {
      new Notice("Nota não encontrada: " + backlink.note);
      return;
    }
    const existing = workspace
      .getLeavesOfType("markdown")
      .find((leaf) => leaf.getViewState().state?.file === backlink.note);
    const leaf = existing ?? workspace.getLeaf("split", "vertical");
    try {
      await leaf.openFile(file, {
        active: false,
        eState: { line: backlink.line },
      });
      if (existing) await workspace.revealLeaf(leaf);
    } catch (error) {
      new Notice("Não foi possível abrir a nota. " + String(error));
    }
  }
  private detach() {
    this.backlinks?.controller.abort();
    this.backlinks?.layer.destroy();
    this.backlinks = undefined;
    this.flush();
    this.generation++;
    this.header?.destroy();
    this.header = undefined;
    this.session?.destroy();
    this.session = undefined;
    this.view = undefined;
    this.path = undefined;
    this.store = undefined;
    this.measured = undefined;
  }
  /**
   * Grava o relatório de desempenho em uma nota de `InkLayer/Medições/`. Se
   * o cofre for sincronizado, a nota chega aos outros aparelhos.
   */
  private async exportMeasurements() {
    const metrics = this.measured;
    const view = this.view;
    const path = this.path;
    if (!metrics || !view || !path) {
      new Notice("Abra um PDF com o InkLayer ativo para exportar as medições.");
      return;
    }
    metrics.checkpoint();
    const now = new Date();
    const platform = Platform.isAndroidApp
      ? "android"
      : Platform.isMobile
        ? "móvel"
        : "computador";
    const orientation = window.innerWidth >= window.innerHeight;
    const text = buildReport({
      generatedAt: now,
      pluginVersion: this.manifest.version ?? "?",
      obsidianVersion: apiVersion ?? "?",
      platform,
      screen: {
        width: window.screen.width,
        height: window.screen.height,
        pixelRatio: window.devicePixelRatio || 1,
      },
      orientation: orientation ? "paisagem" : "retrato",
      documentPath: path,
      pageCount: PdfViewerAdapter.pageCount(view),
      latency: metrics.times,
      openings: metrics.openings,
      zooms: metrics.zooms,
      heap: metrics.heap,
    });
    const folder = "InkLayer/Medições";
    const target = folder + "/" + reportName(now, platform);
    try {
      const adapter = this.app.vault.adapter;
      await ensureFolder(adapter, folder);
      await adapter.write(target, text);
      new Notice("Medições exportadas para " + target);
    } catch (error) {
      new Notice("Falha ao exportar as medições. " + String(error));
    }
  }
  private async start(manual: boolean) {
    if (this.disposed) return;
    const view = this.app.workspace.getActiveViewOfType(FileView);
    const file = view?.file;
    const path = file?.path;
    if (
      !view ||
      !file ||
      !path?.toLowerCase().endsWith(".pdf") ||
      view.getViewType() !== "pdf"
    ) {
      this.detach();
      if (manual) new Notice("Abra um PDF do cofre para usar o InkLayer.");
      return;
    }
    if (!manual && view === this.view && path === this.path) return;
    this.detach();
    // Só medir a abertura quando o PDF.js ainda não desenhou
    // nenhuma página. Trocar para uma aba já carregada não é uma abertura.
    const openedAt = PdfViewerAdapter.rendered(view.contentEl)
      ? undefined
      : performance.now();
    this.view = view;
    this.path = path;
    const attempt = this.generation;
    const stale = () => attempt !== this.generation || view.file?.path !== path;
    try {
      await this.ready;
      if (stale()) return;
      const doc = await this.catalog.identify(
        path,
        file.stat?.size,
        file.stat?.mtime,
        PdfViewerAdapter.pageCount(view),
      );
      if (stale()) return;
      const store = new SidecarStore(
        this.app.vault.adapter,
        (message) => new Notice(message),
        localStorage,
        doc,
        this.app.vault.getName(),
        { folder: this.catalog.folder, saveDelay: this.settings.saveDelay },
      );
      this.store = store;
      const opening = store.open();
      this.ready = opening.then(
        () => {},
        () => {},
      );
      await opening;
      if (stale()) return;
      const state =
        this.states.get(doc.documentId) ??
        new DocumentState(doc.documentId, this.app.vault.getName());
      this.states.set(doc.documentId, state);
      const save = async (entries: Parameters<SidecarStore["change"]>[0]) => {
        try {
          await store.change(entries);
        } catch (error) {
          new Notice("Falha ao salvar a edição. " + String(error));
          throw error;
        }
      };
      const board = new NoteBoard(notesOf(store.entries()), store.device, save);
      const editor = new Editor(
        inkOf(store.entries()),
        store.device,
        save,
        state.history,
      );
      this.session = new Session(
        view.contentEl,
        editor,
        () => {
          state.writing = false;
          this.detach();
        },
        state,
        () => store.count,
        openedAt,
        path,
        this.app.workspace,
        board,
        {
          get: () => this.destinations.get(path),
          set: (note) => this.destinations.set(path, note),
        },
      );
      // Edições de post-its vindas do outro aparelho aparecem após a
      // próxima gravação, sem reabrir o PDF.
      const session = this.session;
      // Só com a opção experimental ligada nas configurações.
      session.routePen(this.settings.autoSwitch);
      session.onExport = (kind) => void this.exportAs(kind);
      session.onNotebooks = () => this.notebooks?.link();
      const header = new HeaderActions(view, {
        step: (direction) => session.step(direction),
        available: (direction) => session.canStep(direction),
        notebooks: () => this.notebooks?.open(),
      });
      this.header = header;
      session.onUpdate = () => header.update();
      store.onCommitted = (records) => {
        if (board.absorb(records.values())) {
          session.notes.refresh();
          session.outline.refresh();
        }
      };
      // O PNG vai para os anexos e o Markdown para a cópia.
      session.onCrop = (page, image, notePath) =>
        void saveCrop(
          canvasToPng(image),
          { pdfPath: path, page, notePath, date: new Date() },
          {
            availablePath: (name, source) =>
              this.app.fileManager.getAvailablePathForAttachment(name, source),
            write: async (target, data) =>
              (await this.app.vault.createBinary(target, data)).path,
            copy: (text) => navigator.clipboard.writeText(text),
          },
          (message) => new Notice(message, 8000),
        );
      // Backlinks das notas na margem das páginas citadas.
      const controller = new AbortController();
      const layer = new BacklinkLayer(view.contentEl, controller.signal);
      layer.onOpen = (backlink) => void this.openBacklink(backlink);
      this.backlinks = { layer, controller, signature: "" };
      session.onPagesRefreshed = (pages) => layer.sync(pages);
      layer.sync(session.pages);
      this.refreshBacklinks();
      this.measured = state.metrics;
    } catch (error) {
      if (attempt !== this.generation) return;
      this.detach();
      new Notice("Falha ao abrir a tinta. " + String(error));
    }
  }
  onunload() {
    window.clearTimeout(this.moveTimer);
    window.clearTimeout(this.applyTimer);
    this.removeCitationLinks?.();
    this.disposed = true;
    this.detach();
  }
}
