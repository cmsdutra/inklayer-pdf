import { validStroke, type Stroke } from "./ink";
import { checkNote, isNote, mergeNote, type Note } from "./notes";

/** Identidade de um PDF anotado, gravada no cabeçalho do arquivo de tinta. */
export interface Identity {
  version: 1 | 2;
  documentId: string;
  pdfPath: string;
  pageCount: number | null;
  fingerprint: string;
}
export const uuid =
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return formatId(
    Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(""),
  );
}
export function formatId(hex: string) {
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
}
export interface Entry extends Stroke {
  strokeId: string;
  deviceId: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  revision: number;
  tool: "pen" | "highlighter";
  color: string;
  width: number;
  opacity: number;
}
/** Qualquer item do sidecar: traço, grifo ou post-it. */
export type Item = Entry | Note;
export type Records = Map<string, Item>;
/** Chave comum do diário, da mesclagem e do arquivo. */
export function idOf(item: Item) {
  return isNote(item) ? item.noteId : item.strokeId;
}
/** Traços e grifos ativos ou apagados, sem os post-its. */
export function inkOf(items: Iterable<Item>) {
  return [...items].filter((item): item is Entry => !isNote(item));
}
/** Post-its, inclusive os apagados logicamente. */
export function notesOf(items: Iterable<Item>) {
  return [...items].filter(isNote);
}
export function createEntry(
  stroke: Stroke,
  deviceId: string,
  strokeId = newId(),
  time = new Date().toISOString(),
): Entry {
  return {
    page: stroke.page,
    ...(stroke.medium ? { medium: stroke.medium } : {}),
    ...(stroke.brush ? { brush: stroke.brush } : {}),
    strokeId,
    deviceId,
    revision: 1,
    createdAt: time,
    updatedAt: time,
    deletedAt: null,
    tool: stroke.text === undefined ? "pen" : "highlighter",
    ...(stroke.text !== undefined
      ? { text: stroke.text, rects: stroke.rects ?? [] }
      : {}),
    ...(stroke.selection ? { selection: stroke.selection } : {}),
    color: stroke.color ?? "#2255d5",
    width: stroke.width ?? 0.0015,
    opacity: stroke.opacity ?? 1,
    points: stroke.points,
  };
}
function timestamp(value: unknown) {
  return (
    typeof value === "string" &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}
function validTool(e: Entry) {
  if (e.tool === "pen")
    return (
      e.text === undefined && e.selection === undefined && e.rects === undefined
    );
  if (
    e.tool !== "highlighter" ||
    !/^#[0-9a-f]{6}$/i.test(e.color) ||
    !Array.isArray(e.rects)
  )
    return false;
  if (e.text === null)
    return (
      e.selection === undefined && e.rects.length === 0 && e.points.length > 0
    );
  if (
    typeof e.text !== "string" ||
    !e.text.trim() ||
    e.points.length ||
    !e.rects.length
  )
    return false;
  const pos = e.selection;
  if (
    pos !== undefined &&
    (!Array.isArray(pos) ||
      pos.length !== 4 ||
      !pos.every((n) => Number.isSafeInteger(n) && n >= 0) ||
      pos[0] > pos[2] ||
      (pos[0] === pos[2] && pos[1] >= pos[3]))
  )
    return false;
  return e.rects.every((r) => {
    if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isFinite))
      return false;
    const [x, y, w, h] = r;
    return (
      x >= 0 &&
      y >= 0 &&
      w > 0 &&
      h > 0 &&
      x + w <= 1 + 1e-9 &&
      y + h <= 1 + 1e-9
    );
  });
}

