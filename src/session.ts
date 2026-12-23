import { Notice, type Workspace } from "obsidian";
import { citation, copyCitation, noteCallout, type Excerpt } from "./citation";
import {
  insertCitation,
  openNotes,
  pickDestination,
  type Destination,
} from "./destination";
import { Editor } from "./editor";
import { EraserGesture, partialEraser } from "./eraser";
import { Toolbar, type ExportKind } from "./toolbar";
import { DocumentState } from "./metrics";
import { sample, percentile, type Stroke } from "./ink";
import { PdfViewerAdapter } from "./viewer";
import { zoomKey } from "./benchmark";
import { NoteBoard } from "./notes";
import { NoteLayer } from "./note-layer";
import { OutlinePanel } from "./outline-panel";
import type { OutlineItem } from "./outline";
import { AreaCrop } from "./crop-tool";
import { PenRouter } from "./pen-routing";
import { HighlightPanel } from "./highlight-panel";
import type { Entry } from "./document";

/**
 * Posição do post-it criado a partir de um grifo: o canto superior direito
 * do primeiro retângulo do grifo guiado ou o último ponto do grifo livre.
 */
function noteAnchor(s: Stroke): [number, number] {
  const clamp = (v: number) => Math.max(0, Math.min(1, v));
  const rect = s.rects?.[0];
  if (rect) return [clamp(rect[0] + rect[2]), clamp(rect[1])];
  const last = s.points[s.points.length - 1] ?? [0, 0];
  return [clamp(last[0]), clamp(last[1])];
}

