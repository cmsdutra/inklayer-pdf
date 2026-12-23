/**
 * Janela da auditoria de referências a PDFs.
 *
 * Integra `AuditView` ao `Modal` do Obsidian. Ao abrir, audita o cofre e
 * mostra a prévia. Ao aplicar, grava só as escolhas confirmadas, audita de
 * novo e mostra o que restou. Se uma nota mudou desde a prévia, ela não é
 * gravada; a nova auditoria mostra a situação atual para nova confirmação.
 */
import { Modal, Notice, type App } from "obsidian";
import { applyChoices, auditVault, type NoteSource } from "./audit";
import { AuditView } from "./audit-view";
import { auditReport, type Finding, type PdfInventory } from "./references";

export class AuditModal extends Modal {
  private view = new AuditView(this.contentEl);
  private findings: Finding[] = [];
  private busy = false;

  constructor(
    app: App,
    private source: NoteSource,
    private inventory: () => Promise<PdfInventory>,
  ) {
    super(app);
    this.view.onClose = () => this.close();
    this.view.onCopy = () => void this.copy();
    this.view.onApply = (choices) => {
      if (this.busy) return;
      if (!choices.length) {
        new Notice("Escolha ao menos um destino ou feche a auditoria.");
        return;
      }
      this.busy = true;
      void applyChoices(this.source, choices)
        .then((result) => {
          const parts = [result.applied + " link(s) reescrito(s)."];
          if (result.stale.length)
            parts.push(
              "Mudaram desde a prévia e não foram gravadas: " +
                result.stale.join(", ") +
                ". Confira de novo abaixo.",
            );
          for (const failure of result.failed)
            parts.push("Falha em " + failure.note + ": " + failure.error);
          return this.run(parts.join(" "));
        })
        .finally(() => (this.busy = false));
    };
  }

  onOpen() {
    this.contentEl.textContent = "Auditando as notas…";
    void this.run();
  }

  onClose() {
    this.contentEl.replaceChildren();
  }

  /** Audita o cofre inteiro e redesenha a prévia. */
  private async run(status?: string) {
    try {
      this.findings = await auditVault(this.source, await this.inventory());
      this.view.show(this.findings, status);
    } catch (error) {
      this.contentEl.textContent = "Falha na auditoria. " + String(error);
    }
  }

  private async copy() {
    try {
      await navigator.clipboard.writeText(auditReport(this.findings));
      new Notice("Relatório copiado.");
    } catch {
      new Notice(
        "Cópia bloqueada. Verifique a permissão da área de transferência.",
      );
    }
  }
}
