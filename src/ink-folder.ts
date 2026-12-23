import type { DataAdapter } from "obsidian";

/**
 * Mudança da pasta de tinta.
 *
 * Ao trocar a pasta nas configurações, os arquivos de anotações já existentes
 * acompanham a escolha. Sem isso, o catálogo procuraria os documentos na
 * pasta nova, não acharia nada e começaria sidecars vazios, separando a tinta
 * antiga da nova.
 *
 * Regras, pensadas para cofres sincronizados:
 * - só arquivos do InkLayer mudam de lugar: `*.ink.json` e as cópias de
 *   segurança `*.backup` geradas pelas migrações. Temporários `.tmp` de uma
 *   gravação interrompida ficam para trás;
 * - nada é movido se algum destino já existir. Um conflito costuma indicar
 *   que outro aparelho já levou os arquivos ou que a pasta nova pertence a
 *   outro uso; nos dois casos, a decisão é do usuário;
 * - a pasta antiga não é apagada, porque pode conter arquivos do usuário.
 */

/** Arquivos que pertencem ao InkLayer dentro da pasta de tinta. */
export function isInkFile(name: string) {
  return name.endsWith(".ink.json") || name.endsWith(".backup");
}

export type FolderMove =
  { moved: number } | { conflict: string[] } | { error: string; moved: number };

/** Cria cada nível de `folder`, como `mkdir -p`. */
export async function ensureFolder(adapter: DataAdapter, folder: string) {
  const parts = folder.split("/");
  for (let i = 1; i <= parts.length; i++) {
    const dir = parts.slice(0, i).join("/");
    if (!(await adapter.exists(dir))) await adapter.mkdir(dir);
  }
}

/**
 * Move os arquivos de tinta de `from` para `to`. Os dois caminhos já devem
 * estar normalizados (ver `normalizeFolder`). Só olha os arquivos diretamente
 * dentro de `from`; subpastas não fazem parte do formato.
 */
export async function moveInkFolder(
  adapter: DataAdapter,
  from: string,
  to: string,
): Promise<FolderMove> {
  if (from === to) return { moved: 0 };
  if (!(await adapter.exists(from))) return { moved: 0 };
  const files = (await adapter.list(from)).files.filter((path) => {
    const name = path.slice(path.lastIndexOf("/") + 1);
    // `list` devolve caminhos completos; conferir que o arquivo está mesmo
    // no primeiro nível de `from`.
    return path === from + "/" + name && isInkFile(name);
  });
  const plan = files.map((path) => ({
    source: path,
    target: to + "/" + path.slice(from.length + 1),
  }));
  const taken: string[] = [];
  for (const { target } of plan)
    if (await adapter.exists(target)) taken.push(target);
  if (taken.length) return { conflict: taken };
  let moved = 0;
  try {
    await ensureFolder(adapter, to);
    for (const { source, target } of plan) {
      await adapter.rename(source, target);
      moved++;
    }
    return { moved };
  } catch (error) {
    // Parte dos arquivos pode ter chegado antes da falha. Quem chama decide
    // a pasta a manter e avisa o usuário para conferir as duas.
    return { error: String(error), moved };
  }
}
