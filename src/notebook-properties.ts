import { newId, uuid } from "./document";

/** Propriedades opcionais de cada folha. O branco é implícito quando o campo falta. */
export const papers = {
  plain: "Branco",
  ruled: "Pautado",
  grid: "Quadriculado",
  dots: "Pontilhado",
};
export type Paper = keyof typeof papers;

/** Cor do papel, independente do padrão de linhas. A 0.16 e anteriores
 * mantêm o campo no arquivo e mostram a folha branca. */
export const tints = {
  white: { name: "Branco", color: "#ffffff" },
  pollen: { name: "Pólen", color: "#fbf5e6" },
  yellow: { name: "Amarelado", color: "#fdf1c3" },
  gray: { name: "Cinza", color: "#e8e9eb" },
};
export type Tint = keyof typeof tints;

/** A revisão independe dos traços. Em caso de empate, o UUID garante que
 * duas abas reapliquem o diário na mesma ordem, mesmo após interrupção. */
type Property<T> = { value: T; revision: number; id: string };
/** Um PDF do cofre: o caminho e a impressão digital usada pelo catálogo. */
export interface PdfFile {
  path: string;
  fingerprint: string;
}
/** Marcador opcional de uma folha: a página do PDF a que ela se refere. */
export interface PdfSource extends PdfFile {
  page: number;
}
/** Vínculo do caderno com um PDF. O desvinculado permanece na lista com
 * `linked` falso, para prevalecer sobre uma cópia antiga ao mesclar. */
export type PdfLink = Property<PdfFile & { linked: boolean }>;
/** O necessário para saber a quais PDFs um caderno está vinculado. */
export interface LinkedBook {
  pages: PageProperties[];
  pdfs?: PdfLink[];
}
export function samePdf(a: PdfFile, b: PdfFile) {
  return a.path === b.path && a.fingerprint === b.fingerprint;
}
/**
 * PDFs do caderno. Um marcador de página também conta como vínculo, inclusive em
 * cadernos que só têm marcadores. O registro explícito prevalece.
 */
export function linkedPdfs({ pages, pdfs = [] }: LinkedBook): PdfFile[] {
  const found = new Map<string, PdfFile>();
  for (const { source } of pages)
    if (source?.value) {
      const { path, fingerprint } = source.value;
      found.set(path, { path, fingerprint });
    }
  for (const { value } of pdfs)
    if (value.linked)
      found.set(value.path, {
        path: value.path,
        fingerprint: value.fingerprint,
      });
    else found.delete(value.path);
  return [...found.values()];
}
function validPdf(source: PdfFile) {
  return (
    source &&
    typeof source.path === "string" &&
    /[.]pdf$/i.test(source.path) &&
    !source.path.includes("\\") &&
    !source.path
      .split("/")
      .some((part) => !part || part === ".." || part === ".") &&
    typeof source.fingerprint === "string" &&
    /^sha256-64kb:[0-9a-f]{64}:size:\d+$/.test(source.fingerprint)
  );
}
function validSource(source: PdfSource) {
  return (
    validPdf(source) && Number.isSafeInteger(source.page) && source.page > 0
  );
}
export interface PageProperties {
  source?: Property<PdfSource | null>;
  paper?: Property<Paper>;
  tint?: Property<Tint>;
}
export function property<T>(value: T, previous?: Property<T>): Property<T> {
  return { value, revision: (previous?.revision ?? 0) + 1, id: newId() };
}
function valid<T>(field: Property<T>) {
  return (
    field &&
    typeof field.id === "string" &&
    uuid.test(field.id) &&
    Number.isSafeInteger(field.revision) &&
    field.revision > 0
  );
}
export function checkProperties({ paper, tint, source }: PageProperties) {
  if (
    source !== undefined &&
    (!valid(source) || (source.value !== null && !validSource(source.value)))
  )
    throw Error("Origem de folha inválida.");
  const known = <T>(field: Property<T>, options: object) =>
    valid(field) &&
    typeof field.value === "string" &&
    Object.prototype.hasOwnProperty.call(options, field.value);
  if (paper !== undefined && !known(paper, papers))
    throw Error("Fundo de folha inválido.");
  if (tint !== undefined && !known(tint, tints))
    throw Error("Cor de folha inválida.");
}
function newer<T>(next: Property<T>, old?: Property<T>) {
  return (
    !old ||
    next.revision > old.revision ||
    (next.revision === old.revision && next.id > old.id)
  );
}
export function checkPdfLink(link: PdfLink) {
  if (
    !valid(link) ||
    !validPdf(link.value) ||
    typeof link.value.linked !== "boolean"
  )
    throw Error("Vínculo de PDF inválido.");
}
/** Mantém um registro por caminho, com a revisão mais nova. */
export function mergePdfLink(links: PdfLink[], change: PdfLink) {
  const index = links.findIndex((l) => l.value.path === change.value.path);
  if (index < 0) links.push(change);
  else if (newer(change, links[index])) links[index] = change;
}
export function mergeProperties(page: PageProperties, change: PageProperties) {
  if (change.source && newer(change.source, page.source))
    page.source = change.source;
  if (change.paper && newer(change.paper, page.paper))
    page.paper = change.paper;
  if (change.tint && newer(change.tint, page.tint)) page.tint = change.tint;
}
