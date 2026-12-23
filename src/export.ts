/**
 * Exportação de grifos e post-its para Markdown.
 *
 * Gera, a partir das anotações ativas do `.ink.json`, um material de estudo
 * em ordem de leitura: página, depois de cima para baixo. Não usa DOM nem a
 * API do Obsidian; a janela de filtros fica em `export-view.ts`.
 *
 * Decisões:
 * - A ordem vem de `buildOutline`, a mesma do painel, para que o
 *   resumo siga o que o usuário vê na lista.
 * - Cada grifo vem seguido dos post-its vinculados a ele. Um post-it
 *   vinculado aparece só uma vez. Se o grifo foi apagado ou ficou fora do
 *   filtro de cor, o post-it segue como comentário independente apenas no
 *   primeiro caso: filtrar uma cor exclui também os comentários dela.
 * - A transcrição do PDF (`[!quote]`) e a interpretação do leitor
 *   (`[!note]`) ficam em callouts distintos, como no envio à nota.
 * - Grifos sem texto, como os feitos à mão livre, viram uma linha com a cor e
 *   o link da página.
 * - Os modelos aceitam `{{text}}`, `{{page}}`, `{{link}}`, `{{color}}` e
 *   `{{note}}`. Um valor com várias linhas repete, em cada linha, o prefixo
 *   de citação (`>`) da linha do modelo, para não quebrar o callout.
 */
import { pdfLink } from "./citation";
import type { Entry } from "./document";
import type { Note } from "./notes";
import { buildOutline } from "./outline";
import { colorName } from "./palette";
import { defaultTemplates, type ExportTemplates } from "./settings";

export { defaultTemplates, type ExportTemplates } from "./settings";

export interface ExportOptions {
  /** Cores de grifo incluídas. Ausente inclui todas. */
  colors?: readonly string[];
  /** Primeira e última página incluídas. */
  from?: number;
  to?: number;
  /** Incluir post-its. Padrão: verdadeiro. */
  notes?: boolean;
  templates?: ExportTemplates;
  /** Data mostrada no cabeçalho. */
  date?: Date;
}

export interface ExportResult {
  markdown: string;
  highlights: number;
  notes: number;
}

/**
 * Preenche um modelo em uma única passagem, para que `{{...}}` digitado pelo
 * usuário dentro de um post-it nunca seja substituído.
 */
export function fill(template: string, values: Record<string, string>) {
  return template
    .split("\n")
    .map((line) => {
      // Prefixo de citação da linha, repetido nas linhas extras do valor.
      const prefix = /^[>\s]*/.exec(line)![0];
      const continuation = prefix.trim() ? prefix.trimEnd() + " " : prefix;
      return line.replace(/\{\{(\w+)\}\}/g, (whole, name: string) => {
        if (!(name in values)) return whole;
        return values[name]
          .split(/\r?\n/)
          .map((part, i) =>
            i === 0
              ? part
              : part.trim()
                ? continuation + part
                : prefix.trimEnd(),
          )
          .join("\n");
      });
    })
    .join("\n");
}

function baseName(path: string) {
  return path.slice(path.lastIndexOf("/") + 1).replace(/\.pdf$/i, "");
}

/** Gera o Markdown das anotações do PDF `path`. */
export function exportAnnotations(
  path: string,
  strokes: Entry[],
  notes: Note[],
  options: ExportOptions = {},
): ExportResult {
  const templates = options.templates ?? defaultTemplates;
  const from = options.from ?? 1;
  const to = options.to ?? Infinity;
  const colors = options.colors?.map((c) => c.toLowerCase());
  const withNotes = options.notes ?? true;
  const inRange = (page: number) => page >= from && page <= to;
  const outline = buildOutline(strokes, notes);
  const noteById = new Map(notes.map((note) => [note.noteId, note]));

  // Grifos ativos, para saber se um post-it vinculado tem onde ficar.
  const highlights = new Map(
    outline.items
      .filter((item) => item.kind === "highlight")
      .map((item) => [item.id, item]),
  );
  const included = (id: string) => {
    const item = highlights.get(id);
    return (
      !!item && inRange(item.page) && (!colors || colors.includes(item.color!))
    );
  };
  // Post-its de cada grifo, na ordem de leitura.
  const linked = new Map<string, Note[]>();
  for (const item of outline.items) {
    if (item.kind !== "note") continue;
    const note = noteById.get(item.id)!;
    if (!note.highlightId || !highlights.has(note.highlightId)) continue;
    const list = linked.get(note.highlightId) ?? [];
    list.push(note);
    linked.set(note.highlightId, list);
  }

  const comment = (note: Note) =>
    fill(templates.comment, {
      note: note.text.trim(),
      text: note.text.trim(),
      page: String(note.page),
      link: pdfLink(path, note.page),
      color: "",
    });

  const sections = new Map<number, string[]>();
  let highlightCount = 0;
  let noteCount = 0;
  const add = (page: number, block: string) => {
    const list = sections.get(page) ?? [];
    list.push(block);
    sections.set(page, list);
  };
  for (const item of outline.items) {
    if (item.kind === "highlight") {
      if (!included(item.id)) continue;
      highlightCount++;
      const values = {
        text: item.text.trim(),
        page: String(item.page),
        link: pdfLink(path, item.page, item.selection),
        color: colorName(item.color!),
        note: "",
      };
      const blocks = [
        fill(values.text ? templates.highlight : templates.bare, values),
      ];
      if (withNotes)
        for (const note of linked.get(item.id) ?? []) {
          blocks.push(comment(note));
          noteCount++;
        }
      add(item.page, blocks.join("\n\n"));
      continue;
    }
    // Post-it vinculado a um grifo ativo: já saiu junto do grifo ou foi
    // excluído com ele pelo filtro de cor.
    const note = noteById.get(item.id)!;
    if (!withNotes || !inRange(note.page)) continue;
    if (note.highlightId && highlights.has(note.highlightId)) continue;
    noteCount++;
    add(note.page, comment(note));
  }

  const date = (options.date ?? new Date()).toISOString().slice(0, 10);
  const lines = [
    "# Anotações de " + baseName(path),
    "",
    "Fonte: [[" +
      path +
      "|" +
      baseName(path) +
      "]] · exportado em " +
      date +
      " · " +
      highlightCount +
      " grifo(s), " +
      noteCount +
      " post-it(s)",
  ];
  for (const page of [...sections.keys()].sort((a, b) => a - b))
    lines.push("", "## Página " + page, "", sections.get(page)!.join("\n\n"));
  return {
    markdown: lines.join("\n") + "\n",
    highlights: highlightCount,
    notes: noteCount,
  };
}
