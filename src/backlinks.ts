/**
 * Índice de backlinks de um PDF por página.
 *
 * Recebe os links das notas, como o `metadataCache` do Obsidian os
 * fornece, e agrupa os que apontam para o PDF aberto por página. Não usa DOM
 * nem a API do Obsidian: a resolução do caminho é injetada, para testar o
 * agrupamento com dados em memória.
 *
 * Premissas e decisões:
 * - A resolução usa a mesma regra do Obsidian (`getFirstLinkpathDest`),
 *   porque a margem mostra o que o próprio Obsidian considera um backlink.
 *   Pendências de links ambíguos ou quebrados ficam com a auditoria.
 * - Links sem `#page` citam o documento inteiro e aparecem na página 1.
 * - Uma página com link para além do total ainda é listada no índice, mas o
 *   leitor só a mostra se a página existir.
 */

/** Link de uma nota, como aparece no cache de metadados. */
export interface NoteLink {
  /** Caminho da nota que contém o link. */
  note: string;
  /** Texto do destino, como `Pasta/Livro.pdf#page=3&selection=1,0,1,9`. */
  link: string;
  /** Linha do link na nota, contada a partir de 0, como no Obsidian. */
  line: number;
  /** Texto exibido do link, se houver. */
  display?: string;
}

export interface Backlink {
  note: string;
  line: number;
  /** Página citada ou `undefined` para link ao documento inteiro. */
  page?: number;
  /** Verdadeiro quando o link aponta para um trecho (`&selection`). */
  excerpt: boolean;
  display?: string;
}

/** Interpreta só o necessário de `#page=N&selection=...`. */
function pageOf(subpath: string) {
  const params = new URLSearchParams(subpath);
  const page = params.get("page");
  return {
    page: page && /^[1-9]\d*$/.test(page) ? Number(page) : undefined,
    excerpt: params.has("selection"),
  };
}

/**
 * Agrupa por página os links que resolvem para `pdfPath`. Dentro de cada
 * página, ordena por nota e linha para a lista ficar estável entre
 * atualizações.
 *
 * @param resolve Destino de um caminho de link a partir de uma nota, ou
 * `undefined` se não resolver.
 */
export function backlinksByPage(
  pdfPath: string,
  links: Iterable<NoteLink>,
  resolve: (linkpath: string, note: string) => string | undefined,
) {
  const pages = new Map<number, Backlink[]>();
  for (const { note, link, line, display } of links) {
    const hash = link.indexOf("#");
    const linkpath = hash < 0 ? link : link.slice(0, hash);
    if (!/\.pdf$/i.test(linkpath) || resolve(linkpath, note) !== pdfPath)
      continue;
    const { page, excerpt } = pageOf(hash < 0 ? "" : link.slice(hash + 1));
    const key = page ?? 1;
    const list = pages.get(key) ?? [];
    list.push({ note, line, page, excerpt, display });
    pages.set(key, list);
  }
  for (const list of pages.values())
    list.sort((a, b) => a.note.localeCompare(b.note) || a.line - b.line);
  return pages;
}

/** Assinatura curta do índice, para redesenhar só quando algo mudou. */
export function signature(pages: Map<number, Backlink[]>) {
  return JSON.stringify(
    [...pages]
      .sort(([a], [b]) => a - b)
      .map(([page, list]) => [
        page,
        list.map((b) => [b.note, b.line, b.page, b.excerpt, b.display]),
      ]),
  );
}
