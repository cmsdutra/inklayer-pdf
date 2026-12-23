import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { DataAdapter } from "obsidian";
import { formatId, type Identity } from "./document";

import { defaultFolder } from "./settings";

/**
 * Caminho do sidecar de um documento. A pasta vem das configurações;
 * sem ela, vale o padrão `.__lib/ink`.
 */
export function pathFor(
  doc: Pick<Identity, "documentId">,
  folder = defaultFolder,
) {
  return folder + "/" + doc.documentId + ".ink.json";
}

// Preferir uma leitura parcial pelo recurso local do cofre. Alguns WebViews
// não aceitam Range. Neles o adaptador fornece o arquivo inteiro uma vez.
async function prefix(adapter: DataAdapter, path: string, size: number) {
  const limit = 65536;
  if (adapter.getResourcePath) {
    try {
      const url = adapter.getResourcePath(path);
      if (
        /^(app|capacitor):/.test(url) ||
        /^https?:\/\/localhost[:/]/.test(url)
      ) {
        const response = await fetch(url, {
          headers: { Range: "bytes=0-65535" },
        });
        if (response.status === 206) {
          const bytes = new Uint8Array(await response.arrayBuffer());
          if (bytes.length === Math.min(size, limit)) return bytes;
        } else await response.body?.cancel();
      }
    } catch {
      /* Usar a API do cofre quando o protocolo local rejeitar a faixa. */
    }
  }
  return new Uint8Array(await adapter.readBinary(path)).subarray(0, limit);
}

/** Identificação leve compartilhada por sidecars e folhas de caderno. */
export async function pdfFingerprint(
  adapter: DataAdapter,
  path: string,
  size: number,
) {
  const bytes = await prefix(adapter, path, size);
  if (bytes.length !== Math.min(size, 65536))
    throw Error("Leitura incompleta do PDF.");
  return "sha256-64kb:" + bytesToHex(sha256(bytes)) + ":size:" + size;
}

// O catálogo é reconstruído dos próprios sidecars. Só cabeçalhos e datas
// são mantidos no cache, evitando carregar a tinta de todos os livros.
export class Catalog {
  private headers = new Map<string, { stamp: string; doc: Identity }>();
  private fingerprints = new Map<string, { stamp: string; value: string }>();
  constructor(
    private adapter: DataAdapter,
    /** Pasta dos sidecars. Trocar a pasta exige um catálogo novo. */
    readonly folder = defaultFolder,
  ) {}
  private async all() {
    const found: Identity[] = [];
    if (!(await this.adapter.exists(this.folder))) return found;
    for (const path of (await this.adapter.list(this.folder)).files) {
      if (!path.endsWith(".ink.json")) continue;
      const stat = await this.adapter.stat(path);
      const stamp = stat?.mtime + "-" + stat?.size;
      let cached = this.headers.get(path);
      if (!cached || cached.stamp !== stamp) {
        try {
          const { documentId, pdfPath, fingerprint, pageCount, version } =
            JSON.parse(await this.adapter.read(path)) as Identity;
          const doc = { documentId, pdfPath, fingerprint, pageCount, version };
          if (
            (version !== 1 && version !== 2) ||
            pathFor(doc, this.folder) !== path ||
            typeof pdfPath !== "string"
          )
            continue;
          cached = { stamp, doc };
          this.headers.set(path, cached);
        } catch {
          continue;
        }
      }
      found.push(cached.doc);
    }
    return found;
  }
  /**
   * Documentos anotados indexados pelo `pdfPath` do sidecar. A auditoria de
   * referências usa o UUID e o total de páginas de cada um.
   */
  async documents() {
    const known = new Map<
      string,
      { documentId: string; pageCount: number | null }
    >();
    for (const { pdfPath, documentId, pageCount } of await this.all())
      known.set(pdfPath, { documentId, pageCount: pageCount ?? null });
    return known;
  }
  async identify(
    path: string,
    size: number,
    mtime: number,
    pageCount: number | null,
  ) {
    const stamp = size + "-" + mtime;
    let hash = this.fingerprints.get(path);
    if (!hash || hash.stamp !== stamp) {
      hash = { stamp, value: await pdfFingerprint(this.adapter, path, size) };
      this.fingerprints.set(path, hash);
    }
    const fingerprint = hash.value;
    const matches = (await this.all()).filter(
      (d) => d.pdfPath === path && d.fingerprint === fingerprint,
    );
    if (matches.length > 1)
      throw Error(
        "Há mais de um vínculo para este PDF. Confira os arquivos de tinta.",
      );
    if (matches.length) {
      const doc = matches[0];
      if (pageCount && doc.pageCount && pageCount !== doc.pageCount)
        throw Error("A paginação do PDF mudou. Tinta preservada.");
      return { ...doc };
    }
    // Dois aparelhos podem anotar a mesma cópia antes da primeira sincronização.
    // Um UUID v8 estável combina caminho inicial e impressão digital.
    let documentId: string;
    let index = 0;
    // Uma cópia nova no caminho antigo não deve herdar o UUID de um livro movido.
    while (true) {
      const seed =
        index === 0 ? [path, fingerprint] : [path, fingerprint, index];
      const bytes = sha256(
        new TextEncoder().encode(JSON.stringify(seed)),
      ).slice(0, 16);
      bytes[6] = (bytes[6] & 15) | 128;
      bytes[8] = (bytes[8] & 63) | 128;
      documentId = formatId(bytesToHex(bytes));
      const candidate = pathFor({ documentId }, this.folder);
      if (!(await this.adapter.exists(candidate))) break;
      const existing = JSON.parse(
        await this.adapter.read(candidate),
      ) as Identity;
      if (existing.pdfPath === path || existing.documentId !== documentId)
        throw Error("Vínculo incompatível. Confira o arquivo de tinta.");
      index++;
    }
    return {
      version: 1 as const,
      documentId,
      pdfPath: path,
      fingerprint,
      pageCount,
    };
  }
  async moved(oldPath: string, path: string) {
    const docs = (await this.all()).filter(
      (d) => d.pdfPath === oldPath || d.pdfPath.startsWith(oldPath + "/"),
    );
    for (const doc of docs) {
      const target = path + doc.pdfPath.slice(oldPath.length);
      const sidecar = pathFor(doc, this.folder);
      await this.adapter.process(sidecar, (raw) => {
        const current = JSON.parse(raw) as Identity;
        if (
          current.pdfPath !== doc.pdfPath ||
          current.documentId !== doc.documentId
        )
          throw Error("Vínculo alterado durante a movimentação.");
        return raw.replace(
          /"pdfPath"\s*:\s*"(?:[^"\\]|\\.)*"/,
          () => '"pdfPath": ' + JSON.stringify(target),
        );
      });
      this.headers.delete(sidecar);
    }
    this.fingerprints.delete(oldPath);
  }
}
