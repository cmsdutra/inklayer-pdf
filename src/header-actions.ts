import type { ItemView } from "obsidian";

/**
 * Botões do InkLayer no cabeçalho da aba do PDF: desfazer, refazer e cadernos.
 *
 * O cabeçalho fica fora da barra do leitor, que rola na horizontal em telas
 * estreitas e pode esconder os últimos controles. Ele também não é coberto
 * pela superfície de escrita, então serve a Ler e a Escrever.
 *
 * Quem oculta o cabeçalho nas preferências do Obsidian continua com ↶ e ↷ na
 * barra do leitor (ver `styles.css`) e com os cadernos no menu ⋯.
 */
export class HeaderActions {
  private buttons: HTMLElement[];
  private undo: HTMLElement;
  private redo: HTMLElement;

  constructor(
    view: Pick<ItemView, "addAction">,
    private actions: {
      step: (direction: "undo" | "redo") => void;
      available: (direction: "undo" | "redo") => boolean;
      notebooks: () => void;
    },
  ) {
    // O Obsidian insere cada ação antes das anteriores: criar da direita
    // para a esquerda.
    const books = view.addAction("notebook-pen", "Caderno deste PDF", () =>
      actions.notebooks(),
    );
    this.redo = view.addAction("redo-2", "Refazer", () => actions.step("redo"));
    this.undo = view.addAction("undo-2", "Desfazer", () =>
      actions.step("undo"),
    );
    this.buttons = [books, this.redo, this.undo];
    for (const b of this.buttons) b.classList.add("inklayer-action");
    this.update();
  }
  /** Esmaece as setas quando não há o que desfazer ou refazer. */
  update() {
    for (const [button, direction] of [
      [this.undo, "undo"],
      [this.redo, "redo"],
    ] as const)
      button.setAttribute(
        "aria-disabled",
        String(!this.actions.available(direction)),
      );
  }
  destroy() {
    for (const b of this.buttons) b.remove();
  }
}
