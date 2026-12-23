/**
 * Interface dos post-its: marcadores na página e painel de edição.
 *
 * Responsabilidades:
 * - Desenhar um pequeno marcador por nota ativa dentro do elemento da página.
 *   A posição usa porcentagens, então o marcador acompanha zoom e rolagem sem
 *   recalcular coordenadas.
 * - Receber o toque que posiciona uma nota nova ou movida.
 * - Editar o texto em um painel fixo no topo do leitor. No tablet, o teclado
 *   ocupa a parte de baixo da tela e não encobre o campo.
 *
 * Premissas:
 * - Em Escrever, a superfície de entrada cobre as páginas. Os marcadores ficam
 *   abaixo dela e não interceptam a caneta.
 * - Abrir e recolher o painel não grava nada. Só mudanças de texto, posição ou
 *   exclusão chegam ao `NoteBoard`.
 * - O leitor observa mutações no DOM. Por isso os marcadores de uma página só
 *   são recriados quando o conteúdo deles muda; caso contrário, cada
 *   atualização provocaria outra.
 */
import { Notice, setIcon } from "obsidian";
import { conflictMark, type Anchor, type NoteBoard } from "./notes";

interface Spot {
  page: number;
  anchor: Anchor;
  highlightId?: string;
}
type Placement = { kind: "create" } | { kind: "move"; id: string };

/** Intervalo sem digitar antes de registrar o texto no diário local. */
const typingDelay = 1000;

export class NoteLayer {
  readonly panel = document.createElement("div");
  private field = document.createElement("textarea");
  private heading = document.createElement("span");
  private remove = document.createElement("button");
  private pages = new Map<number, HTMLElement>();
  private hosts = new Map<number, HTMLElement>();
  private placement?: Placement;
  /** Nota aberta no painel. `draft` indica uma nota ainda não gravada. */
  private editing?: { id?: string; draft?: Spot; saved: string };
  private timer?: ReturnType<typeof setTimeout>;
  private swallowClick = false;
  private shown = -1;
  /** Avisado quando o modo de posicionamento ou a contagem de notas muda. */
  onChange?: () => void;
  /**
   * Envia o post-it aberto à nota de destino. Retorna verdadeiro se o texto
   * chegou ao editor, para recolher o painel; em caso de falha, o painel
   * continua aberto e o texto, intacto.
   */
  onSend?: (note: Spot & { text: string }) => boolean;

  constructor(
    private root: HTMLElement,
    private board: NoteBoard,
    private locate: (e: MouseEvent) => Spot | undefined,
    private track: (work: Promise<unknown>) => void,
    signal: AbortSignal,
  ) {
    this.buildPanel(signal);
    root.appendChild(this.panel);
    const options = { capture: true, signal };
    // Capturar antes do leitor para não iniciar seleção de texto.
    root.addEventListener("pointerdown", this.place, options);
    root.addEventListener(
      "click",
      (e) => {
        if (!this.swallowClick) return;
        this.swallowClick = false;
        e.preventDefault();
        e.stopPropagation();
      },
      options,
    );
    // Um toque fora do painel recolhe a nota e grava o texto pendente.
    root.ownerDocument.addEventListener(
      "pointerdown",
      (e) => {
        if (this.panel.hidden) return;
        const path = e.composedPath();
        if (path.includes(this.panel)) return;
        if (
          path.some((n) =>
            (n as Element).classList?.contains("inklayer-note-marker"),
          )
        )
          return;
        this.close();
      },
      options,
    );
  }

  private buildPanel(signal: AbortSignal) {
    const panel = this.panel;
    panel.className = "inklayer-note-editor";
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Post-it");
    this.field.rows = 6;
    this.field.placeholder = "Escreva o post-it";
    this.field.setAttribute("aria-label", "Texto do post-it");
    // O texto é livre: nenhuma tecla deve chegar aos atalhos do leitor.
    for (const type of ["keydown", "keyup", "keypress"])
      this.field.addEventListener(
        type,
        (e) => {
          e.stopPropagation();
          if (type === "keydown" && (e as KeyboardEvent).key === "Escape")
            this.close();
        },
        { signal },
      );
    this.field.addEventListener("input", () => this.schedule(), { signal });
    const actions = document.createElement("div");
    actions.className = "inklayer-note-actions";
    const button = (label: string, action: () => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.onclick = action;
      actions.appendChild(b);
      return b;
    };
    button("Enviar à nota", () => this.send());
    button("Mover", () => this.startMove());
    this.remove = button("Excluir", () => this.confirmRemoval());
    button("Recolher", () => this.close()).className = "mod-cta";
    panel.append(this.heading, this.field, actions);
  }

