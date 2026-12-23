/**
 * Painel de navegação das anotações do PDF.
 *
 * Mostra as páginas anotadas, os grifos por cor e página, os post-its e a
 * quantidade de rabiscos de cada página. Uma busca sem acentos e filtros por
 * cor ou por post-it reduzem a lista. Tocar em um item pede ao `Session` o
 * salto até a página.
 *
 * Responsabilidades:
 * - Montar e atualizar a lista a partir do índice de `outline.ts`.
 * - Guardar a busca e o filtro enquanto o PDF estiver aberto, para que
 *   reabrir o painel depois de um salto mostre os mesmos resultados.
 *
 * Premissas:
 * - O painel só lê as anotações. Ele nunca grava no `.ink.json`.
 * - A lista é recriada só quando a busca, o filtro ou os dados mudam. O
 *   leitor observa mutações no DOM, e recriá-la a cada quadro provocaria
 *   novas atualizações das superfícies de tinta.
 * - Mostrar milhares de linhas deixaria o toque lento no tablet. Acima de
 *   `visibleLimit` linhas, o painel pede uma busca mais específica. Uma página
 *   só com rabiscos conta como um resultado oculto.
 */
import { colorName } from "./palette";
import {
  buildOutline,
  searchOutline,
  type Outline,
  type OutlineItem,
} from "./outline";
import type { Entry } from "./document";
import type { Note } from "./notes";

/** Quantidade máxima de linhas (páginas e itens) exibidas de uma vez. */
export const visibleLimit = 300;

export interface OutlineSource {
  strokes: Entry[];
  notes: Note[];
}

export class OutlinePanel {
  readonly panel = document.createElement("div");
  private field = document.createElement("input");
  private filters = document.createElement("div");
  private summary = document.createElement("p");
  private list = document.createElement("div");
  private outline: Outline = { items: [], pages: [], colors: [] };
  private only?: string;
  private signature = "";
  /** Duração da última busca com desenho da lista, em milissegundos. */
  lastSearch = 0;
  /** Avisado ao abrir ou recolher, para o menu acompanhar o estado. */
  onChange?: () => void;
  /** Pedido para exportar as anotações para Markdown. */
  onExport?: () => void;

