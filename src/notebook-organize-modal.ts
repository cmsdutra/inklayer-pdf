import { Modal, type App } from "obsidian";
import { pageNumbers, type Organization } from "./notebook-organize";

/** Um único painel no rodapé reúne as ações sobre a folha ativa e os
 * intervalos. Abrir o painel nunca altera o caderno. */
export class OrganizeModal extends Modal {
  constructor(
    app: App,
    private current: number,
    private total: number,
    private removed: number,
    private suggestedName: string,
    private execute: (action: Organization) => Promise<void>,
  ) {
    super(app);
  }
  onOpen() {
    const root = this.contentEl;
    root.addClass("ink-book-organize");
    this.titleEl.textContent = "Organizar folhas";
    const n = this.current;
    root.createEl("strong", { text: "Folha " + n + " de " + this.total });
    const buttons = root.createDiv();
    const remove = buttons.createEl("button", { text: "Excluir folha " + n });
    remove.disabled = this.total === 1;
    if (this.removed) {
      const restore = buttons.createEl("button", {
        text: "Restaurar última exclusão (" + this.removed + ")",
      });
      restore.onclick = () => void submit({ kind: "restore" });
    }
    const confirmation = root.createDiv();
    confirmation.hidden = true;
    confirmation.createEl("p", {
      text: "Excluir a folha " + n + "? Você poderá restaurá-la neste menu.",
    });
    const cancel = confirmation.createEl("button", { text: "Cancelar" });
    const confirm = confirmation.createEl("button", {
      text: "Confirmar exclusão",
      cls: "mod-warning",
    });
    remove.onclick = () => {
      confirmation.hidden = false;
      remove.disabled = true;
    };
    cancel.onclick = () => {
      confirmation.hidden = true;
      remove.disabled = false;
    };
    confirm.onclick = () => void submit({ kind: "delete", number: n });
    root.createEl("hr");
    root.createEl("strong", { text: "Dividir em outro caderno" });
    const label = root.createEl("label", { text: "Folhas (exemplo: 2, 4-6)" });
    const range = label.createEl("input", { attr: { type: "text" } });
    const start = n === 1 && this.total > 1 ? 2 : n;
    range.value =
      start === this.total ? String(start) : start + "-" + this.total;
    const name = root
      .createEl("label", { text: "Nome do novo caderno" })
      .createEl("input", {
        attr: { placeholder: "Na mesma pasta do original" },
      });
    name.value = this.suggestedName;
    const preview = root.createEl("small");
    const actions = root.createDiv();
    const copy = actions.createEl("button", { text: "Copiar folhas" });
    const move = actions.createEl("button", {
      text: "Mover folhas",
      cls: "mod-cta",
    });
    const error = root.createEl("div", {
      cls: "ink-book-error",
      attr: { role: "alert" },
    });
    const submit = async (action: Organization) => {
      root.inert = true;
      try {
        await this.execute(action);
        this.close();
      } catch (e) {
        error.textContent = e instanceof Error ? e.message : String(e);
        root.inert = false;
      }
    };
    const split = (kind: "move" | "copy") =>
      void submit({ kind, name: name.value, range: range.value });
    copy.onclick = () => split("copy");
    move.onclick = () => split("move");
    const update = () => {
      error.textContent = "";
      try {
        const count = pageNumbers(range.value, this.total).size;
        copy.disabled = false;
        move.disabled = count === this.total;
        preview.textContent = move.disabled
          ? "Para levar todas as folhas, use Copiar folhas."
          : `Ao mover, o novo caderno terá ${count} e o original ficará com ${this.total - count}. Ao copiar, o original permanece intacto.`;
      } catch (e) {
        copy.disabled = move.disabled = true;
        preview.textContent = e instanceof Error ? e.message : String(e);
      }
    };
    range.oninput = update;
    update();
  }
}
