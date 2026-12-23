import { PdfViewerAdapter } from "../src/viewer";
import { expect, it, vi } from "vitest";
import type { App } from "obsidian";
import { installCitationLinks } from "../src/citation-links";

const source = "Revisão.md";
const path = "Estudo/Fluxo.pdf";
const link = path + "#page=6&selection=103,0,106,55";

function fixture() {
  const root = {};
  const note = { parent: {}, getRoot: () => root };
  const target = {
    parent: {},
    getRoot: () => root,
    getViewState: () => ({ state: { file: path } }),
    openFile: vi.fn(async () => {}),
    detach: vi.fn(),
  };
  const leaves: (typeof target)[] = [];
  const original = vi.fn(async (...args: unknown[]) => {
    void args;
  });
  const workspace = {
    openLinkText: original,
    getActiveViewOfType: () => ({
      leaf: note,
      getViewType: () => "markdown",
      file: { path: source },
    }),
    getLeaf: vi.fn(() => target),
    getLeavesOfType: () => leaves,
    createLeafBySplit: vi.fn(() => {
      leaves.push(target);
      return target;
    }),
    revealLeaf: vi.fn(),
  };
  const pdf = { path, extension: "pdf" };
  const files = [pdf];
  const resolve = vi.fn((name: string) => files.find((f) => f.path === name));
  const opened = vi.fn();
  const remove = installCitationLinks(
    {
      workspace,
      vault: { getFileByPath: resolve, getFiles: () => files },
    } as unknown as App,
    opened,
  );
  return {
    workspace,
    original,
    note,
    target,
    leaves,
    remove,
    resolve,
    files,
    pdf,
    opened,
  };
}

it("abre à direita e reutiliza a aba do PDF ao mudar o trecho", async () => {
  const { workspace, original, note, target, remove } = fixture();
  await workspace.openLinkText(link, source, false);
  expect(workspace.createLeafBySplit).toHaveBeenCalledWith(
    note,
    "vertical",
    false,
  );
  expect(target.openFile).toHaveBeenCalledWith(
    { path, extension: "pdf" },
    { eState: { subpath: "#page=6&selection=103,0,106,55" } },
  );
  const next = path + "#page=8";
  await workspace.openLinkText(next, source);
  expect(workspace.createLeafBySplit).toHaveBeenCalledTimes(1);
  expect(target.openFile).toHaveBeenLastCalledWith(
    { path, extension: "pdf" },
    { eState: { subpath: "#page=8" } },
  );
  expect(workspace.revealLeaf).toHaveBeenCalledWith(target);
  expect(original).not.toHaveBeenCalled();
  remove();
  expect(workspace.openLinkText).toBe(original);
});

it("preserva a nota, outras janelas e PDFs homônimos", async () => {
  const { workspace, note, target, leaves, resolve } = fixture();
  leaves.push(
    { ...target, parent: note.parent },
    { ...target, getRoot: () => ({}) },
    { ...target, getViewState: () => ({ state: { file: "Outro/Fluxo.pdf" } }) },
  );
  await workspace.openLinkText("Fluxo.pdf#page=6", source);
  expect(resolve).toHaveBeenCalledWith("Fluxo.pdf");
  expect(workspace.createLeafBySplit).toHaveBeenCalledOnce();
});

it("respeita destinos explícitos, outros links e a desativação do plugin", async () => {
  const { workspace, original, remove } = fixture();
  await workspace.openLinkText(link, source, "tab");
  await workspace.openLinkText("Outra.md", source);
  await workspace.openLinkText(link, "Outra.md");
  await workspace.openLinkText(link, source, false, { active: false });
  const wrapper = workspace.openLinkText;
  workspace.openLinkText = vi.fn();
  remove();
  await wrapper(link, source);
  // Só o link para a nota e o desvio já desativado seguem o Obsidian.
  expect(original).toHaveBeenCalledTimes(2);
  expect(workspace.getLeaf).toHaveBeenCalledWith("tab");
  expect(workspace.createLeafBySplit).not.toHaveBeenCalled();
  expect(workspace.openLinkText).not.toBe(original);
});

it("não tenta criar nota se o PDF faltar, inclusive com destino explícito", async () => {
  const { workspace, target, original, files } = fixture();
  files.splice(0, 1, { path: path + ".md", extension: "md" });
  await workspace.openLinkText(link, source);
  await workspace.openLinkText(link, source, "tab");
  expect(target.openFile).not.toHaveBeenCalled();
  expect(original).not.toHaveBeenCalled();
  expect(workspace.createLeafBySplit).not.toHaveBeenCalled();
});

it("recusa nomes ambíguos e abre o PDF pelo caminho completo mesmo com uma nota homônima", async () => {
  const { workspace, target, original, files, pdf } = fixture();
  files.push(
    { path: "Outra/Fluxo.pdf", extension: "pdf" },
    { path: path + ".md", extension: "md" },
  );
  await workspace.openLinkText("Fluxo.pdf#page=6", source);
  expect(target.openFile).not.toHaveBeenCalled();
  await workspace.openLinkText(link, source);
  expect(target.openFile.mock.calls[0]).toEqual([
    pdf,
    { eState: { subpath: "#page=6&selection=103,0,106,55" } },
  ]);
  expect(original).not.toHaveBeenCalled();
});

it("atualiza o destaque na mesma página sem reaplicar uma seleção antiga", async () => {
  const highlightText = vi.fn();
  const range = [
    [131, 17],
    [155, 74],
  ];
  const view = {
    viewer: Promise.resolve({
      highlightText,
      subpathHighlight: { type: "text", page: 6, range },
    }),
  };
  await PdfViewerAdapter.refreshCitation(
    view,
    "#page=6&selection=103,0,106,55",
  );
  await PdfViewerAdapter.refreshCitation(
    view,
    "#page=6&selection=131,17,155,74",
  );
  expect(highlightText).toHaveBeenCalledExactlyOnceWith(6, range);
});

it("informa a nota de origem antes de abrir o PDF", async () => {
  const { workspace, target, opened } = fixture();
  await workspace.openLinkText(link, source, false);
  expect(opened).toHaveBeenCalledWith(path, source);
  expect(opened.mock.invocationCallOrder[0]).toBeLessThan(
    target.openFile.mock.invocationCallOrder[0],
  );
  await workspace.openLinkText(link, "", false);
  expect(opened).toHaveBeenCalledOnce();
});

it("abre ao lado também links sem página ou com parâmetros de outros plugins", async () => {
  const { workspace, original, note, target } = fixture();
  // Sem página: o PDF não pode substituir a nota.
  await workspace.openLinkText(path, source, false);
  expect(workspace.createLeafBySplit).toHaveBeenCalledWith(
    note,
    "vertical",
    false,
  );
  expect(target.openFile).toHaveBeenLastCalledWith(
    { path, extension: "pdf" },
    { eState: {} },
  );
  // Link do PDF++ com cor: reutiliza a mesma aba lateral e mantém o trecho.
  const colored = path + "#page=2&selection=10,0,10,58&color=yellow";
  await workspace.openLinkText(colored, source, false);
  expect(workspace.createLeafBySplit).toHaveBeenCalledOnce();
  expect(target.openFile).toHaveBeenLastCalledWith(
    { path, extension: "pdf" },
    { eState: { subpath: "#page=2&selection=10,0,10,58&color=yellow" } },
  );
  // Outros arquivos seguem o fluxo do Obsidian.
  await workspace.openLinkText("Notas/Resumo", source, false);
  expect(original).toHaveBeenCalledOnce();
});