  get placing() {
    return this.placement !== undefined;
  }
  get count() {
    return this.board.active.length;
  }

  /** Alterna o modo "Adicionar post-it". O próximo toque na página cria a nota. */
  toggleCreate() {
    if (this.placement) return this.cancelPlacement();
    this.close();
    this.placement = { kind: "create" };
    this.root.classList.add("inklayer-placing");
    new Notice("Toque na página ou sobre um grifo para adicionar o post-it.");
    this.onChange?.();
  }
  /**
   * Abre um post-it novo já posicionado, sem esperar um toque. Usado pelo
   * painel do grifo para criar a nota vinculada a ele.
   */
  createAt(spot: Spot) {
    this.cancelPlacement();
    this.close();
    this.editing = { draft: spot, saved: "" };
    this.show("", spot.page, !!spot.highlightId);
  }
  cancelPlacement() {
    if (!this.placement) return;
    this.placement = undefined;
    this.root.classList.remove("inklayer-placing");
    this.onChange?.();
  }

  private place = (e: PointerEvent) => {
    if (!this.placement || e.button !== 0) return;
    const spot = this.locate(e);
    if (!spot) return;
    e.preventDefault();
    e.stopPropagation();
    this.swallowClick = true;
    const placement = this.placement;
    if (placement.kind === "move") {
      const note = this.board.get(placement.id);
      if (note && note.page !== spot.page) {
        new Notice("Toque em um ponto da página " + note.page + ".");
        return;
      }
      this.cancelPlacement();
      if (note)
        this.save(this.board.update(note.noteId, { anchor: spot.anchor }));
      return;
    }
    this.cancelPlacement();
    this.editing = { draft: spot, saved: "" };
    this.show("", spot.page, !!spot.highlightId);
  };

  /** Recebe as páginas visíveis do leitor e atualiza os marcadores. */
  sync(pages: Map<number, HTMLElement>) {
    this.pages = pages;
    this.render();
  }

  render() {
    for (const [page, host] of this.hosts)
      if (!this.pages.has(page)) {
        host.remove();
        this.hosts.delete(page);
      }
    const byPage = new Map<number, typeof this.board.active>();
    for (const note of this.board.active) {
      if (!byPage.has(note.page)) byPage.set(note.page, []);
      byPage.get(note.page)!.push(note);
    }
    for (const [number, page] of this.pages) {
      const notes = byPage.get(number) ?? [];
      let host = this.hosts.get(number);
      const signature = JSON.stringify(
        notes.map((n) => [n.noteId, n.anchor, n.text, n.highlightId]),
      );
      if (host && page.contains(host) && host.dataset.signature === signature)
        continue;
      if (!host) {
        host = document.createElement("div");
        host.className = "inklayer-notes";
        this.hosts.set(number, host);
      }
      if (!page.contains(host)) page.appendChild(host);
      host.dataset.signature = signature;
      host.replaceChildren(
        ...notes.map((note) => {
          const marker = document.createElement("button");
          marker.type = "button";
          marker.className = "inklayer-note-marker";
          marker.classList.toggle("inklayer-note-linked", !!note.highlightId);
          marker.classList.toggle(
            "inklayer-note-conflict",
            note.text.includes(conflictMark),
          );
          marker.style.left = note.anchor[0] * 100 + "%";
          marker.style.top = note.anchor[1] * 100 + "%";
          const label = note.text.split("\n")[0].slice(0, 80) || "Post-it";
          marker.title = label;
          marker.setAttribute("aria-label", "Post-it: " + label);
          setIcon(marker, "sticky-note");
          marker.onclick = (e) => {
            e.stopPropagation();
            if (this.placement) return;
            this.open(note.noteId);
          };
          return marker;
        }),
      );
    }
    // A rolagem chama `render` a cada quadro. Só avisar se a contagem mudar.
    if (this.shown !== this.count) {
      this.shown = this.count;
      this.onChange?.();
    }
  }

  open(id: string) {
    const note = this.board.get(id);
    if (!note) return;
    this.close();
    this.editing = { id, saved: note.text };
    this.show(note.text, note.page, !!note.highlightId);
  }

