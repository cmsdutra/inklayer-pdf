/**
 * Histórico de movimentações de PDFs e pastas feitas pelo Obsidian.
 *
 * A auditoria usa esse histórico para propor o novo caminho de um link que
 * ficou com o nome antigo. Ele fica no armazenamento local do aparelho,
 * separado por cofre, para sobreviver a uma atualização do plugin ou ao
 * fechamento do Obsidian.
 *
 * Premissas:
 * - O histórico é só uma evidência para propor reparos. Ele não entra no
 *   cofre nem nas notas, e cada aparelho conhece apenas as movimentações que
 *   viu. Movimentações vindas por sincronização são tratadas pela busca de
 *   PDFs com o mesmo nome.
 * - Guardar só as `limit` movimentações mais recentes mantém a leitura
 *   rápida e o armazenamento pequeno.
 */
import { localPrefix } from "./local-keys";

/** Quantidade máxima de movimentações guardadas por cofre. */
export const limit = 200;

export class MoveHistory {
  private key: string;
  readonly moves: [string, string][] = [];

  constructor(
    vault: string,
    private storage: Storage = localStorage,
  ) {
    this.key = localPrefix(vault) + "moves";
    try {
      const saved: unknown = JSON.parse(storage.getItem(this.key) ?? "[]");
      if (Array.isArray(saved))
        for (const item of saved)
          if (
            Array.isArray(item) &&
            item.length === 2 &&
            item.every((part) => typeof part === "string")
          )
            this.moves.push([item[0], item[1]]);
    } catch {
      // Um valor corrompido não deve impedir o plugin de carregar.
    }
  }

  /** Registra uma movimentação e descarta as mais antigas além do limite. */
  add(from: string, to: string) {
    if (from === to) return;
    this.moves.push([from, to]);
    if (this.moves.length > limit)
      this.moves.splice(0, this.moves.length - limit);
    try {
      this.storage.setItem(this.key, JSON.stringify(this.moves));
    } catch {
      // Sem espaço no armazenamento: o histórico vale até fechar o Obsidian.
    }
  }
}
