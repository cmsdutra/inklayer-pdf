import { expect, it, vi } from "vitest";
import { TFolder, type App, type Plugin } from "obsidian";
import { registerCreation } from "../src/notebook-create";
import { readNotebook } from "../src/notebook";

function setup() {
  const files = new Map([
    ["Novo Caderno 1.ink", "preservar"],
    ["Novo Caderno 3.ink", "preservar"],
  ]);
  const leaf = { openFile: vi.fn() };
  const workspace = {
    on: vi.fn(),
    getActiveFile: () => null,
    getLeaf: vi.fn(() => leaf),
    revealLeaf: vi.fn(),
    setActiveLeaf: vi.fn(),
  };
  const app = {
    workspace,
    fileManager: { getNewFileParent: () => ({ path: "/" }) },
    vault: {
      getAbstractFileByPath: (path: string) => files.get(path),
      create: async (path: string, data: string) => {
        await Promise.resolve();
        files.set(path, data);
        return { path };
      },
    },
  };
  const plugin = {
    addCommand: vi.fn(),
    addRibbonIcon: vi.fn(),
    registerEvent: vi.fn(),
  };
  registerCreation(
    plugin as unknown as Plugin,
    app as unknown as App,
    "inklayer-notebook",
  );
  return {
    files,
    workspace,
    leaf,
    ribbon: plugin.addRibbonIcon.mock.calls[0][2],
  };
}

it("abre dois cadernos distintos com cliques rápidos e usa o primeiro número livre na raiz", async () => {
  const { files, workspace, leaf, ribbon } = setup();
  await Promise.all([ribbon(), ribbon()]);
  expect(files.get("Novo Caderno 1.ink")).toBe("preservar");
  expect(files.get("Novo Caderno 3.ink")).toBe("preservar");
  const books = [2, 4].map((number) => {
    const path = "Novo Caderno " + number + ".ink";
    expect(leaf.openFile).toHaveBeenCalledWith({ path });
    return readNotebook(files.get(path)!);
  });
  expect(books[0].id).not.toBe(books[1].id);
  expect(workspace.getLeaf).toHaveBeenCalledWith("tab");
  expect(workspace.setActiveLeaf).toHaveBeenCalledTimes(2);
});

it("o menu de pasta e o de arquivo criam na pasta escolhida com numeração própria", async () => {
  const { files, workspace } = setup();
  const folder = Object.assign(new TFolder(), { path: "Aulas/Notas" });
  const item = {
    setTitle: vi.fn().mockReturnThis(),
    setIcon: vi.fn().mockReturnThis(),
    onClick: vi.fn(),
  };
  const menu = { addItem: (add: (entry: typeof item) => void) => add(item) };
  const [event, handler] = workspace.on.mock.calls[0];
  expect(event).toBe("file-menu");
  for (const target of [folder, { parent: folder }]) {
    handler(menu, target);
    await item.onClick.mock.lastCall![0]();
  }
  expect(files.has("Aulas/Notas/Novo Caderno 1.ink")).toBe(true);
  expect(files.has("Aulas/Notas/Novo Caderno 2.ink")).toBe(true);
});
