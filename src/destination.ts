import { MarkdownView, type Workspace, type TFile } from "obsidian";

// Vincular o arquivo e sua aba. Um editor pode passar a exibir outra nota
// enquanto o PDF continua aberto. Nunca procurar um destino substituto.
export interface Destination {
  view: MarkdownView;
  file: TFile;
  path: string;
}

export function openNotes(workspace: Workspace): Destination[] {
  const notes: Destination[] = [];
  for (const { view } of workspace.getLeavesOfType("markdown")) {
    if (
      view instanceof MarkdownView &&
      view.file &&
      view.getMode() === "source"
    )
      notes.push({ view, file: view.file, path: view.file.path });
  }
  return notes;
}

/**
 * Destino a usar entre as notas abertas em edição. A nota lembrada para o
 * PDF tem prioridade, porque reflete a última intenção: escolha no menu ou
 * abertura por um link de citação. Sem ela, mantém o destino atual se ele
 * continuar válido. Nunca escolhe uma nota diferente dessas duas.
 */
export function pickDestination(
  notes: readonly Destination[],
  current?: Destination,
  remembered?: string,
) {
  const same = (n: Destination) =>
    n.view === current?.view &&
    n.file === current.file &&
    n.path === current.path;
  if (remembered) {
    const candidates = notes.filter((n) => n.path === remembered);
    // A mesma nota pode estar em duas abas: preferir a já escolhida.
    const found = candidates.find(same) ?? candidates[0];
    if (found) return found;
  }
  return notes.find(same);
}

// Usar o editor aberto para respeitar alterações ainda não gravadas e o
// histórico de desfazer. Uma única operação insere o bloco sem tomar o foco.
export function insertCitation(
  workspace: Workspace,
  target: Destination,
  value: string,
) {
  const { view, file, path } = target;
  if (
    !workspace.getLeavesOfType("markdown").some((leaf) => leaf.view === view) ||
    view.file !== file ||
    file.path !== path ||
    view.getMode() !== "source" ||
    view.app.vault.getFileByPath(path) !== file
  )
    throw Error("Destino indisponível. Escolha novamente a nota em edição.");
  const editor = view.editor;
  if (editor.listSelections().length !== 1 || editor.somethingSelected())
    throw Error(
      "Remova a seleção ou os cursores extras na nota antes de enviar.",
    );
  const cursor = editor.getCursor();
  const at = editor.posToOffset(cursor);
  const before = editor.getRange(
    editor.offsetToPos(Math.max(0, at - 2)),
    cursor,
  );
  const after = editor.getRange(cursor, editor.offsetToPos(at + 2));
  const prefix =
    !before || before.endsWith("\n\n")
      ? ""
      : before.endsWith("\n")
        ? "\n"
        : "\n\n";
  const suffix = after.startsWith("\n\n")
    ? ""
    : after.startsWith("\n")
      ? "\n"
      : "\n\n";
  const block = prefix + value + suffix;
  editor.replaceRange(block, cursor);
  editor.setCursor(editor.offsetToPos(at + block.length));
}
