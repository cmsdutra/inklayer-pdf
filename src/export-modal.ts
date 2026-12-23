/**
 * Integra a exportação ao `Modal` do Obsidian e entrega o
 * Markdown a um dos três destinos:
 * - **Criar nota**: grava `<nome do PDF> - anotações.md` na pasta do PDF,
 *   com sufixo numérico se o nome já existir, e abre a nota ao lado.
 *   Nunca sobrescreve uma nota existente.
 * - **Enviar à nota de destino**: insere no cursor da nota escolhida no menu,
 *   com as mesmas restrições das citações.
 * - **Copiar**: área de transferência.
 */
import { Modal, Notice, normalizePath, type App } from "obsidian";
import { ExportView, type ExportTarget } from "./export-view";
import type { ExportTemplates } from "./export";
import type { Entry } from "./document";
import type { Note } from "./notes";

/** Caminho livre para a nota exportada, ao lado do PDF. */
export function exportNotePath(
  pdfPath: string,
  exists: (p: string) => boolean,
) {
  const base = pdfPath.replace(/\.pdf$/i, "") + " - anotações";
  let candidate = base + ".md";
  for (let i = 2; exists(candidate); i++) candidate = base + " " + i + ".md";
  return candidate;
}

export class ExportModal extends Modal {
  constructor(
    app: App,
    private path: string,
    private strokes: Entry[],
    private notes: Note[],
    private send: (markdown: string) => boolean,
    /** Modelos escolhidos nas configurações. */
    private templates?: ExportTemplates,
  ) {
    super(app);
  }

  onOpen() {
    const view = new ExportView(
      this.contentEl,
      this.path,
      this.strokes,
      this.notes,
      new Date(),
      this.templates,
    );
    view.onClose = () => this.close();
    view.onExport = (target, markdown) => void this.deliver(target, markdown);
  }

  onClose() {
    this.contentEl.replaceChildren();
  }

  private async deliver(target: ExportTarget, markdown: string) {
    if (target === "send") {
      if (this.send(markdown)) this.close();
      return;
    }
    if (target === "copy") {
      try {
        await navigator.clipboard.writeText(markdown);
        new Notice("Anotações copiadas em Markdown.");
        this.close();
      } catch {
        new Notice(
          "Cópia bloqueada. Verifique a permissão da área de transferência.",
        );
      }
      return;
    }
    const { vault, workspace } = this.app;
    const path = exportNotePath(
      normalizePath(this.path),
      (p) => !!vault.getAbstractFileByPath(p),
    );
    try {
      const file = await vault.create(path, markdown);
      this.close();
      // Abrir ao lado sem tirar o foco do PDF.
      await workspace
        .getLeaf("split", "vertical")
        .openFile(file, { active: false });
      new Notice("Anotações exportadas para " + path);
    } catch (error) {
      new Notice("Falha ao criar a nota. " + String(error));
    }
  }
}
