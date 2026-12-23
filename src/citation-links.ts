import { PdfViewerAdapter } from "./viewer";
import { matchPdf } from "./references";
import { FileView, Notice, type App, type Workspace } from "obsidian";

// Um link de citação nunca autoriza criar um arquivo. Consultar o cofre
// diretamente, inclusive quando o índice ainda não terminou de carregar.
function resolvePdf(app: App, path: string) {
  const exact = app.vault.getFileByPath(path);
  if (exact?.extension.toLowerCase() === "pdf") return exact;
  // A mesma regra da auditoria: nome abreviado só sem ambiguidade.
  const pdfs = app.vault
    .getFiles()
    .filter((file) => file.extension.toLowerCase() === "pdf");
  const names = new Set(
    matchPdf(
      path,
      pdfs.map((file) => file.path),
    ),
  );
  const matches = pdfs.filter((file) => names.has(file.path));
  if (matches.length === 1) return matches[0];
  new Notice(
    matches.length
      ? "Há mais de um PDF com esse nome. Use o caminho completo na citação."
      : "PDF não encontrado no cofre. Confira a sincronização de " + path,
  );
}

// O fluxo padrão de openLinkText pode criar uma nota se não resolver o
// destino. Para citações, entregar o arquivo já verificado a openFile e
// passar a página e a seleção como estado temporário do leitor.
export function installCitationLinks(
  app: App,
  /**
   * Avisado quando uma nota abre um PDF por um link de citação. O plugin
   * usa a nota como destino dos envios desse PDF.
   */
  onOpenFrom?: (pdf: string, note: string) => void,
) {
  const workspace = app.workspace;
  // `Reflect.get` deixa claro que a função é guardada solta de propósito: ela
  // é sempre chamada com `call` e devolvida ao desligar o plugin.
  const original: Workspace["openLinkText"] = Reflect.get(
    workspace,
    "openLinkText",
  );
  let active = true;
  const open: Workspace["openLinkText"] = async function (
    link,
    source,
    destination,
    state,
  ) {
    // Qualquer link para PDF: só o arquivo, página, seleção ou parâmetros de
    // outros plugins (como `&color=` do PDF++). Sem isso, um link sem página
    // abriria o PDF no lugar da nota.
    const match = /^([^#]+\.pdf)(#.*)?$/i.exec(link);
    if (!active || !match)
      return original.call(workspace, link, source, destination, state);

    const subpath = match[2] ?? "";
    const file = resolvePdf(app, match[1]);
    if (!file) return;
    // Antes de abrir: a sessão do PDF consulta o destino ao começar.
    if (/\.md$/i.test(source)) onOpenFrom?.(file.path, source);
    const options = {
      ...state,
      eState: { ...state?.eState, ...(subpath ? { subpath } : {}) },
    };
    const note = workspace.getActiveViewOfType(FileView);
    try {
      if (
        destination ||
        state?.active === false ||
        note?.getViewType() !== "markdown" ||
        note.file?.path !== source
      )
        return await workspace.getLeaf(destination).openFile(file, options);

      // Uma aba no mesmo grupo esconderia a nota. Reutilizar apenas o PDF
      // exato em outro grupo da mesma janela, sem substituir outros arquivos.
      const existing = workspace
        .getLeavesOfType("pdf")
        .find(
          (leaf) =>
            leaf.parent !== note.leaf.parent &&
            leaf.getRoot() === note.leaf.getRoot() &&
            leaf.getViewState().state?.file === file.path,
        );
      const target =
        existing ?? workspace.createLeafBySplit(note.leaf, "vertical", false);
      await target.openFile(file, options);
      await workspace.revealLeaf(target);
      if (existing) {
        await PdfViewerAdapter.refreshCitation(target.view, subpath).catch(
          () => {
            new Notice(
              "PDF aberto. Não foi possível atualizar o destaque do trecho.",
            );
          },
        );
      }
    } catch (error) {
      new Notice("Não foi possível abrir o PDF. " + String(error));
    }
  };
  workspace.openLinkText = open;
  return () => {
    // Não desmontar uma integração instalada por outro plugin depois desta.
    active = false;
    if (workspace.openLinkText === open) workspace.openLinkText = original;
  };
}
