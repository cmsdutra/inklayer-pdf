/**
 * Índice de anotações do PDF aberto.
 *
 * Este módulo não toca no DOM. Ele transforma os traços, grifos e post-its
 * ativos em uma lista ordenada por página e posição e responde às buscas do
 * painel. A interface fica em `outline-panel.ts` e o salto até a página, no
 * `PdfViewerAdapter`.
 *
 * Premissas:
 * - Recebe apenas itens ativos. Exclusões lógicas já foram filtradas pelo
 *   `Editor` e pelo `NoteBoard`.
 * - Rabiscos da caneta não têm texto. Por isso aparecem só como contagem por
 *   página, e não como itens pesquisáveis.
 * - A busca ignora maiúsculas e acentos e exige todas as palavras digitadas,
 *   em qualquer ordem. "acao caixa" encontra "Fluxo de caixa: ação".
 *
 * Desempenho: o texto normalizado é calculado uma única vez em
 * `buildOutline`. Cada busca percorre a lista uma vez, sem expressões
 * regulares, o que mantém 500 páginas com 100 grifos bem abaixo de 100 ms.
 */
import type { Entry } from "./document";
import type { Note } from "./notes";

export interface OutlineItem {
  id: string;
  kind: "highlight" | "note";
  page: number;
  /** Posição vertical normalizada (0 no topo da página, 1 na base). */
  top: number;
  left: number;
  /** Texto exibido. Vazio no grifo livre, que não captura texto. */
  text: string;
  /** Cor do grifo. Os post-its não têm cor própria. */
  color?: string;
  /** Post-it vinculado a um grifo da mesma página. */
  linked?: boolean;
  /** Posições do texto no leitor, para reutilizar o grifo na nota. */
  selection?: [number, number, number, number];
  /** Texto sem acentos e em minúsculas, usado apenas na busca. */
  search: string;
}

export interface PageSummary {
  page: number;
  highlights: number;
  notes: number;
  /** Quantidade de rabiscos da caneta na página. */
  ink: number;
}

export interface Outline {
  items: OutlineItem[];
  pages: PageSummary[];
  /** Cores de grifo presentes, na ordem do primeiro uso no documento. */
  colors: string[];
}

export interface OutlineFilter {
  query?: string;
  /** Uma cor mostra só os grifos dela. "notes" mostra só os post-its. */
  only?: string;
}

/** Remove acentos e diferenças de caixa para comparar textos. */
export function normalize(text: string) {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function topLeft(entry: Entry): [number, number] {
  let top = 1;
  let left = 1;
  for (const [x, y] of entry.rects ?? []) {
    top = Math.min(top, y);
    left = Math.min(left, x);
  }
  for (const [x, y] of entry.points) {
    top = Math.min(top, y);
    left = Math.min(left, x);
  }
  return [top, left];
}

/**
 * Monta o índice. A ordem segue a leitura: página, depois de cima para baixo
 * e da esquerda para a direita. Em empate, o grifo vem antes do post-it
 * vinculado a ele.
 */
export function buildOutline(strokes: Entry[], notes: Note[]): Outline {
  const items: OutlineItem[] = [];
  const pages = new Map<number, PageSummary>();
  const colors: string[] = [];
  const summary = (page: number) => {
    let found = pages.get(page);
    if (!found) {
      found = { page, highlights: 0, notes: 0, ink: 0 };
      pages.set(page, found);
    }
    return found;
  };
  for (const entry of strokes) {
    if (entry.deletedAt) continue;
    if (entry.tool !== "highlighter") {
      summary(entry.page).ink++;
      continue;
    }
    summary(entry.page).highlights++;
    const color = entry.color.toLowerCase();
    if (!colors.includes(color)) colors.push(color);
    const [top, left] = topLeft(entry);
    const text = entry.text ?? "";
    items.push({
      id: entry.strokeId,
      kind: "highlight",
      page: entry.page,
      top,
      left,
      text,
      color,
      ...(entry.selection ? { selection: entry.selection } : {}),
      search: normalize(text),
    });
  }
  for (const note of notes) {
    if (note.deletedAt) continue;
    summary(note.page).notes++;
    items.push({
      id: note.noteId,
      kind: "note",
      page: note.page,
      top: note.anchor[1],
      left: note.anchor[0],
      text: note.text,
      linked: !!note.highlightId,
      search: normalize(note.text),
    });
  }
  items.sort(
    (a, b) =>
      a.page - b.page ||
      a.top - b.top ||
      a.left - b.left ||
      Number(a.kind === "note") - Number(b.kind === "note"),
  );
  return {
    items,
    pages: [...pages.values()].sort((a, b) => a.page - b.page),
    colors,
  };
}

/**
 * Filtra o índice. Sem busca nem filtro, devolve todas as páginas anotadas,
 * inclusive as que só têm rabiscos. Com busca ou filtro, devolve apenas as
 * páginas que têm algum item encontrado.
 */
export function searchOutline(outline: Outline, filter: OutlineFilter = {}) {
  const terms = normalize(filter.query ?? "")
    .split(/\s+/)
    .filter(Boolean);
  const only = filter.only;
  if (!terms.length && !only) return outline;
  const items = outline.items.filter((item) => {
    if (only === "notes" && item.kind !== "note") return false;
    if (only && only !== "notes" && item.color !== only) return false;
    return terms.every((term) => item.search.includes(term));
  });
  const found = new Set(items.map((item) => item.page));
  return {
    items,
    pages: outline.pages.filter((page) => found.has(page.page)),
    colors: outline.colors,
  };
}
