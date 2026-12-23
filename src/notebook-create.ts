import {
  Modal,
  Notice,
  TFolder,
  normalizePath,
  type App,
  type Plugin,
  type Vault,
} from "obsidian";
import { newNotebook } from "./notebook";
import { beside } from "./notebook-links";
import { notebookName } from "./notebook-organize";
import type { PdfFile } from "./notebook-properties";

function defaultFolder(app: App) {
  return app.fileManager.getNewFileParent(
    app.workspace.getActiveFile()?.path ?? "",
  );
}

/** A numeração é local à pasta e reaproveita números livres. */
export function suggestedName(vault: Vault, folder: TFolder) {
  let number = 1;
  while (
    vault.getAbstractFileByPath(
      normalizePath(folder.path + "/Novo Caderno " + number + ".ink"),
    )
  )
    number++;
  return "Novo Caderno " + number;
}

async function createAndOpen(
  app: App,
  viewType: string,
  folder: TFolder,
  name: string,
  pdf?: PdfFile,
  onCreated?: () => void,
) {
  const { vault, workspace } = app;
  const path = normalizePath(folder.path + "/" + notebookName(name));
  if (vault.getAbstractFileByPath(path))
    throw Error("Já existe um caderno com esse nome.");
  const file = await vault.create(path, JSON.stringify(newNotebook(pdf)));
  onCreated?.();
  const leaf = pdf ? beside(app, viewType, file) : workspace.getLeaf("tab");
  await leaf.openFile(file);
  await workspace.revealLeaf(leaf);
  workspace.setActiveLeaf(leaf, { focus: true });
}

/** Cria o caderno na pasta de novas notas configurada no Obsidian. */
class CreateNotebook extends Modal {
  constructor(
    app: App,
    private viewType: string,
    private pdf?: PdfFile,
  ) {
    super(app);
  }
  onOpen() {
    this.titleEl.textContent = "Novo caderno de escrita";
    const form = this.contentEl.createEl("form", { cls: "ink-book-form" });
    const input = form.createEl("input", {
      attr: {
        placeholder: "Nome do caderno",
        "aria-label": "Nome do caderno",
        required: "",
      },
    });
    const submit = form.createEl("button", {
      text: "Criar caderno",
      cls: "mod-cta",
      attr: { type: "submit" },
    });
    const folder = defaultFolder(this.app);
    input.value = suggestedName(this.app.vault, folder);
    input.focus();
    input.select();
    form.onsubmit = async (event) => {
      event.preventDefault();
      submit.disabled = true;
      try {
        await createAndOpen(
          this.app,
          this.viewType,
          folder,
          input.value,
          this.pdf,
          () => this.close(),
        );
      } catch (error) {
        new Notice(String(error));
        submit.disabled = false;
      }
    };
  }
}

/** Os atalhos criam diretamente. A paleta e o PDF permitem editar o nome. */
export function registerCreation(plugin: Plugin, app: App, viewType: string) {
  const title = "Novo caderno de escrita";
  const icon = "notebook-pen";
  // Dois cliques rápidos devem consultar a pasta após a gravação anterior.
  let pending = Promise.resolve();
  function quickCreate(folder: TFolder) {
    pending = pending
      .then(() =>
        createAndOpen(app, viewType, folder, suggestedName(app.vault, folder)),
      )
      .catch((error) => {
        new Notice(String(error));
      });
    return pending;
  }
  plugin.addRibbonIcon(icon, title, () => quickCreate(defaultFolder(app)));
  plugin.registerEvent(
    app.workspace.on("file-menu", (menu, file) => {
      const folder = file instanceof TFolder ? file : file.parent;
      if (!folder) return;
      menu.addItem((item) =>
        item
          .setTitle(title)
          .setIcon(icon)
          .onClick(() => quickCreate(folder)),
      );
    }),
  );
  plugin.addCommand({
    id: "new-notebook",
    name: title,
    callback: () => new CreateNotebook(app, viewType).open(),
  });
  return (pdf: PdfFile) => new CreateNotebook(app, viewType, pdf).open();
}