  private show(text: string, page: number, linked: boolean) {
    this.heading.textContent =
      "Página " + page + (linked ? " · vinculado a um grifo" : "");
    this.field.value = text;
    this.remove.textContent = "Excluir";
    this.panel.hidden = false;
    this.field.focus({ preventScroll: true });
  }

  private schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.commitText(), typingDelay);
  }

  /** Grava o texto do painel. Uma nota nova só é criada com texto. */
  private commitText() {
    clearTimeout(this.timer);
    const editing = this.editing;
    if (!editing) return;
    const text = this.field.value;
    if (text === editing.saved) return;
    if (editing.draft) {
      if (!text.trim()) return;
      const { page, anchor, highlightId } = editing.draft;
      editing.draft = undefined;
      editing.saved = text;
      this.save(
        this.board.create(page, anchor, text, highlightId).then((note) => {
          editing.id = note.noteId;
        }),
      );
      return;
    }
    if (!editing.id) return;
    editing.saved = text;
    this.save(this.board.update(editing.id, { text }));
  }

  private save(work: Promise<unknown>) {
    this.track(work);
    // A nota já entra no quadro antes da gravação terminar.
    this.render();
  }

  /** Recolhe o painel. Texto vazio descarta a nota em vez de guardar um marcador vazio. */
  close() {
    if (this.panel.hidden) return;
    const editing = this.editing;
    if (editing?.id && !this.field.value.trim()) {
      clearTimeout(this.timer);
      this.save(this.board.remove(editing.id));
      new Notice("Post-it vazio excluído.");
    } else this.commitText();
    this.editing = undefined;
    this.panel.hidden = true;
    this.field.blur();
  }

  // Grava antes de enviar, para a nota no cofre e o texto enviado coincidirem.
  private send() {
    const editing = this.editing;
    if (!editing || !this.onSend) return;
    const text = this.field.value;
    if (!text.trim())
      return void new Notice("Escreva o post-it antes de enviar.");
    if (text.includes(conflictMark))
      return void new Notice(
        "Revise a versão concorrente antes de enviar o post-it.",
      );
    const spot = editing.draft ?? this.board.get(editing.id ?? "");
    if (!spot) return;
    this.commitText();
    const sent = this.onSend({
      page: spot.page,
      anchor: spot.anchor,
      highlightId: spot.highlightId,
      text,
    });
    if (sent) this.close();
  }

  private startMove() {
    const id = this.editing?.id;
    if (!id)
      return void new Notice("Escreva o texto antes de mover o post-it.");
    this.close();
    this.placement = { kind: "move", id };
    this.root.classList.add("inklayer-placing");
    new Notice("Toque no novo local do post-it na mesma página.");
    this.onChange?.();
  }

  // Excluir exige um segundo toque. Não há desfazer para notas.
  private confirmRemoval() {
    const editing = this.editing;
    if (!editing?.id) {
      this.editing = undefined;
      this.panel.hidden = true;
      return;
    }
    if (this.remove.textContent === "Excluir") {
      this.remove.textContent = "Confirmar exclusão";
      return;
    }
    clearTimeout(this.timer);
    this.save(this.board.remove(editing.id));
    this.editing = undefined;
    this.panel.hidden = true;
  }

  /**
   * Chamado quando o quadro incorporou versões do cofre. Se a nota aberta
   * mudou por mesclagem, o painel passa a mostrar o texto mesclado sem perder
   * o que foi digitado depois da última gravação.
   */
  refresh() {
    const editing = this.editing;
    const note = editing?.id ? this.board.get(editing.id) : undefined;
    if (editing?.id && !note) {
      this.editing = undefined;
      this.panel.hidden = true;
    } else if (editing && note && note.text !== editing.saved) {
      const draft = this.field.value;
      const merged =
        draft === editing.saved
          ? note.text
          : note.text.includes(editing.saved)
            ? note.text.replace(editing.saved, draft)
            : note.text + conflictMark + draft;
      editing.saved = note.text;
      this.field.value = merged;
      if (merged !== note.text) this.schedule();
    }
    this.render();
  }

  destroy() {
    this.close();
    this.cancelPlacement();
    this.panel.remove();
    for (const host of this.hosts.values()) host.remove();
    this.hosts.clear();
  }
}
