/**
 * Janela de filtros da exportação para Markdown.
 *
 * Mostra as cores de grifo presentes no PDF, o intervalo de páginas e a
 * opção de incluir post-its. Cada mudança recalcula a prévia com
 * `exportAnnotations`. Os botões entregam o Markdown pronto a quem usa a
 * janela, que decide entre criar uma nota, enviar à nota de destino ou
 * copiar.
 *
 * Premissa: a janela só lê as anotações. Ela nunca grava no `.ink.json`.
 */
import { colorName } from "./palette";
import {
  exportAnnotations,
  type ExportOptions,
  type ExportResult,
  type ExportTemplates,
} from "./export";
import type { Entry } from "./document";
import type { Note } from "./notes";

/** Caracteres da prévia. O Markdown completo vai para o destino. */
const previewLimit = 4000;

export type ExportTarget = "create" | "send" | "copy";

export class ExportView {
  private colors = new Map<string, HTMLInputElement>();
  private from = document.createElement("input");
  private to = document.createElement("input");
  private withNotes = document.createElement("input");
  private summary = document.createElement("p");
  private preview = document.createElement("pre");
  private buttons: HTMLButtonElement[] = [];
  private result!: ExportResult;
  /** Pedido de entrega do Markdown gerado. */
  onExport?: (target: ExportTarget, markdown: string) => void;
  onClose?: () => void;

  constructor(
    root: HTMLElement,
    private path: string,
    private strokes: Entry[],
    private notes: Note[],
    private date = new Date(),
    /** Modelos das configurações. Sem eles, os padrões. */
    private templates?: ExportTemplates,
  ) {
    root.classList.add("inklayer-export");
    const title = document.createElement("h2");
    title.textContent = "Exportar anotações para Markdown";

    // Cores na ordem do primeiro uso, como no painel de anotações.
    const filters = document.createElement("fieldset");
    const legend = document.createElement("legend");
    legend.textContent = "Incluir";
    filters.append(legend);
    const seen: string[] = [];
    for (const s of strokes)
      if (!s.deletedAt && s.tool === "highlighter") {
        const color = s.color.toLowerCase();
        if (!seen.includes(color)) seen.push(color);
      }
    for (const color of seen) {
      const box = this.checkbox(colorName(color), filters);
      box.dataset.color = color;
      this.colors.set(color, box);
    }
    if (!seen.length) {
      const none = document.createElement("span");
      none.textContent = "Nenhum grifo neste PDF.";
      filters.append(none);
    }
    this.withNotes = this.checkbox("Post-its", filters);

    const pages = document.createElement("div");
    pages.className = "inklayer-export-pages";
    const pageList = [...strokes, ...notes]
      .filter((item) => !item.deletedAt)
      .map((item) => item.page);
    const last = pageList.length ? Math.max(...pageList) : 1;
    for (const [field, label, value] of [
      [this.from, "Da página", 1],
      [this.to, "até a página", last],
    ] as const) {
      const wrap = document.createElement("label");
      wrap.append(label + " ");
      field.type = "number";
      field.min = "1";
      field.value = String(value);
      field.oninput = () => this.refresh();
      // Os campos são texto livre: nenhuma tecla deve acionar o leitor.
      field.addEventListener("keydown", (e) => e.stopPropagation());
      wrap.append(field);
      pages.append(wrap);
    }

    this.summary.className = "inklayer-export-summary";
    this.preview.className = "inklayer-export-preview";
    const actions = document.createElement("div");
    actions.className = "inklayer-export-actions";
    const button = (text: string, target?: ExportTarget) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.onclick = () =>
        target
          ? this.onExport?.(target, this.result.markdown)
          : this.onClose?.();
      if (target) this.buttons.push(b);
      actions.append(b);
      return b;
    };
    button("Criar nota", "create").classList.add("mod-cta");
    button("Enviar à nota de destino", "send");
    button("Copiar", "copy");
    button("Fechar");
    root.append(title, filters, pages, this.summary, this.preview, actions);
    this.refresh();
  }

  private checkbox(label: string, parent: HTMLElement) {
    const wrap = document.createElement("label");
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = true;
    box.onchange = () => this.refresh();
    wrap.append(box, " " + label);
    parent.append(wrap);
    return box;
  }

  /** Opções escolhidas na janela. */
  options(): ExportOptions {
    const page = (field: HTMLInputElement) => {
      const n = Number(field.value);
      return Number.isInteger(n) && n >= 1 ? n : undefined;
    };
    return {
      colors: [...this.colors]
        .filter(([, box]) => box.checked)
        .map(([color]) => color),
      from: page(this.from),
      to: page(this.to),
      notes: this.withNotes.checked,
      date: this.date,
      templates: this.templates,
    };
  }

  /** Recalcula a prévia e habilita os botões só se houver o que exportar. */
  refresh() {
    this.result = exportAnnotations(
      this.path,
      this.strokes,
      this.notes,
      this.options(),
    );
    const { highlights, notes, markdown } = this.result;
    const empty = highlights + notes === 0;
    this.summary.textContent = empty
      ? "Nada a exportar com esses filtros."
      : highlights + " grifo(s) e " + notes + " post-it(s).";
    this.preview.textContent =
      markdown.length > previewLimit
        ? markdown.slice(0, previewLimit) + "\n…"
        : markdown;
    for (const b of this.buttons) b.disabled = empty;
  }
}
