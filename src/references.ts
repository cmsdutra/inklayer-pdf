/**
 * Análise de referências a PDFs em notas Markdown.
 *
 * Este módulo não usa DOM nem a API do Obsidian. Ele recebe o texto de uma
 * nota e um inventário dos PDFs do cofre e devolve, para cada link, um
 * diagnóstico e, quando possível, uma proposta de reparo. A interface e a
 * gravação ficam em `audit.ts` e `audit-modal.ts`. Assim, uma ferramenta de
 * linha de comando pode repetir a mesma auditoria sem abrir o leitor.
 *
 * Responsabilidades:
 * - Localizar links wiki (`[[x.pdf#page=3|p. 3]]`) e Markdown
 *   (`[p. 3](x.pdf#page=3)`), inclusive incorporações com `!`.
 * - Resolver o destino como o InkLayer faz ao abrir uma citação: caminho
 *   exato ou nome abreviado sem ambiguidade.
 * - Propor um novo caminho e reescrever apenas esse trecho do link.
 *
 * Premissas e decisões:
 * - Links dentro de blocos e trechos de código são exemplos, não
 *   referências. Eles são ignorados.
 * - Um nome abreviado que corresponde a vários PDFs é tratado como
 *   ambíguo, mesmo que o Obsidian escolha um deles. O InkLayer recusa abrir
 *   esses links, e a auditoria precisa refletir o que o usuário verá.
 * - O reparo troca só o caminho. A página, a seleção, outros parâmetros e o
 *   texto exibido são mantidos. O título gerado pelo InkLayer (`p. N`) não
 *   contém o nome do PDF e, por isso, nunca precisa ser atualizado.
 * - Nenhuma proposta é marcada como segura quando há risco de apontar para o
 *   documento errado: cópias homônimas, caminho reutilizado ou paginação
 *   diferente exigem escolha ou revisão do usuário.
 */

/** Ocorrência de um link para PDF no texto de uma nota. */
export interface PdfReference {
  /** Posição do link completo no texto da nota (início inclusivo). */
  start: number;
  /** Posição final exclusiva do link completo. */
  end: number;
  /** Linha e coluna do início, contadas a partir de 1. */
  line: number;
  column: number;
  /** Texto original do link, usado para detectar mudanças na nota. */
  raw: string;
  kind: "wiki" | "markdown";
  /** Verdadeiro para incorporações (`![[...]]` ou `![...](...)`). */
  embed: boolean;
  /** Caminho escrito no link, já sem codificação de URL. */
  target: string;
  /** Parâmetros após `#`, como `#page=3&selection=1,0,1,9`, ou vazio. */
  subpath: string;
  page?: number;
  selection?: [number, number, number, number];
  /** Texto exibido, quando houver. */
  display?: string;
  /** Posição do caminho dentro de `raw`, para substituí-lo sem tocar no resto. */
  pathStart: number;
  pathEnd: number;
  /** Link Markdown escrito entre `<` e `>`, que aceita espaços literais. */
  angle: boolean;
}

/** Documento conhecido pelo arquivo de anotações `.ink.json`. */
export interface KnownDocument {
  documentId: string;
  pageCount: number | null;
}

/** O que a auditoria sabe sobre os PDFs do cofre. */
export interface PdfInventory {
  /** Caminhos atuais de todos os PDFs, relativos ao cofre. */
  pdfs: readonly string[];
  /**
   * Documentos anotados, indexados pelo `pdfPath` gravado no sidecar. Após
   * uma movimentação externa, o sidecar ainda guarda o caminho antigo.
   */
  documents?: ReadonlyMap<string, KnownDocument>;
  /**
   * Movimentações feitas pelo Obsidian nesta sessão, do caminho antigo para
   * o novo. Uma pasta movida vale para todos os PDFs dentro dela.
   */
  moves?: readonly (readonly [string, string])[];
}

/**
 * Diagnóstico de uma referência.
 * - `ok`: resolve para um único PDF, sem sinais de problema.
 * - `missing`: nenhum PDF corresponde ao caminho.
 * - `ambiguous`: vários PDFs correspondem ao nome abreviado.
 * - `reused`: o caminho existe, mas o PDF original foi movido nesta sessão.
 * - `review`: o destino existe, mas a página não cabe nele ou a paginação mudou.
 */
export type Diagnosis = "ok" | "missing" | "ambiguous" | "reused" | "review";

