/**
 * Comando "Exportar cópia do PDF com a tinta".
 *
 * Orquestra a leitura do original, a geração da cópia por `flatten.ts`, a
 * gravação ao lado do original e a conferência final. O acesso ao cofre vem
 * por parâmetro (`CopyIO`), para testar sem o Obsidian.
 *
 * Garantias:
 * - o original só é lido. Depois de gravar a cópia, ele é lido de novo e o
 *   SHA-256 é comparado com o da primeira leitura. Uma diferença indica que
 *   outro programa, como a sincronização, alterou o arquivo no meio do
 *   caminho, e o aviso pede para conferir;
 * - a cópia nunca substitui um arquivo existente (`annotatedPath`);
 * - `flatten.ts`, que contém o pdf-lib, é importado só aqui e só quando o
 *   comando roda, para não pesar na abertura do Obsidian.
 */
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { Stroke } from "./ink";

export interface CopyIO {
  read(path: string): Promise<ArrayBuffer>;
  exists(path: string): boolean;
  /** Grava um arquivo novo e devolve o caminho final. */
  write(path: string, data: ArrayBuffer): Promise<string>;
}

export interface CopyReport {
  path: string;
  pages: number;
  strokes: number;
  skipped: number;
  /** Verdadeiro se o original continuou idêntico byte a byte. */
  originalIntact: boolean;
}

const hash = (data: ArrayBuffer) => bytesToHex(sha256(new Uint8Array(data)));

/**
 * Gera a cópia anotada de `pdfPath`. Retorna `undefined`, depois de avisar,
 * quando não há tinta ou o PDF é protegido.
 */
export async function exportAnnotatedCopy(
  pdfPath: string,
  strokes: readonly Stroke[],
  io: CopyIO,
  notify: (message: string) => void,
): Promise<CopyReport | undefined> {
  if (!strokes.length) {
    notify("Este PDF ainda não tem tinta para incorporar.");
    return;
  }
  notify("Gerando a cópia com a tinta…");
  const original = await io.read(pdfPath);
  const before = hash(original);
  const { flattenPdf, annotatedPath, ProtectedPdfError } =
    await import("./flatten");
  let result;
  try {
    result = await flattenPdf(original, strokes);
  } catch (error) {
    if (error instanceof ProtectedPdfError) {
      notify(
        "Este PDF é protegido por senha ou criptografado. A cópia não foi gerada.",
      );
      return;
    }
    throw error;
  }
  const target = annotatedPath(pdfPath, (path) => io.exists(path));
  const { bytes } = result;
  // Copiar para um `ArrayBuffer` próprio, do tamanho exato da cópia.
  const path = await io.write(target, new Uint8Array(bytes).buffer);
  const originalIntact = hash(await io.read(pdfPath)) === before;
  return {
    path,
    pages: result.pages,
    strokes: result.strokes,
    skipped: result.skipped,
    originalIntact,
  };
}

/** Texto do aviso final, separado para os testes. */
export function copyMessage(report: CopyReport) {
  const parts = [
    "Cópia anotada criada em " + report.path,
    report.strokes + " item(ns) de tinta em " + report.pages + " página(s).",
  ];
  if (report.skipped)
    parts.push(
      report.skipped +
        " item(ns) de páginas que não existem neste PDF ficaram de fora.",
    );
  parts.push(
    report.originalIntact
      ? "Original conferido: inalterado."
      : "Atenção: o original mudou durante a exportação. Confira a sincronização.",
  );
  return parts.join(" ");
}
