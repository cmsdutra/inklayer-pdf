import type { DataAdapter } from "obsidian";

// Só os arquivos de anotações entram no mapa. O PDF é sempre somente leitura.
export function fakeVault() {
  const files = new Map<string, string>();
  const read = async (path: string) => {
    const data = files.get(path);
    if (data === undefined) throw Error("Arquivo ausente: " + path);
    return data;
  };
  const write = async (path: string, text: string) => {
    files.set(path, text);
  };
  const adapter = {
    readBinary: async () => new TextEncoder().encode("%PDF-1.4 exemplo").buffer,
    list: async () => ({ files: [...files.keys()] }),
    exists: async (path: string) =>
      files.has(path) ||
      [...files.keys()].some((k) => k.startsWith(path + "/")),
    stat: async (path: string) => ({ mtime: 1, size: files.get(path)?.length }),
    mkdir: async () => {},
    read,
    write,
    process: async (path: string, update: (s: string) => string) => {
      const result = update(await read(path));
      await write(path, result);
      return result;
    },
    rename: async (from: string, to: string) => {
      await write(to, await read(from));
      files.delete(from);
    },
    remove: async (path: string) => {
      files.delete(path);
    },
  } as unknown as DataAdapter;
  return { adapter, files };
}

// Armazenamento local de um segundo aparelho. Cada aparelho tem seu diário.
export function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    key: (i: number) => [...data.keys()][i] ?? null,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, String(v)),
    removeItem: (k: string) => void data.delete(k),
    clear: () => data.clear(),
  };
}