export interface Finding {
  /** Caminho da nota, relativo ao cofre. */
  note: string;
  reference: PdfReference;
  diagnosis: Diagnosis;
  /** PDF para onde o link resolve hoje, se houver um único. */
  resolved?: string;
  /** Destinos possíveis para o reparo, em ordem de preferência. */
  candidates: string[];
  /**
   * Destino sugerido quando há um único candidato confiável. Ausente quando
   * o usuário precisa escolher.
   */
  proposal?: string;
  /** Verdadeiro quando o trecho citado precisa ser conferido antes do reparo. */
  review: boolean;
  /** UUID do documento anotado, quando conhecido. */
  documentId?: string;
  /** Explicação curta em português para a interface e o relatório. */
  message: string;
}

// ---------------------------------------------------------------------------
// Localização dos links
// ---------------------------------------------------------------------------

/**
 * Troca blocos e trechos de código por espaços, mantendo o comprimento do
 * texto. As posições encontradas depois continuam válidas no texto original.
 */
function maskCode(text: string) {
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  // Blocos cercados por ``` ou ~~~, linha a linha. Um bloco sem fechamento
  // vai até o fim da nota, como no Obsidian.
  let fence: { mark: string; size: number } | undefined;
  const lines = text.split("\n").map((line) => {
    if (fence) {
      const close = /^ {0,3}(`+|~+)\s*$/.exec(line);
      if (close && close[1][0] === fence.mark && close[1].length >= fence.size)
        fence = undefined;
      return blank(line);
    }
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (!open) return line;
    fence = { mark: open[1][0], size: open[1].length };
    return blank(line);
  });
  const masked = lines.join("\n");
  // Trechos em linha: uma sequência de crases fecha com outra de mesmo
  // tamanho. Uma sequência sem par é texto comum.
  let result = "";
  let index = 0;
  const runs = [...masked.matchAll(/`+/g)];
  for (let i = 0; i < runs.length; i++) {
    const open = runs[i];
    if (open.index < index) continue;
    const close = runs.find(
      (run, j) => j > i && run[0].length === open[0].length,
    );
    if (!close) continue;
    const stop = close.index + close[0].length;
    result +=
      masked.slice(index, open.index) + blank(masked.slice(open.index, stop));
    index = stop;
  }
  return result + masked.slice(index);
}

/** Interpreta `#page=N&selection=a,b,c,d` sem exigir uma ordem fixa. */
function parseSubpath(subpath: string) {
  const params = new URLSearchParams(subpath.replace(/^#/, ""));
  const pageText = params.get("page");
  const page =
    pageText && /^[1-9]\d*$/.test(pageText) ? Number(pageText) : undefined;
  const selectionText = params.get("selection");
  const parts = selectionText?.split(",").map(Number);
  const selection =
    parts?.length === 4 && parts.every((n) => Number.isInteger(n) && n >= 0)
      ? (parts as [number, number, number, number])
      : undefined;
  return { page, selection };
}

function safeDecode(text: string) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

const wikiPattern =
  /(!?)\[\[([^[\]|#\n]+?\.pdf)(#[^[\]|\n]*)?(?:\|([^[\]\n]*))?\]\]/gi;
const markdownPattern = /(!?)\[([^\]\n]*)\]\((<[^>\n]+>|[^)\s]+)\)/g;

/** Lista os links para PDF de uma nota, na ordem em que aparecem. */
export function findPdfReferences(text: string): PdfReference[] {
  const masked = maskCode(text);
  const found: PdfReference[] = [];
  // Início de cada linha, para converter posição em linha e coluna.
  const lineStarts = [0];
  for (let i = 0; i < text.length; i++)
    if (text[i] === "\n") lineStarts.push(i + 1);
  const locate = (offset: number) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (lineStarts[mid] <= offset) low = mid;
      else high = mid - 1;
    }
    return { line: low + 1, column: offset - lineStarts[low] + 1 };
  };

  for (const match of masked.matchAll(wikiPattern)) {
    const [whole, bang, path, subpath = "", display] = match;
    const start = match.index;
    const pathStart = bang.length + 2;
    found.push({
      start,
      end: start + whole.length,
      ...locate(start),
      raw: text.slice(start, start + whole.length),
      kind: "wiki",
      embed: bang === "!",
      target: path.trim(),
      subpath,
      ...parseSubpath(subpath),
      display,
      pathStart,
      pathEnd: pathStart + path.length,
      angle: false,
    });
  }

  for (const match of masked.matchAll(markdownPattern)) {
    const [whole, bang, display, destination] = match;
    const angle = destination.startsWith("<");
    const inner = angle ? destination.slice(1, -1) : destination;
    // Endereços externos não são arquivos do cofre.
    if (/^[a-z][a-z0-9+.-]*:/i.test(inner)) continue;
    const hash = inner.indexOf("#");
    const encodedPath = hash < 0 ? inner : inner.slice(0, hash);
    const target = safeDecode(encodedPath);
    if (!/\.pdf$/i.test(target)) continue;
    const subpath = hash < 0 ? "" : inner.slice(hash);
    const start = match.index;
    const pathStart = bang.length + 1 + display.length + 2 + (angle ? 1 : 0);
    found.push({
      start,
      end: start + whole.length,
      ...locate(start),
      raw: text.slice(start, start + whole.length),
      kind: "markdown",
      embed: bang === "!",
      target,
      subpath,
      ...parseSubpath(subpath),
      display,
      pathStart,
      pathEnd: pathStart + encodedPath.length,
      angle,
    });
  }
  return found.sort((a, b) => a.start - b.start);
}

// ---------------------------------------------------------------------------
// Resolução de caminhos
// ---------------------------------------------------------------------------

/** Forma de comparação: Unicode composto e sem diferença de maiúsculas. */
function comparable(path: string) {
  return path.normalize("NFC").toLowerCase();
}

function folderOf(path: string) {
  const slash = path.lastIndexOf("/");
  return slash < 0 ? "" : path.slice(0, slash);
}

function baseName(path: string) {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** Junta um caminho relativo (`./` ou `../`) à pasta da nota. */
function joinRelative(folder: string, relative: string) {
  const parts = folder ? folder.split("/") : [];
  for (const part of relative.split("/")) {
    if (part === "..") parts.pop();
    else if (part !== "." && part !== "") parts.push(part);
  }
  return parts.join("/");
}

/**
 * Caminho que o link pretende indicar, relativo ao cofre. Links Markdown com
 * `./` ou `../` partem da pasta da nota. Uma barra inicial indica a raiz.
 */
export function intendedPath(target: string, notePath: string) {
  if (/^\.\.?\//.test(target)) return joinRelative(folderOf(notePath), target);
  return target.replace(/^\/+/, "");
}

/**
 * PDFs do cofre que correspondem ao caminho de um link. O caminho exato tem
 * prioridade. Sem ele, aceitar o nome abreviado, isto é, um final de
 * caminho completo após uma barra. Mais de um resultado indica ambiguidade.
 */
export function matchPdf(path: string, pdfs: readonly string[]) {
  if (pdfs.includes(path)) return [path];
  const key = comparable(path);
  return pdfs.filter((candidate) => {
    const name = comparable(candidate);
    return name === key || name.endsWith("/" + key);
  });
}

/** Aplica as movimentações registradas, inclusive em sequência (A→B→C). */
function followMoves(path: string, moves: PdfInventory["moves"] = []) {
  let current = path;
  // O limite evita laço infinito se A→B e B→A forem registrados.
  for (let step = 0; step < 16; step++) {
    const move = moves.find(
      ([from]) => current === from || current.startsWith(from + "/"),
    );
    if (!move) break;
    const next = move[1] + current.slice(move[0].length);
    if (next === current) break;
    current = next;
  }
  return current === path ? undefined : current;
}

/**
 * Verdadeiro quando um link escrito como `written` indicaria `path`: pelo
 * caminho completo ou pelo nome abreviado (final do caminho após uma barra),
 * sem diferenciar maiúsculas.
 */
export function linkMatches(path: string, written: string) {
  const name = comparable(path);
  const key = comparable(written);
  return name === key || name.endsWith("/" + key);
}

/**
 * Caminhos anteriores de um PDF, desfazendo as movimentações registradas de
 * trás para a frente. Uma pasta movida também conta: `Velha → Nova` torna
 * `Velha/x.pdf` um nome anterior de `Nova/x.pdf`.
 */
function formerPaths(path: string, moves: PdfInventory["moves"] = []) {
  const found = new Set<string>();
  const queue = [path];
  // O limite evita laço infinito se A→B e B→A forem registrados.
  while (queue.length && found.size < 64) {
    const current = queue.shift()!;
    for (const [from, to] of moves) {
      if (current !== to && !current.startsWith(to + "/")) continue;
      const before = from + current.slice(to.length);
      if (before === path || found.has(before)) continue;
      found.add(before);
      queue.push(before);
    }
  }
  return found;
}

/**
 * PDFs atuais cujo nome anterior corresponde ao link. Considera nomes
 * abreviados: depois de renomear `Pasta/A.pdf` para `Pasta/B.pdf`, o link
 * `[[A.pdf]]` aponta para `Pasta/B.pdf`.
 */
function movedCandidates(
  written: string,
  pdfs: readonly string[],
  moves: PdfInventory["moves"] = [],
) {
  if (!moves.length) return [];
  return pdfs.filter((pdf) =>
    [...formerPaths(pdf, moves)].some((old) => linkMatches(old, written)),
  );
}

// ---------------------------------------------------------------------------
// Diagnóstico
// ---------------------------------------------------------------------------

/**
 * Indica se a página citada exige revisão no destino. A paginação muda quando
 * o sidecar antigo e o atual registram totais diferentes, ou quando a página
 * citada não existe no destino.
 */
function needsReview(
  page: number | undefined,
  before: KnownDocument | undefined,
  after: KnownDocument | undefined,
) {
  const pages = after?.pageCount;
  if (page && pages && page > pages) return true;
  return Boolean(before?.pageCount && pages && before.pageCount !== pages);
}

/** Diagnostica uma referência já localizada. */
export function diagnose(
  note: string,
  reference: PdfReference,
  inventory: PdfInventory,
): Finding {
  const {
    pdfs,
    documents = new Map<string, KnownDocument>(),
    moves = [],
  } = inventory;
  const intended = intendedPath(reference.target, note);
  const matches = matchPdf(intended, pdfs);
  const documentAt = (path?: string) =>
    path ? documents.get(path) : undefined;
  const base = { note, reference, candidates: [] as string[], review: false };

  if (matches.length === 1) {
    const resolved = matches[0];
    const moved = followMoves(resolved, moves);
    // O PDF original saiu desse caminho e outro arquivo ocupou o lugar.
    if (moved && pdfs.includes(moved))
      return {
        ...base,
        diagnosis: "reused",
        resolved,
        candidates: [moved, resolved],
        message:
          "O PDF original foi movido e outro arquivo ocupa o caminho. Escolha o documento citado.",
      };
    const doc = documentAt(resolved);
    if (needsReview(reference.page, undefined, doc))
      return {
        ...base,
        diagnosis: "review",
        resolved,
        review: true,
        documentId: doc?.documentId,
        message: "A página citada não existe no PDF atual. Revise o trecho.",
      };
    return {
      ...base,
      diagnosis: "ok",
      resolved,
      documentId: doc?.documentId,
      message: "Referência válida.",
    };
  }

  if (matches.length > 1)
    return {
      ...base,
      diagnosis: "ambiguous",
      candidates: matches,
      message:
        "Há mais de um PDF com esse nome. Escolha o destino para gravar o caminho completo.",
    };

  // Sem destino: preferir a movimentação registrada; senão, procurar PDFs
  // com o mesmo nome de arquivo em outras pastas.
  const before = documentAt(intended);
  const moved = movedCandidates(intended, pdfs, moves);
  if (moved.length === 1) {
    const after = documentAt(moved[0]) ?? before;
    const review = needsReview(reference.page, before, documentAt(moved[0]));
    return {
      ...base,
      diagnosis: "missing",
      candidates: moved,
      proposal: moved[0],
      review,
      documentId: after?.documentId,
      message: review
        ? "PDF movido, mas a paginação mudou. Revise o trecho antes do reparo."
        : "PDF movido pelo Obsidian. O link ainda usa o caminho antigo.",
    };
  }
  if (moved.length > 1)
    return {
      ...base,
      diagnosis: "ambiguous",
      candidates: moved,
      documentId: before?.documentId,
      message:
        "Mais de um PDF movido corresponde a esse nome. Escolha o destino.",
    };
  const name = comparable(baseName(intended));
  const sameName = pdfs.filter((path) => comparable(baseName(path)) === name);
  if (sameName.length === 1) {
    const after = documentAt(sameName[0]);
    const review = needsReview(reference.page, before, after);
    return {
      ...base,
      diagnosis: "missing",
      candidates: sameName,
      proposal: sameName[0],
      review,
      documentId: (after ?? before)?.documentId,
      message: review
        ? "Há um PDF com o mesmo nome em outra pasta, mas a paginação difere. Revise o trecho."
        : "Há um único PDF com o mesmo nome em outra pasta.",
    };
  }
  return {
    ...base,
    diagnosis: sameName.length ? "ambiguous" : "missing",
    candidates: sameName,
    documentId: before?.documentId,
    message: sameName.length
      ? "O PDF não está no caminho indicado e há cópias com o mesmo nome. Escolha o destino."
      : "PDF não encontrado no cofre. Confira a sincronização ou o nome do arquivo.",
  };
}

/** Audita todos os links para PDF de uma nota. */
export function auditNote(
  note: string,
  text: string,
  inventory: PdfInventory,
): Finding[] {
  return findPdfReferences(text).map((reference) =>
    diagnose(note, reference, inventory),
  );
}

// ---------------------------------------------------------------------------
// Reparo
// ---------------------------------------------------------------------------

/** Caminho de `to` visto da pasta `from`, para links Markdown relativos. */
function relativePath(from: string, to: string) {
  const source = from ? from.split("/") : [];
  const target = to.split("/");
  let shared = 0;
  while (
    shared < source.length &&
    shared < target.length - 1 &&
    source[shared] === target[shared]
  )
    shared++;
  const up = source.length - shared;
  const rest = target.slice(shared).join("/");
  return up ? "../".repeat(up) + rest : "./" + rest;
}

/**
 * Texto do link com o caminho trocado por `path`. Tudo fora do caminho é
 * mantido: `!`, página, seleção, outros parâmetros e texto exibido.
 */
export function repairLink(
  reference: PdfReference,
  path: string,
  notePath: string,
) {
  let written = path;
  if (reference.kind === "markdown") {
    // Manter um link relativo como relativo, a partir da pasta da nota.
    if (/^\.\.?\//.test(reference.target))
      written = relativePath(folderOf(notePath), path);
    else if (reference.target.startsWith("/")) written = "/" + path;
    // Fora de `< >`, espaços e parênteses quebrariam o link Markdown.
    if (!reference.angle)
      written = written.replace(
        /[ ()%<>]/g,
        // `encodeURIComponent` não codifica parênteses.
        (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase(),
      );
  }
  const { raw, pathStart, pathEnd } = reference;
  return raw.slice(0, pathStart) + written + raw.slice(pathEnd);
}

export interface Repair {
  reference: PdfReference;
  /** Novo caminho do PDF, relativo ao cofre. */
  path: string;
}

/**
 * Aplica os reparos confirmados ao texto da nota. Devolve `undefined` se
 * algum link não estiver mais na posição vista na prévia: a nota mudou e a
 * comparação precisa ser refeita antes de gravar.
 */
export function applyRepairs(
  text: string,
  notePath: string,
  repairs: readonly Repair[],
) {
  const ordered = [...repairs].sort(
    (a, b) => b.reference.start - a.reference.start,
  );
  let result = text;
  for (const { reference, path } of ordered) {
    if (text.slice(reference.start, reference.end) !== reference.raw)
      return undefined;
    result =
      result.slice(0, reference.start) +
      repairLink(reference, path, notePath) +
      result.slice(reference.end);
  }
  return result;
}

// ---------------------------------------------------------------------------
// Relatório
// ---------------------------------------------------------------------------

export const diagnosisLabel: Record<Diagnosis, string> = {
  ok: "válida",
  missing: "quebrada",
  ambiguous: "ambígua",
  reused: "caminho reutilizado",
  review: "revisar trecho",
};

/** Escapa `|` e quebras para manter cada ocorrência em uma linha da tabela. */
function cell(text: string) {
  return text.replace(/\\/g, "\\\\").replace(/\|/g, "\\|").replace(/\n/g, " ");
}

/**
 * Relatório em Markdown com as pendências. Cada linha traz nota, linha,
 * coluna, link, diagnóstico, destino e candidatos, o suficiente para
 * localizar a ocorrência sem abrir o leitor.
 */
export function auditReport(findings: readonly Finding[], date = new Date()) {
  const pending = findings.filter((f) => f.diagnosis !== "ok");
  const notes = new Set(findings.map((f) => f.note)).size;
  const lines = [
    "# Auditoria de referências a PDFs",
    "",
    "Gerado em " + date.toISOString() + ".",
    "",
    findings.length +
      " link(s) em " +
      notes +
      " nota(s). " +
      pending.length +
      " pendência(s).",
  ];
  if (!pending.length) return lines.join("\n") + "\n";
  lines.push(
    "",
    "| Nota | Linha:coluna | Link | Diagnóstico | Página | Proposta | Candidatos | UUID |",
    "|---|---|---|---|---|---|---|---|",
  );
  for (const f of pending) {
    const r = f.reference;
    lines.push(
      "| " +
        [
          cell(f.note),
          r.line + ":" + r.column,
          "`" + cell(r.raw).replace(/`/g, "'") + "`",
          diagnosisLabel[f.diagnosis] + (f.review ? " (revisar)" : ""),
          r.page ? String(r.page) : "",
          cell(f.proposal ?? ""),
          cell(f.candidates.join(", ")),
          f.documentId ?? "",
        ].join(" | ") +
        " |",
    );
  }
  return lines.join("\n") + "\n";
}