// A camada de entrada fica fora da árvore do PDF.js. Assim o leitor não
// recebe o contato inicial da caneta nem os toques simultâneos da palma.
export class Session {
  private viewer: PdfViewerAdapter;
  private listeners = new AbortController();
  private toolbar: Toolbar;
  private input = document.createElement("div");
  private current?: {
    id: number;
    canvas: HTMLCanvasElement;
    stroke: Stroke;
    guide?: ReturnType<PdfViewerAdapter["guided"]>;
    /** Traço da caneta em Ler, sem a superfície de escrita. */
    fromRead?: boolean;
    /** Gesto de borracha em curso. */
    eraser?: EraserGesture;
    /** Grifo cujo trecho este arrasto refaz, em "Ajustar trecho". */
    adjust?: string;
  };
  private touches = new Set<number>();
  readonly notes: NoteLayer;
  readonly outline: OutlinePanel;
  /** Páginas visíveis na última atualização do leitor. */
  pages = new Map<number, HTMLElement>();
  /**
   * Avisado com as páginas visíveis após cada atualização do leitor, depois
   * dos post-its. Outras camadas, como os backlinks, usam o mesmo hospedeiro.
   */
  onPagesRefreshed?: (pages: Map<number, HTMLElement>) => void;
  /**
   * Envia Markdown à nota de destino escolhida no menu. Retorna verdadeiro se
   * o texto chegou ao editor. Usado por citações, post-its e exportação.
   */
  readonly deliver: (markdown: string, kind: string) => boolean;
  /** Grifos, traços e post-its ativos, para a exportação. */
  readonly annotations: () => {
    strokes: Editor["strokes"];
    notes: NoteBoard["active"];
  };
  /**
   * Recebe o recorte composto com a página e a nota de destino
   * escolhida, se houver. A gravação no cofre fica a cargo do plugin.
   */
  onCrop?: (page: number, image: HTMLCanvasElement, notePath?: string) => void;
  /** Pedido para vincular um caderno a este PDF, pelo menu ⋯. */
  onNotebooks?: () => void;
  /** Pedido de exportação, pelo menu ⋯ ou pelo painel de anotações. */
  onExport?: (kind: ExportKind) => void;
  /** Avisado quando o histórico ou o estado das ferramentas pode ter mudado. */
  onUpdate?: () => void;
  private crop: AreaCrop;
  /** A caneta escreve em Ler, quando ligado nas configurações. */
  private router?: PenRouter;
  /** Painel de edição do grifo tocado em Ler. */
  readonly highlight: HighlightPanel;
  /**
   * Grifo em "Ajustar trecho": o próximo arrasto sobre as palavras, com
   * caneta, mouse ou dedo, refaz o trecho dele na mesma página.
   */
  private adjusting?: string;
  /** Ferramentas de Ler que, ativas, impedem a escrita direta da caneta. */
  private readingTool = () => false;
  private cancelMarker = () => {};
  private timer: number;
  private opening = 0;
  constructor(
    private root: HTMLElement,
    private editor: Editor,
    close: () => void,
    private state = new DocumentState(),
    private queued = () => 0,
    openedAt?: number,
    path = "",
    workspace?: Workspace,
    board = new NoteBoard([], "", () => Promise.resolve()),
    /** Nota de destino lembrada para este PDF, entre sessões. */
    memory?: { get(): string | undefined; set(note?: string): void },
  ) {
    this.viewer = new PdfViewerAdapter(root, editor.strokes);
    this.viewer.onSurfacesChanged = this.sampleSurfaces;
    this.notes = new NoteLayer(
      root,
      board,
      (e) => this.viewer.pointOnPage(e),
      (work) => this.track(work.then(() => {})),
      this.listeners.signal,
    );
    this.notes.onChange = () => this.toolbar?.update();
    this.viewer.onPagesRefreshed = (pages) => {
      this.pages = pages;
      this.toolbar?.menu.place(PdfViewerAdapter.nativeBar(root));
      this.notes.sync(pages);
      this.onPagesRefreshed?.(pages);
    };
    this.viewer.invisible = this.state.invisible;
    // O leitor já atualizou as páginas no construtor. Repetir com o gancho
    // ligado posiciona os post-its e aplica a visibilidade da tinta.
    this.viewer.redraw();
    if (openedAt !== undefined) this.watchOpening(openedAt);
    this.input.className = "inklayer-input";
    this.input.hidden = !this.state.writing;

    root.appendChild(this.input);
    const tool = (selectedTool: DocumentState["tool"]) => {
      this.cancel();
      this.state.tool = selectedTool;
      this.state.invisible = this.viewer.invisible = false;
      this.input.classList.toggle("inklayer-eraser", selectedTool === "eraser");
      this.viewer.redraw();
    };
    this.input.classList.toggle(
      "inklayer-eraser",
      this.state.tool === "eraser",
    );
    // Envio comum de citações e post-its. Nunca escolhe outra nota sozinho.
    // Notas abertas em edição, já com o destino lembrado restaurado se a
    // mesma nota estiver entre elas.
    const notes = () => {
      const open = workspace ? openNotes(workspace) : [];
      state.destination = pickDestination(
        open,
        state.destination,
        memory?.get(),
      );
      return open;
    };
    const deliver = (this.deliver = (markdown: string, kind: string) => {
      notes();
      if (!state.destination || !workspace) {
        new Notice(
          "Escolha no menu uma nota aberta em modo de edição como destino.",
        );
        return false;
      }
      try {
        insertCitation(workspace, state.destination, markdown);
      } catch (error) {
        new Notice(
          error instanceof Error ? error.message : "Falha ao enviar à nota.",
        );
        return false;
      }
      new Notice(kind + " enviado(a) para " + state.destination.path);
      return true;
    });
    this.annotations = () => ({
      strokes: this.editor.strokes,
      notes: board.active,
    });
    // O grifo apagado deixa de ser citado; o comentário segue com a página.
    this.notes.onSend = (note) => {
      const highlight = this.editor.strokes.find(
        (s) => s.strokeId === note.highlightId && typeof s.text === "string",
      );
      const excerpt = highlight?.text
        ? {
            page: highlight.page,
            text: highlight.text,
            selection: highlight.selection,
          }
        : undefined;
      return deliver(noteCallout(path, note, excerpt), "Post-it");
    };
    // Capturar antes que o foco do menu ou do seletor de notas desfaça a seleção.
    let saved: Excerpt | undefined;
    const selected = () => this.viewer.excerpt() ?? saved;
    const marker = this.viewer.marker(this.listeners.signal, () => {
      saved = this.viewer.excerpt();
      if (!saved) new Notice("Arraste sobre texto selecionável do PDF.");
      this.toolbar.update();
    });
    this.cancelMarker = () => marker.cancel();
    this.readingTool = () =>
      marker.active() ||
      this.crop.active() ||
      this.notes.placing ||
      !!this.adjusting;
    // O arrasto termina o modo; a imagem sai do bitmap do leitor.
    this.crop = new AreaCrop(
      root,
      this.listeners.signal,
      (target) => this.viewer.pageAt(target),
      (page, region) => {
        this.toolbar.update();
        const image = this.viewer.crop(page.element, region);
        if (typeof image === "string") return void new Notice(image);
        notes();
        if (this.onCrop)
          this.onCrop(page.number, image, state.destination?.path);
      },
    );
    // Edição de um grifo existente: cor, trecho, post-it vinculado e exclusão.
    // Cada mudança é uma revisão nova do mesmo grifo; ↶ e ↷ a desfazem.
    const excerptOf = (id: string) => {
      const s = this.entry(id);
      return s && typeof s.text === "string" && s.text
        ? { page: s.page, text: s.text, selection: s.selection }
        : undefined;
    };
    this.highlight = new HighlightPanel(
      {
        color: (id, color) => {
          const work = this.editor.edit(id, { color });
          if (work) this.track(work);
          this.viewer.redraw();
        },
        send: (id) => {
          const excerpt = excerptOf(id);
          if (excerpt && deliver(citation(path, excerpt), "Citação"))
            this.highlight.close();
        },
        copy: (id) => {
          const excerpt = excerptOf(id);
          if (excerpt)
            void copyCitation(path, excerpt, (message) => new Notice(message));
        },
        adjust: (id) => this.toggleAdjust(id),
        note: (id) => {
          const s = this.entry(id);
          if (!s) return;
          this.highlight.close();
          this.notes.createAt({
            page: s.page,
            anchor: noteAnchor(s),
            highlightId: id,
          });
        },
        remove: (id) => {
          this.track(this.editor.erase([id]));
          this.viewer.redraw();
        },
        closed: () => this.stopAdjust(),
      },
      this.listeners.signal,
    );
    root.appendChild(this.highlight.panel);
    // O salto rola o leitor e retoma a ação de cada item. O post-it
    // abre para edição; o grifo guiado fica pronto para Enviar à nota.
    const jump = (page: number, item?: OutlineItem) => {
      this.outline.close();
      this.toolbar.menu.collapse();
      if (!this.viewer.reveal(page, item?.top ?? 0))
        return void new Notice(
          "A página " + page + " não está disponível no leitor.",
        );
      if (item?.kind === "note") this.notes.open(item.id);
      else if (item?.kind === "highlight") {
        if (item.text)
          saved = { page, text: item.text, selection: item.selection };
        const s = this.entry(item.id);
        if (s) this.highlight.open(s);
      }
      this.toolbar.update();
    };
    this.outline = new OutlinePanel(
      () => ({ strokes: this.editor.strokes, notes: board.active }),
      jump,
      this.listeners.signal,
    );
    this.outline.onExport = () => {
      this.outline.close();
      this.onExport?.("markdown");
    };
    this.outline.onChange = () => this.toolbar?.update();
    this.toolbar = new Toolbar(this.state, this.listeners.signal, {
      outline: () => this.toggleOutline(),
      outlineOpen: () => this.outline.open,
      copy: () =>
        void copyCitation(
          path,
          selected() ?? this.viewer.pageLink(),
          (message) => new Notice(message),
        ),
      notes,
      choose: (destination?: Destination) => {
        state.destination = destination;
        memory?.set(destination?.path);
      },
      send: () => {
        const excerpt = selected();
        if (!excerpt)
          return void new Notice("Selecione um trecho do PDF antes de enviar.");
        if (!deliver(citation(path, excerpt), "Citação")) return;
        saved = undefined;
        if (this.viewer.excerpt())
          root.ownerDocument.getSelection()?.removeAllRanges();
        this.toolbar.menu.collapse();
      },
      marking: () => marker.active(),
      mark: () => {
        saved = undefined;
        this.highlight.close();
        this.crop.cancel();
        this.notes.cancelPlacement();
        marker.toggle();
        this.toolbar.menu.collapse();
      },
      placingNote: () => this.notes.placing,
      cropping: () => this.crop.active(),
      crop: () => this.toggleCrop(),
      addNote: () => {
        marker.cancel();
        this.crop.cancel();
        this.notes.toggleCreate();
        this.toolbar.menu.collapse();
      },
      mode: () => {
        saved = undefined;
        marker.cancel();
        this.crop.cancel();
        this.notes.cancelPlacement();
        this.notes.close();
        this.highlight.close();
        this.cancel();
        this.touches.clear();
        this.state.writing = !this.state.writing;
        this.input.hidden = !this.state.writing;
        if (this.state.writing) tool("pen");
        this.update();
      },
      tool,
      step: (dir) => this.step(dir),
      notebooks: () => this.onNotebooks?.(),
      export: (kind) => this.onExport?.(kind),
      toggle: () => {
        this.cancel();
        this.state.invisible = this.viewer.invisible = !this.state.invisible;
        if (this.state.invisible) {
          this.highlight.close();
          this.crop.cancel();
          this.state.writing = false;
          this.input.hidden = true;
        }
        this.viewer.redraw();
        this.update();
      },
      close,
    });
    const dock = this.toolbar.menu.dock;
    dock.appendChild(this.outline.panel);
    root.appendChild(dock);
    this.toolbar.menu.place(PdfViewerAdapter.nativeBar(root));
    this.toolbar.update();
    // Abrir o menu recolhe o painel, para os dois não disputarem a coluna.
    const opened = this.toolbar.menu.onOpen;
    this.toolbar.menu.onOpen = () => {
      this.outline.close();
      opened?.();
    };
    root.ownerDocument.addEventListener(
      "pointerdown",
      (e) => {
        // Tocar fora do painel do grifo o fecha, exceto durante o ajuste do
        // trecho, cujo arrasto acontece na página.
        if (!this.adjusting && !this.highlight.panel.contains(e.target as Node))
          this.highlight.close();
        if (!this.toolbar.menu.contains(e.target as Node)) {
          saved = undefined;
          this.outline.close();
        } else if (this.toolbar.menu.panel.hidden)
          saved = this.viewer.excerpt() ?? saved;
      },
      { capture: true, signal: this.listeners.signal },
    );
    root.addEventListener(
      "click",
      (e) => {
        if (
          this.writing ||
          marker.active() ||
          this.crop.active() ||
          this.viewer.excerpt()
        )
          return;
        // Tocar em um grifo abre o painel de edição. O trecho também fica
        // pronto para Enviar à nota e Copiar citação no menu.
        const found = this.viewer.highlightAt(e);
        if (!found) return;
        if (typeof found.text === "string" && found.text)
          saved = {
            page: found.page,
            text: found.text,
            selection: found.selection,
          };
        this.toolbar.menu.collapse();
        this.highlight.open(found);
      },
      { signal: this.listeners.signal },
    );
    for (const kind of [
      "pointerdown",
      "pointermove",
      "pointerup",
      "pointercancel",
      "lostpointercapture",
    ] as const)
      this.input.addEventListener(kind, this.pointer, {
        capture: true,
        signal: this.listeners.signal,
      });
    // Bloquear também os eventos legados de toque usados para pinça.
    for (const type of [
      "touchstart",
      "touchmove",
      "touchend",
      "touchcancel",
      "contextmenu",
    ]) {
      this.input.addEventListener(
        type,
        (event) => {
          if (event.cancelable) event.preventDefault();
          event.stopPropagation();
        },
        { passive: false, signal: this.listeners.signal },
      );
    }
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.hidden) this.state.metrics.checkpoint();
      },
      { signal: this.listeners.signal },
    );
    this.update();
    // Atualizar após zoom e rolagem sem medir o custo do painel durante a escrita.
    this.timer = window.setInterval(() => {
      if (
        !this.current &&
        !this.toolbar.status.hidden &&
        !this.toolbar.menu.panel.hidden
      )
        this.update();
    }, 1000);
  }
  // Guardar o pico de pixels de cada zoom e o maior heap JS.
  // Roda após cada atualização das superfícies, nunca durante um traço.
  private sampleSurfaces = () => {
    const metrics = this.state.metrics;
    if (this.viewer.count) {
      const { scaleFactor, pageWidth } = this.viewer.zoom;
      metrics.surfaces(
        zoomKey(scaleFactor, pageWidth),
        this.viewer.pixels,
        this.viewer.count,
      );
    }
    // `performance.memory` é uma extensão do Chromium e pode faltar.
    const heap = (performance as { memory?: { usedJSHeapSize?: number } })
      .memory?.usedJSHeapSize;
    if (heap && heap > metrics.heap) metrics.heap = heap;
  };
  /**
   * Mede quando a primeira página do PDF.js e a primeira
   * superfície de tinta aparecem. `openedAt` só é informado quando nenhuma
   * página estava desenhada no início da abertura. Verificar a cada quadro
   * custa pouco e termina na primeira medição ou após 30 s.
   */
  private watchOpening(openedAt: number) {
    let viewer: number | undefined;
    let ink: number | undefined;
    const check = () => {
      this.opening = 0;
      const now = performance.now();
      if (ink === undefined && this.viewer.count) ink = now - openedAt;
      if (viewer === undefined && PdfViewerAdapter.rendered(this.root))
        viewer = now - openedAt;
      if (viewer !== undefined && ink !== undefined) {
        const openings = this.state.metrics.openings;
        openings.push({ viewer, ink });
        if (openings.length > 100) openings.shift();
        this.state.metrics.checkpoint();
        return;
      }
      if (now - openedAt < 30_000) this.opening = requestAnimationFrame(check);
    };
    check();
  }
  /** A superfície de escrita cobre o leitor: em Escrever ou no ajuste. */
  private get writing() {
    return this.state.writing || !!this.adjusting;
  }
  /** Traço ou grifo ativo pelo identificador. */
  private entry(id: string): Entry | undefined {
    return this.editor.strokes.find((s) => s.strokeId === id);
  }
  /**
   * Liga ou desliga "Ajustar trecho" para o grifo guiado. Enquanto ativo, a
   * superfície de entrada cobre as páginas e o próximo arrasto refaz o
   * trecho; a página não rola até terminar ou cancelar.
   */
  private toggleAdjust(id: string) {
    if (this.adjusting) return this.stopAdjust();
    const s = this.entry(id);
    if (!s || typeof s.text !== "string") return;
    this.cancelMarker();
    this.crop.cancel();
    this.notes.cancelPlacement();
    this.root.ownerDocument.getSelection()?.removeAllRanges();
    this.adjusting = id;
    this.input.hidden = false;
    this.highlight.adjusting(true);
    new Notice(
      "Arraste sobre as palavras da página " +
        s.page +
        " para refazer o grifo.",
    );
    this.update();
  }
  private stopAdjust() {
    if (!this.adjusting) return;
    this.cancel();
    this.adjusting = undefined;
    this.input.hidden = !this.writing;
    this.highlight.adjusting(false);
    this.viewer.redraw();
    this.update();
  }
  /**
   * Liga ou desliga a escrita direta com a caneta em Ler. Os modos
   * manuais continuam disponíveis: Escrever fixa a escrita até tocar em Ler.
   */
  routePen(on: boolean) {
    if (this.current?.fromRead) this.cancel();
    this.router?.destroy();
    this.state.penRouting = on;
    const metrics = this.state.metrics;
    this.router = on
      ? new PenRouter(this.root, {
          available: () =>
            !this.writing && !this.state.invisible && !this.readingTool(),
          onPage: (e) => !!this.viewer.pageAt(e.target) && !!this.viewer.hit(e),
          start: (e, lead) => {
            metrics.penContact(lead);
            this.root.ownerDocument.getSelection()?.removeAllRanges();
            this.handle(e, this.root);
          },
          follow: (e) => this.handle(e, this.root),
          palm: () => metrics.penPalms++,
        })
      : undefined;
    this.update();
  }
  /** Abre ou recolhe o painel de anotações, sempre com o menu recolhido. */
  toggleOutline() {
    this.toolbar.menu.collapse();
    this.outline.toggle();
    this.update();
  }
  /**
   * Liga ou desliga o recorte de área. Só existe em Ler: em Escrever, a
   * superfície de entrada recebe a caneta. Cancela o marca-texto e o post-it.
   */
  toggleCrop() {
    if (this.state.writing)
      return void new Notice(
        this.state.penRouting
          ? "Libere a navegação no cadeado para recortar uma área."
          : "Toque em Ler para recortar uma área.",
      );
    this.root.ownerDocument.getSelection()?.removeAllRanges();
    this.cancelMarker();
    this.notes.cancelPlacement();
    this.highlight.close();
    this.crop.toggle();
    this.toolbar.menu.collapse();
    if (this.crop.active())
      new Notice("Arraste sobre a página para recortar a área.");
    this.update();
  }
  /** Desfaz ou refaz. Durante um traço é ignorado: pode ser a palma. */
  step(direction: "undo" | "redo") {
    if (this.current) return;
    this.track(this.editor.step(direction));
    this.viewer.redraw();
  }
  canStep(direction: "undo" | "redo") {
    return !!this.editor.history[direction].length;
  }
  toggleMenu() {
    this.toolbar.menu.toggle();
    this.update();
  }
  private track(work: Promise<void>) {
    this.state.pending++;
    this.update();
    void work
      .catch(() => {
        this.state.failed++;
      })
      .finally(() => {
        this.outline.refresh();
        this.state.pending--;
        this.update();
      });
  }
  private update() {
    this.toolbar.update();
    this.onUpdate?.();
    const summary =
      this.viewer.count === 0
        ? "Aguardando página do leitor"
        : [
            this.state.penRouting
              ? this.state.writing
                ? "Navegação bloqueada"
                : "Navegação livre"
              : this.state.writing
                ? "Escrita fixa"
                : "Leitura",
            ...(this.state.penRouting ? [this.state.metrics.penSummary()] : []),
            this.editor.strokes.length === 1
              ? "1 traço"
              : this.editor.strokes.length + " traços",
            this.notes.count === 1
              ? "1 post-it"
              : this.notes.count + " post-its",
            Math.max(this.state.pending, this.queued()) + " gravando",
            this.state.failed + " falhas",
            "entrada " + this.state.metrics.lastPointer,
            "pressão máx. " + this.state.metrics.pressure.toFixed(2),
            "botões " + this.state.metrics.buttons,
            "toques com caneta " + this.state.metrics.simultaneous,
            "cancelamentos " +
              this.state.metrics.cancels +
              " (" +
              this.state.metrics.lastCancel +
              ")",
            "quadro n=" +
              this.state.metrics.times.length +
              " mediana " +
              percentile(this.state.metrics.times, 0.5) +
              " p95 " +
              percentile(this.state.metrics.times, 0.95) +
              " ms",
            "aberturas " + this.state.metrics.openings.length,
            this.viewer.pixels + " px RGBA",
          ].join(" · ");
    if (this.toolbar.status.textContent !== summary)
      this.toolbar.status.textContent = summary;
  }
  private cancel() {
    if (!this.current) return;
    this.toolbar.menu.drawing(false);
    this.current = undefined;
    this.viewer.active = undefined;
    this.viewer.erasing.clear();
    this.viewer.pieces = [];
    this.viewer.redraw();
  }
  private pointer = (e: PointerEvent) => {
    if (this.writing) this.handle(e, this.input);
  };
  /**
   * Desenha, apaga ou grifa com um evento já destinado à escrita. `surface`
   * captura o ponteiro: a superfície de escrita ou, com a caneta em Ler, a
   * raiz do leitor, que permanece mesmo se o PDF.js trocar a página.
   */
  private handle(e: PointerEvent, surface: HTMLElement) {
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    if (e.type === "pointerdown") {
      if (!this.current) this.state.metrics.lastPointer = e.pointerType;
      this.state.metrics.buttons |= e.buttons;
    }
    // No ajuste do trecho, o dedo também arrasta: é um gesto único e
    // explícito, iniciado pelo painel.
    const adjustTarget = this.adjusting
      ? this.entry(this.adjusting)
      : undefined;
    if (e.pointerType === "touch" && !adjustTarget) {
      if (e.type === "pointerdown") {
        this.touches.add(e.pointerId);
        if (this.current) this.state.metrics.simultaneous++;
      }
      if (e.type === "pointerup" || e.type === "pointercancel")
        this.touches.delete(e.pointerId);
      return;
    }
    if (
      e.pointerType !== "pen" &&
      e.pointerType !== "mouse" &&
      !(adjustTarget && e.pointerType === "touch")
    )
      return;
    if (e.type === "pointerdown" && !this.current && e.button === 0) {
      const hit = this.viewer.hit(e);
      if (!hit) return;
      if (adjustTarget) {
        if (hit.page !== adjustTarget.page)
          return void new Notice(
            "Arraste sobre as palavras da página " + adjustTarget.page + ".",
          );
        // O grifo antigo some durante o arrasto; a prévia mostra o novo.
        const stroke: Stroke = {
          page: hit.page,
          points: [],
          color: adjustTarget.color,
          width: adjustTarget.width,
          opacity: adjustTarget.opacity,
          text: null,
        };
        this.viewer.erasing.add(adjustTarget.strokeId);
        this.current = {
          id: e.pointerId,
          stroke,
          canvas: hit.canvas,
          guide: this.viewer.guided(hit.canvas, e),
          adjust: adjustTarget.strokeId,
        };
        this.viewer.active = stroke;
        surface.setPointerCapture(e.pointerId);
        this.toolbar.menu.drawing(true);
      }
    }
    if (e.type === "pointerdown" && !this.current && e.button === 0) {
      const hit = this.viewer.hit(e);
      if (!hit) return;
      if (this.touches.size) this.state.metrics.simultaneous++;
      const stroke: Stroke = {
        page: hit.page,
        points: [],
        color: this.state.activeColor,
        width: this.state.marking ? 0.025 : this.state.width,
        opacity: this.state.marking ? 0.35 : 1,
        ...(this.state.marking ? { text: null } : {}),
      };
      const guide =
        this.state.tool === "highlighter"
          ? this.viewer.guided(hit.canvas, e)
          : undefined;
      this.current = {
        id: e.pointerId,
        stroke,
        canvas: hit.canvas,
        guide,
        fromRead: surface === this.root,
        eraser:
          this.state.tool === "eraser"
            ? new EraserGesture(partialEraser(), this.viewer.erasing)
            : undefined,
      };
      if (this.state.tool !== "eraser") this.viewer.active = stroke;
      surface.setPointerCapture(e.pointerId);
      this.toolbar.menu.drawing(true);
    }
    const cur = this.current;
    if (!cur || cur.id !== e.pointerId) return;
    if (
      e.type === "pointercancel" ||
      e.type === "lostpointercapture" ||
      !cur.canvas.isConnected
    ) {
      this.state.metrics.lastCancel = cur.canvas.isConnected
        ? e.type
        : "página removida";
      this.state.metrics.cancels++;
      if (cur.fromRead) this.state.metrics.penCancels++;
      this.cancel();
      this.update();
      return;
    }
    const box = cur.canvas.getBoundingClientRect();
    if (!box.width || !box.height) {
      this.cancel();
      return;
    }
    const group = e.getCoalescedEvents?.();
    const points = cur.stroke.points;
    if (cur.guide) cur.guide(cur.stroke, e.clientX, e.clientY);
    else
      for (const event of group?.length ? group : [e]) {
        this.state.metrics.pressure = Math.max(
          this.state.metrics.pressure,
          event.pressure,
        );
        this.state.metrics.buttons |= event.buttons;
        const point = sample(event, box);
        // Ao levantar a ponta, a pressão costuma vir zerada. Manter a
        // última amostra evita engrossar artificialmente o fim do traço.
        if (e.type === "pointerup" && points.length)
          point[2] = points[points.length - 1][2];
        const previous = points[points.length - 1] ?? point;
        if (cur.eraser) {
          const page = this.editor.strokes.filter(
            (entry) => entry.page === cur.stroke.page,
          );
          if (cur.eraser.move(page, previous, point, box).length) {
            this.viewer.pieces = cur.eraser.pieces;
            this.viewer.previewMarker(cur.canvas, cur.stroke.page);
          }
        } else if (this.state.tool === "pen")
          this.viewer.line(cur.canvas, previous, point, cur.stroke);
        points.push(point);
      }
    if (this.state.marking || cur.adjust)
      this.viewer.previewMarker(cur.canvas, cur.stroke.page);
    const start = e.timeStamp;
    requestAnimationFrame(() => {
      this.state.metrics.times.push(performance.now() - start);
      if (this.state.metrics.times.length > 1000)
        this.state.metrics.times.shift();
    });
    if (e.type === "pointerup") {
      this.toolbar.menu.drawing(false);
      this.current = undefined;
      this.viewer.active = undefined;
      if (cur.adjust) {
        this.finishAdjust(cur.adjust, cur.stroke);
        return;
      }
      if (cur.eraser) {
        const ids = [...this.viewer.erasing];
        this.viewer.erasing.clear();
        this.viewer.pieces = [];
        if (ids.length) this.track(this.editor.erase(ids, cur.eraser.pieces));
        this.viewer.redraw();
      } else if (cur.guide && (!cur.stroke.text || !cur.stroke.rects?.length)) {
        new Notice("Arraste sobre as palavras para grifar.");
      } else this.track(this.editor.draw(cur.stroke));
    }
  }
  /** Grava o trecho refeito e devolve o painel ao grifo atualizado. */
  private finishAdjust(id: string, stroke: Stroke) {
    this.viewer.erasing.delete(id);
    if (!stroke.text || !stroke.rects?.length) {
      new Notice("Arraste sobre as palavras para grifar.");
      this.viewer.redraw();
      return;
    }
    const work = this.editor.edit(id, {
      text: stroke.text,
      rects: stroke.rects,
      selection: stroke.selection,
    });
    if (work) this.track(work);
    this.stopAdjust();
    const updated = this.entry(id);
    if (updated) this.highlight.open(updated);
  }
  destroy() {
    this.router?.destroy();
    this.highlight.panel.remove();
    this.state.metrics.checkpoint();
    window.clearInterval(this.timer);
    cancelAnimationFrame(this.opening);
    this.notes.destroy();
    this.listeners.abort();
    this.input.remove();
    this.toolbar.destroy();
    this.viewer.destroy();
  }
}
