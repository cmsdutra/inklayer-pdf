import type { DataAdapter } from "obsidian";
import { pathFor } from "../src/catalog";
import * as document from "../src/document";
import { SidecarStore as Store } from "../src/store";

/**
 * Documento fictício comum aos testes. As funções abaixo repetem as de `src`
 * com esta identidade como padrão, para cada teste citar só o que varia.
 */
export const filePath = "Exemplos/Exemplo.pdf";
export const sample: document.Identity = {
  version: 1,
  documentId: "541d8b7f-b2b9-4af2-bbab-41d6dd7713e7",
  pdfPath: filePath,
  pageCount: 6,
  fingerprint: "sha256-64kb:" + "0".repeat(64) + ":size:4339",
};
export const sidecar = pathFor(sample);
export const decode = (raw: string, identity = sample) =>
  document.decode(raw, identity);
export const encode = (records: document.Records, identity = sample) =>
  document.encode(records, identity);

export class SidecarStore extends Store {
  constructor(
    adapter: DataAdapter,
    notify: (text: string) => void,
    local: Storage = localStorage,
    identity = sample,
    ...rest: [vault?: string, options?: { folder?: string; saveDelay?: number }]
  ) {
    super(adapter, notify, local, identity, ...rest);
  }
}