// No formato v1, o marca-texto se distingue da caneta só pela opacidade. A
// conversão conserva os UUIDs e as exclusões para sincronizar com cópias v1.
function asV2(e: Entry): Entry {
  return e.tool === "pen" && e.opacity < 1
    ? { ...e, tool: "highlighter", text: null, rects: [] }
    : e;
}
function comparable(e: Entry) {
  const item = asV2(e);
  return JSON.stringify(item, Object.keys(item).sort());
}
export function checkEntry(e: Entry, identity: Pick<Identity, "pageCount">) {
  if (
    !validStroke(e, identity.pageCount ?? undefined) ||
    typeof e.strokeId !== "string" ||
    !uuid.test(e.strokeId) ||
    typeof e.deviceId !== "string" ||
    !e.deviceId ||
    !Number.isSafeInteger(e.revision) ||
    e.revision < 1 ||
    !timestamp(e.createdAt) ||
    !timestamp(e.updatedAt) ||
    !(e.deletedAt === null || timestamp(e.deletedAt)) ||
    !validTool(e) ||
    (e.medium !== undefined &&
      ((e.medium !== "paint" && e.medium !== "graphite") ||
        e.brush !== undefined ||
        e.tool !== "pen" ||
        e.opacity !== 1)) ||
    (e.brush !== undefined &&
      (e.brush !== "fountain" || e.tool !== "pen" || e.opacity !== 1)) ||
    typeof e.color !== "string" ||
    !Number.isFinite(e.width) ||
    e.width <= 0 ||
    !Number.isFinite(e.opacity) ||
    e.opacity < 0 ||
    e.opacity > 1
  )
    throw Error("Traço inválido. O arquivo foi preservado.");
}

export function checkItem(item: Item, identity: Identity) {
  if (isNote(item)) checkNote(item, identity.pageCount ?? undefined);
  else checkEntry(item, identity);
}

// Em revisões iguais, a exclusão prevalece sobre uma cópia antiga.
// Empates sem resolução segura interrompem a escrita e preservam as versões.
export function merge(...sources: Iterable<Item>[]): Records {
  const values: Records = new Map();
  for (const items of sources)
    for (const next of items) {
      const prev = values.get(idOf(next));
      if (!prev) {
        values.set(idOf(next), next);
        continue;
      }
      if (isNote(prev) !== isNote(next))
        throw Error("Tipo divergente para " + idOf(next));
      if (isNote(prev) && isNote(next)) {
        values.set(prev.noteId, mergeNote(prev, next));
        continue;
      }
      if (isNote(prev) || isNote(next)) continue;
      if (prev.page !== next.page)
        throw Error("Página divergente para " + next.strokeId);
      const compare = (a: string, b: string) => (a > b ? 1 : a < b ? -1 : 0);
      const order =
        next.revision - prev.revision ||
        Number(next.deletedAt !== null) - Number(prev.deletedAt !== null) ||
        compare(next.updatedAt, prev.updatedAt) ||
        compare(next.deviceId, prev.deviceId);
      if (order > 0) values.set(next.strokeId, next);
      if (order === 0 && comparable(prev) !== comparable(next))
        throw Error("Conflito no traço " + next.strokeId);
    }
  return values;
}

