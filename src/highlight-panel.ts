/**
 * Painel de edição de um grifo existente.
 *
 * Abre ao tocar em um grifo em Ler. Fica no topo do leitor, como o painel do
 * post-it, para não cobrir o trecho tocado e não disputar a coluna do menu.
 *
 * Responsabilidade: só a interface. O painel mostra o trecho, as cores da
 * paleta e os botões, e avisa a sessão pelas ações em `HighlightActions`.
 * Gravar, desfazer e redesenhar ficam com a sessão e o `Editor`.
 *
 * Premissas:
 * - Grifos livres (marca-texto à mão, `text === null`) não têm trecho do
 *   PDF: não podem ser enviados, copiados nem ajustados pelas palavras.
 * - Excluir pede um segundo toque, porque em Ler os botões ↶ e ↷ ficam
 *   escondidos no menu.
 * - Abrir e fechar não grava nada.
 */
import { palette } from "./palette";

/** O mínimo do grifo que o painel precisa mostrar. */
export interface PanelHighlight {
  strokeId: string;
  page: number;
  color?: string;
  text?: string | null;
}

export interface HighlightActions {
  color(id: string, color: string): void;
  send(id: string): void;
  copy(id: string): void;
  adjust(id: string): void;
  note(id: string): void;
  remove(id: string): void;
  /** Avisado ao fechar, por qualquer caminho. */
  closed?(): void;
}

/** Caracteres do trecho mostrados no cabeçalho. */
const snippetLimit = 120;

export class HighlightPanel {
  readonly panel = document.createElement("div");
  private heading = document.createElement("span");
  private snippet = document.createElement("q");
  private colors = document.createElement("div");
  private textual: HTMLButtonElement[] = [];
  private removeButton!: HTMLButtonElement;
  private adjustButton!: HTMLButtonElement;
  private confirming = false;
  private current?: PanelHighlight;

  constructor(
    private actions: HighlightActions,
    signal: AbortSignal,
  ) {
    const panel = this.panel;
    panel.className = "inklayer-note-editor inklayer-highlight-editor";
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Grifo");
    this.colors.className = "inklayer-highlight-colors";
    this.colors.setAttribute("role", "group");
    this.colors.setAttribute("aria-label", "Cor do grifo");
    const actionsRow = document.createElement("div");
    actionsRow.className = "inklayer-note-actions";
    const button = (label: string, action: (id: string) => void) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.onclick = () => {
        if (this.current) action(this.current.strokeId);
      };
      actionsRow.appendChild(b);
      return b;
    };
    this.textual.push(
      button("Enviar à nota", (id) => this.actions.send(id)),
      button("Copiar citação", (id) => this.actions.copy(id)),
    );
    this.adjustButton = button("Ajustar trecho", (id) =>
      this.actions.adjust(id),
    );
    this.textual.push(this.adjustButton);
    button("Post-it", (id) => this.actions.note(id));
    this.removeButton = button("Excluir", (id) => this.confirmRemoval(id));
    const close = button("Fechar", () => this.close());
    close.className = "mod-cta";
    panel.append(this.heading, this.snippet, this.colors, actionsRow);
    panel.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape") {
          e.stopPropagation();
          this.close();
        }
      },
      { signal },
    );
  }

  /** Grifo em edição, se o painel estiver aberto. */
  get openId() {
    return this.panel.hidden ? undefined : this.current?.strokeId;
  }

  /** Abre o painel para o grifo, ou o atualiza se já estiver aberto. */
  open(highlight: PanelHighlight) {
    this.current = highlight;
    this.confirming = false;
    this.removeButton.textContent = "Excluir";
    const guided = typeof highlight.text === "string";
    this.heading.textContent =
      "Página " + highlight.page + (guided ? " · grifo" : " · grifo livre");
    const text = highlight.text?.trim() ?? "";
    this.snippet.textContent =
      text.length > snippetLimit ? text.slice(0, snippetLimit) + "…" : text;
    this.snippet.hidden = !text;
    for (const b of this.textual) b.hidden = !guided;
    this.renderColors(highlight.color);
    this.panel.hidden = false;
  }

  /** O ajuste do trecho começou ou terminou. */
  adjusting(active: boolean) {
    this.adjustButton.textContent = active
      ? "Cancelar ajuste"
      : "Ajustar trecho";
    this.adjustButton.setAttribute("aria-pressed", String(active));
  }

  close() {
    if (this.panel.hidden) return;
    this.panel.hidden = true;
    this.current = undefined;
    this.actions.closed?.();
  }

  /** As cores vêm da paleta ativa, que pode mudar nas configurações. */
  private renderColors(selected?: string) {
    this.colors.replaceChildren();
    for (const { name, color } of palette()) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "inklayer-color";
      b.title = name;
      b.setAttribute("aria-label", name);
      b.style.setProperty("--ink", color);
      b.setAttribute("aria-pressed", String(color === selected?.toLowerCase()));
      b.onclick = () => {
        const current = this.current;
        if (!current || color === current.color) return;
        this.actions.color(current.strokeId, color);
        this.open({ ...current, color });
      };
      this.colors.appendChild(b);
    }
  }

  private confirmRemoval(id: string) {
    if (!this.confirming) {
      this.confirming = true;
      this.removeButton.textContent = "Confirmar exclusão";
      return;
    }
    this.actions.remove(id);
    this.close();
  }
}
