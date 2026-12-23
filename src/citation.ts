// Uma seleção é uma fotografia do texto e da posição antes da troca de foco.
export interface Excerpt {
  page: number;
  text: string;
  selection?: [number, number, number, number];
}

/** Link nativo para a página ou, com índices do leitor, para o trecho. */
export function pdfLink(
  path: string,
  page: number,
  selection?: Excerpt["selection"],
) {
  const target =
    "#page=" + page + (selection ? "&selection=" + selection.join(",") : "");
  return "[[" + path + target + "|p. " + page + "]]";
}

// Cada linha entra no callout. Linhas vazias mantêm só o marcador ">".
function callout(header: string, text: string, link: string) {
  const body = text
    .trim()
    .split(/\r?\n/)
    .map((line) => (line.trim() ? "> " + line : ">"))
    .join("\n");
  // O hífen escapado evita que o Markdown transforme a fonte em uma lista.
  return "> " + header + "\n" + body + "\n> \\- " + link;
}

/**
 * Trecho do PDF como callout `[!quote]`. Sem texto, como em páginas
 * escaneadas, devolve apenas o link da página.
 */
export function citation(path: string, excerpt: Excerpt) {
  const { page, text, selection } = excerpt;
  const link = pdfLink(path, page, selection);
  if (!text) return link;
  return callout("[!quote] Trecho Destacado", text, link);
}

/**
 * Post-it enviado à nota. O callout `[!note]` separa a interpretação do
 * leitor da transcrição do PDF. Se a nota estiver vinculada a um grifo com
 * texto, a citação vem antes. O link do comentário aponta para a página.
 */
export function noteCallout(
  path: string,
  note: { page: number; text: string },
  highlight?: Excerpt,
) {
  const comment = callout(
    "[!note] Comentário:",
    note.text,
    pdfLink(path, note.page),
  );
  return highlight?.text
    ? citation(path, highlight) + "\n\n" + comment
    : comment;
}

// A seleção por si só não escreve na nota nem na área de transferência.
export async function copyCitation(
  path: string,
  excerpt: Excerpt | undefined,
  notify: (message: string) => void,
) {
  if (!excerpt) return notify("Selecione texto ou abra uma página do PDF.");
  try {
    await navigator.clipboard.writeText(citation(path, excerpt));
    notify(
      !excerpt.text
        ? "Link da página copiado."
        : excerpt.selection
          ? "Citação copiada."
          : "Citação copiada com link para a página inicial do trecho.",
    );
  } catch {
    notify("Cópia bloqueada. Verifique a permissão da área de transferência.");
  }
}