interface PageAnnotations {
  strokes: Record<string, Omit<Entry, "page">>;
  highlights: Record<string, Omit<Entry, "page">>;
  notes?: Record<string, Omit<Note, "page">>;
}
type InkDocument = Identity & {
  updatedAt: string;
  pages: Record<string, PageAnnotations>;
};
function object(value: unknown) {
  return !!value && typeof value === "object" && !Array.isArray(value);
}
export function decode(raw: string, identity: Identity): Records {
  return decodeDocument(raw, identity).entries;
}
export function decodeDocument(raw: string, identity: Identity) {
  const doc = JSON.parse(raw) as InkDocument;
  if (
    !object(doc) ||
    (doc.version !== 1 && doc.version !== 2) ||
    Object.entries(identity).some(
      ([k, v]) => k !== "version" && doc[k as keyof typeof identity] !== v,
    ) ||
    !object(doc.pages) ||
    !timestamp(doc.updatedAt)
  )
    throw Error("Documento incompatível. Confira o PDF e a versão.");
  const entries: Records = new Map();
  for (const [num, page] of Object.entries(doc.pages)) {
    if (
      !/^[1-9]\d*$/.test(num) ||
      !Number.isSafeInteger(Number(num)) ||
      Number(num) > (identity.pageCount ?? Infinity) ||
      !object(page?.strokes) ||
      !object(page.highlights) ||
      (doc.version === 1 && Object.keys(page.highlights).length) ||
      (page.notes !== undefined &&
        (!object(page.notes) ||
          (doc.version === 1 && Object.keys(page.notes).length)))
    )
      throw Error("Página incompatível. Arquivo preservado.");
    for (const collection of ["strokes", "highlights"] as const)
      for (const [key, data] of Object.entries(page[collection])) {
        if (!object(data) || "page" in data)
          throw Error("Formato de traço inválido.");
        const entry = { ...data, page: Number(num) };
        if ((collection === "highlights") !== (entry.tool === "highlighter"))
          throw Error("Coleção de anotação inválida.");
        if (entry.strokeId !== key || entries.has(key))
          throw Error("Identificador inválido ou repetido.");
        checkEntry(entry, identity);
        entries.set(key, entry);
      }
    for (const [key, data] of Object.entries(page.notes ?? {})) {
      if (!object(data) || "page" in data)
        throw Error("Formato de post-it inválido.");
      const note: Note = { ...data, page: Number(num) };
      if (note.noteId !== key || entries.has(key))
        throw Error("Identificador inválido ou repetido.");
      checkNote(note, identity.pageCount ?? undefined);
      entries.set(key, note);
    }
  }
  return { version: doc.version, entries };
}

export function requiredVersion(
  records: Records,
  version: Identity["version"],
) {
  if (version === 2) return 2;
  for (const item of records.values())
    if (isNote(item) || item.tool === "highlighter") return 2;
  return 1;
}

// Uma linha por traço e ordem fixa reduzem diferenças irrelevantes na sincronização.
export function encode(records: Records, identity: Identity) {
  const version = requiredVersion(records, identity.version);
  const pages = new Map<
    number,
    { strokes: string[]; highlights: string[]; notes: string[] }
  >();
  let updatedAt = new Date(0).toISOString();
  for (const id of [...records.keys()].sort()) {
    const original = records.get(id)!;
    const entry =
      version === 2 && !isNote(original) ? asV2(original) : original;
    checkItem(entry, identity);
    if (entry.updatedAt > updatedAt) updatedAt = entry.updatedAt;
    const { page, ...data } = entry;
    if (!pages.has(page))
      pages.set(page, { strokes: [], highlights: [], notes: [] });
    const collection = isNote(entry)
      ? "notes"
      : entry.tool === "highlighter"
        ? "highlights"
        : "strokes";
    // A lista de chaves vale para todos os níveis. Incluir os aparelhos do
    // relógio ordena também o objeto aninhado e fixa os bytes da nota.
    const json = JSON.stringify(data, [
      ...Object.keys(data).sort(),
      ...(isNote(entry) ? Object.keys(entry.clock).sort() : []),
    ]);
    pages.get(page)![collection].push('      "' + id + '": ' + json);
  }
  const header = JSON.stringify(
    { ...identity, version, updatedAt },
    null,
    2,
  ).slice(0, -2);
  const blocks = [...pages.keys()]
    .sort((a, b) => a - b)
    .map(
      (page) =>
        '    "' +
        page +
        '": { "highlights": {' +
        (pages.get(page)!.highlights.length
          ? "\n" + pages.get(page)!.highlights.join(",\n") + "\n    "
          : "") +
        // Omitir notas vazias preserva os bytes dos arquivos anteriores.
        (pages.get(page)!.notes.length
          ? '}, "notes": {\n' + pages.get(page)!.notes.join(",\n") + "\n    "
          : "") +
        '}, "strokes": {\n' +
        pages.get(page)!.strokes.join(",\n") +
        "\n    }}",
    );
  return header + ',\n  "pages": {\n' + blocks.join(",\n") + "\n  }\n}\n";
}