  constructor(
    private source: () => OutlineSource,
    /** Salto pedido pelo usuário. Item ausente indica só a página. */
    private jump: (page: number, item?: OutlineItem) => void,
    signal: AbortSignal,
  ) {
    const panel = this.panel;
    panel.className = "inklayer-outline";
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Anotações do PDF");
    const header = document.createElement("div");
    header.className = "inklayer-outline-header";
    const title = document.createElement("strong");
    title.textContent = "Anotações do PDF";
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "Recolher";
    close.onclick = () => this.close();
    const share = document.createElement("button");
    share.type = "button";
    share.textContent = "Exportar";
    share.title = "Exportar anotações para Markdown";
    share.onclick = () => this.onExport?.();
    header.append(title, share, close);
    this.field.type = "search";
    this.field.placeholder = "Buscar em grifos e post-its";
    this.field.setAttribute("aria-label", "Buscar anotações");
    // A busca é texto livre: nenhuma tecla deve acionar atalhos do leitor.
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
    this.field.addEventListener("input", () => this.render(), { signal });
    this.filters.className = "inklayer-outline-filters";
    this.filters.setAttribute("role", "group");
    this.filters.setAttribute("aria-label", "Filtrar anotações");
    this.summary.className = "inklayer-outline-summary";
    this.summary.setAttribute("aria-live", "polite");
    this.list.className = "inklayer-outline-list";
    panel.append(header, this.field, this.filters, this.summary, this.list);
    // O foco vai para o painel, não para a busca: no tablet, focar o campo
    // abriria o teclado e encobriria a lista. Esc ainda recolhe o painel.
    panel.tabIndex = -1;
    panel.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "Escape") return;
        e.stopPropagation();
        this.close();
      },
      { signal },
    );
  }

  get open() {
    return !this.panel.hidden;
  }

  toggle() {
    if (this.open) this.close();
    else this.show();
  }

  show() {
    this.panel.hidden = false;
    this.refresh();
    this.panel.focus({ preventScroll: true });
    this.onChange?.();
  }

  close() {
    if (!this.open) return;
    this.panel.hidden = true;
    if (this.panel.contains(document.activeElement))
      (document.activeElement as HTMLElement).blur();
    this.onChange?.();
  }

  /**
   * Relê as anotações. Chamado ao abrir e após cada gravação ou mesclagem.
   * Com o painel recolhido, nada é feito: a próxima abertura relê tudo.
   */
  refresh() {
    if (!this.open) return;
    const { strokes, notes } = this.source();
    this.outline = buildOutline(strokes, notes);
    if (
      this.only &&
      this.only !== "notes" &&
      !this.outline.colors.includes(this.only)
    )
      this.only = undefined;
    this.render();
  }

  private render() {
    const start = performance.now();
    const result = searchOutline(this.outline, {
      query: this.field.value,
      only: this.only,
    });
    // Não recriar nós quando nada mudou. Ver premissas no topo do arquivo.
    const signature = JSON.stringify([
      this.field.value,
      this.only,
      this.outline.colors,
      result.pages,
      result.items.map((i) => [i.id, i.text, i.top, i.left, i.color]),
    ]);
    if (signature === this.signature) return;
    this.signature = signature;
    this.renderFilters();
    this.summary.textContent = this.describe(result);
    const fragment = document.createDocumentFragment();
    const byPage = new Map<number, OutlineItem[]>();
    for (const item of result.items) {
      if (!byPage.has(item.page)) byPage.set(item.page, []);
      byPage.get(item.page)!.push(item);
    }
    // O limite conta todas as linhas, inclusive os títulos de página, para
    // que um PDF com rabiscos em todas as páginas não pese no tablet.
    let rows = 0;
    let hidden = 0;
    for (const page of result.pages) {
      const items = byPage.get(page.page) ?? [];
      if (rows >= visibleLimit) {
        hidden += Math.max(1, items.length);
        continue;
      }
      const shown = items.slice(0, visibleLimit - rows - 1);
      hidden += items.length - shown.length;
      rows += 1 + shown.length;
      fragment.append(this.pageRow(page), ...shown.map(this.itemRow));
    }
    if (hidden) {
      const more = document.createElement("p");
      more.className = "inklayer-outline-summary";
      more.textContent =
        "Mais " + hidden + " resultados. Refine a busca para vê-los.";
      fragment.append(more);
    }
    const filtered = !!this.field.value.trim() || !!this.only;
    if (!result.pages.length) {
      const empty = document.createElement("p");
      empty.className = "inklayer-outline-summary";
      empty.textContent = filtered
        ? "Nenhuma anotação encontrada."
        : "Este PDF ainda não tem anotações.";
      fragment.append(empty);
    }
    this.list.replaceChildren(fragment);
    this.lastSearch = performance.now() - start;
  }

  private describe(result: Outline) {
    const highlights = result.items.filter((i) => i.kind === "highlight");
    const notes = result.items.length - highlights.length;
    const ink = result.pages.filter((p) => p.ink).length;
    const plural = (n: number, one: string, many: string) =>
      n + " " + (n === 1 ? one : many);
    return [
      plural(result.pages.length, "página", "páginas"),
      plural(highlights.length, "grifo", "grifos"),
      plural(notes, "post-it", "post-its"),
      ...(ink
        ? [plural(ink, "página com rabiscos", "páginas com rabiscos")]
        : []),
    ].join(" · ");
  }

  private renderFilters() {
    const chip = (label: string, value: string | undefined, color?: string) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.setAttribute("aria-pressed", String(this.only === value));
      if (color) {
        b.classList.add("inklayer-outline-color");
        b.style.setProperty("--ink", color);
      }
      b.onclick = () => {
        this.only = this.only === value ? undefined : value;
        this.render();
      };
      return b;
    };
    this.filters.replaceChildren(
      chip("Tudo", undefined),
      chip("Post-its", "notes"),
      ...this.outline.colors.map((color) =>
        chip(colorName(color), color, color),
      ),
    );
  }

  private pageRow(page: Outline["pages"][number]) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "inklayer-outline-page";
    const details = [
      page.highlights ? page.highlights + " grifo(s)" : "",
      page.notes ? page.notes + " post-it(s)" : "",
      page.ink ? page.ink + " rabisco(s)" : "",
    ].filter(Boolean);
    b.textContent = "Página " + page.page + " · " + details.join(" · ");
    b.onclick = () => this.jump(page.page);
    return b;
  }

  private itemRow = (item: OutlineItem) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "inklayer-outline-item";
    b.dataset.kind = item.kind;
    if (item.color) b.style.setProperty("--ink", item.color);
    const label =
      item.kind === "note"
        ? (item.linked ? "Post-it do grifo: " : "Post-it: ") +
          firstLine(item.text)
        : item.text
          ? firstLine(item.text)
          : "Grifo livre (" + colorName(item.color ?? "") + ")";
    b.textContent = label;
    b.title = item.text || label;
    b.onclick = () => this.jump(item.page, item);
    return b;
  };
}

/** Primeira linha, limitada para não estourar a largura do painel. */
function firstLine(text: string) {
  const line = text.split("\n").find((l) => l.trim()) ?? "";
  return line.length > 140 ? line.slice(0, 139) + "…" : line;
}
