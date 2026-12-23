import type { TFile, Vault } from "obsidian";
import { newId } from "./document";
import {
  readNotebook,
  type Notebook,
  type NotebookPage,
  type NotebookStore,
} from "./notebook";

/** Os números são os exibidos no rodapé, a partir de 1. */
export type Organization =
  | { kind: "delete"; number: number }
  | { kind: "restore" }
  | { kind: "move" | "copy"; range: string; name: string };

export function pageNumbers(range: string, total: number) {
  const selected = new Set<number>();
  for (const part of range.split(",")) {
    const match = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (!match) throw Error("Informe folhas como 2, 4-6.");
    const start = Number(match[1]),
      end = Number(match[2] ?? match[1]);
    if (start < 1 || end < start || end > total)
      throw Error("Confira o intervalo. O caderno tem " + total + " folhas.");
    for (let n = start; n <= end; n++) selected.add(n);
  }
  return selected;
}

export function notebookName(input: string) {
  const name = input
    .trim()
    .replace(/\.ink$/i, "")
    .trim();
  if (!name || /^[.]|[.]$|[\\/:*?"<>|]/.test(name))
    throw Error("Escolha um nome de arquivo válido, sem o caminho da pasta.");
  return name + ".ink";
}

/** As revisões apagadas também mudam de número, para que o editor possa
 * reabrir a folha e mesclar o histórico pelo identificador de cada traço. */
function renumber(pages: NotebookPage[]) {
  return pages.map((page, index) => ({
    ...page,
    strokes: page.strokes.map((stroke) => ({ ...stroke, page: index + 1 })),
  }));
}

export function organize(book: Notebook, action: Organization) {
  let pages = book.pages.slice();
  const removed = book.removed?.slice() ?? [];
  let created: Notebook | undefined;
  let position = 1;
  if (action.kind === "delete") {
    const n = action.number;
    if (!Number.isInteger(n) || !pages[n - 1])
      throw Error("Folha não encontrada.");
    removed.push({ position: n, page: pages.splice(n - 1, 1)[0] });
    position = Math.min(n, pages.length);
  } else if (action.kind === "restore") {
    const item = removed.pop();
    if (!item) throw Error("Não há folha para restaurar.");
    position = Math.min(item.position, pages.length + 1);
    pages.splice(position - 1, 0, item.page);
  } else {
    const numbers = pageNumbers(action.range, pages.length);
    const selected = pages.filter((_, index) => numbers.has(index + 1));
    created = {
      format: "inklayer",
      version: 2,
      id: newId(),
      pages: renumber(selected),
      // O novo caderno continua ligado aos mesmos PDFs.
      ...(book.pdfs ? { pdfs: book.pdfs.slice() } : {}),
    };
    if (action.kind === "move") {
      pages = pages.filter((_, index) => !numbers.has(index + 1));
      position = Math.min(numbers.values().next().value ?? 1, pages.length);
    } else {
      for (const page of created.pages) page.id = newId();
    }
  }
  if (!pages.length)
    throw Error("Mantenha pelo menos uma folha no caderno original.");
  const original = { ...book, pages: renumber(pages), removed };
  return { original, created, position };
}

/** Primeiro conferir a cópia inteira. Se a origem mudar durante a operação,
 * preservar os dois arquivos em vez de substituir uma alteração concorrente. */
export async function organizeFile(
  vault: Pick<Vault, "read" | "process" | "create" | "getAbstractFileByPath">,
  file: TFile,
  store: NotebookStore,
  action: Organization,
) {
  const visible = await store.beforeOrganizing();
  const raw = await vault.read(file);
  const book = readNotebook(raw);
  if (
    book.id !== visible.id ||
    book.pages.length !== visible.pages.length ||
    book.pages.some((page, i) => page.id !== visible.pages[i].id) ||
    book.removed?.map((item) => item.page.id).join() !==
      visible.removed?.map((item) => item.page.id).join()
  )
    throw Error(
      "A lista de folhas mudou. Reabra o caderno e confira a seleção.",
    );
  const { original, created, position } = organize(book, action);
  let path = "";
  if (created && (action.kind === "move" || action.kind === "copy")) {
    path =
      file.path.slice(0, file.path.lastIndexOf("/") + 1) +
      notebookName(action.name);
    if (vault.getAbstractFileByPath(path))
      throw Error("Já existe um caderno com esse nome.");
    const data = JSON.stringify(created);
    readNotebook(data);
    const target = await vault.create(path, data);
    if (target.path !== path || (await vault.read(target)) !== data)
      throw Error(
        "Não foi possível conferir " + path + ". O original foi preservado.",
      );
  }
  if (action.kind !== "copy") {
    const data = JSON.stringify(original);
    readNotebook(data);
    await vault.process(file, (current) => {
      if (current !== raw)
        throw Error(
          "O caderno mudou durante a operação. Confira os arquivos antes de repetir." +
            (path ? " Cópia salva em " + path : ""),
        );
      return data;
    });
  }
  return { position, path };
}
