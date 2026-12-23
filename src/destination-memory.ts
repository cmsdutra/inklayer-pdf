/**
 * Memória da nota de destino de cada PDF.
 *
 * Guarda o caminho da última nota escolhida como destino de cada PDF. Ela é
 * atualizada em duas situações:
 * - quando o usuário escolhe ou remove a nota no menu;
 * - quando o PDF é aberto por um link de citação a partir de uma nota, que
 *   passa a ser a nota relacionada.
 *
 * Premissas:
 * - Lembrar não autoriza escolher outra nota. Ao reabrir o PDF, o destino só
 *   volta se aquela mesma nota estiver aberta em edição (`pickDestination`).
 * - A memória fica no armazenamento local do aparelho, separada por cofre.
 *   Ela não entra no cofre nem nas notas.
 * - Renomear ou mover o PDF, a nota ou uma pasta atualiza os caminhos
 *   guardados, para o vínculo continuar valendo.
 */
import { localPrefix } from "./local-keys";

/** Quantidade máxima de PDFs lembrados por cofre. */
export const limit = 200;

export class DestinationMemory {
  private key: string;
  /** Caminho do PDF → caminho da nota. A ordem de inserção indica a idade. */
  private links = new Map<string, string>();

  constructor(
    vault: string,
    private storage: Storage = localStorage,
  ) {
    this.key = localPrefix(vault) + "destinations";
    try {
      const saved: unknown = JSON.parse(storage.getItem(this.key) ?? "{}");
      if (saved && typeof saved === "object" && !Array.isArray(saved))
        for (const [pdf, note] of Object.entries(saved))
          if (typeof note === "string") this.links.set(pdf, note);
    } catch {
      // Um valor corrompido não deve impedir o plugin de carregar.
    }
  }

  get(pdf: string) {
    return this.links.get(pdf);
  }

  /** Lembra a nota do PDF ou, sem nota, esquece o vínculo. */
  set(pdf: string, note?: string) {
    if (this.links.get(pdf) === note) return;
    // Reinserir move o PDF para o fim, marcando-o como o mais recente.
    this.links.delete(pdf);
    if (note) this.links.set(pdf, note);
    while (this.links.size > limit)
      this.links.delete(this.links.keys().next().value!);
    this.save();
  }

  /** Atualiza PDFs e notas após renomear um arquivo ou uma pasta. */
  moved(oldPath: string, newPath: string) {
    const rename = (path: string) =>
      path === oldPath || path.startsWith(oldPath + "/")
        ? newPath + path.slice(oldPath.length)
        : path;
    let changed = false;
    const next = new Map<string, string>();
    for (const [pdf, note] of this.links) {
      const entry = [rename(pdf), rename(note)] as const;
      if (entry[0] !== pdf || entry[1] !== note) changed = true;
      next.set(...entry);
    }
    if (!changed) return;
    this.links = next;
    this.save();
  }

  private save() {
    try {
      this.storage.setItem(
        this.key,
        JSON.stringify(Object.fromEntries(this.links)),
      );
    } catch {
      // Sem espaço no armazenamento: a memória vale até fechar o Obsidian.
    }
  }
}
