import type { DataAdapter } from "obsidian";
import { type Stroke, validStroke } from "./ink";
import {
  checkItem,
  createEntry,
  idOf,
  decode,
  decodeDocument,
  requiredVersion,
  type Identity,
  encode,
  merge,
  newId,
  type Item,
  type Records,
} from "./document";
import { pathFor } from "./catalog";
import { defaultFolder } from "./settings";
import { ensureFolder } from "./ink-folder";
import { defaultVault, localPrefix } from "./local-keys";

/** Lê, mescla e grava o arquivo de tinta de um PDF, com um diário local. */
export class SidecarStore {
  private records: Records = new Map();
  private pending: Records = new Map();
  private timer?: ReturnType<typeof setTimeout>;
  private queue: Promise<void> = Promise.resolve();
  readonly device: string;
  readonly path: string;
  private journal: string;
  private version: Identity["version"];
  /**
   * Avisado após cada gravação confirmada, com o estado mesclado do disco.
   * A sessão usa o aviso para mostrar edições de post-its vindas do outro
   * aparelho sem reabrir o PDF.
   */
  onCommitted?: (records: Records) => void;

  constructor(
    private adapter: DataAdapter,
    private notify: (text: string) => void,
    private local: Storage,
    readonly identity: Identity,
    /** Nome do cofre, para separar as chaves locais de cada cofre. */
    vault = defaultVault,
    /**
     * Pasta dos sidecars e espera, em milissegundos, entre o último traço e
     * a gravação no cofre. O diário local cobre esse intervalo.
     */
    private options: { folder?: string; saveDelay?: number } = {},
  ) {
    this.path = pathFor(identity, this.folder);
    this.version = identity.version;
    const prefix = localPrefix(vault) + identity.documentId + ":";
    this.journal = prefix + "pending:";
    this.device = local.getItem(prefix + "device") || newId();
    local.setItem(prefix + "device", this.device);
  }

  // Uma operação de disco por vez, inclusive ao sair e voltar rapidamente.
  private serialize<T>(work: () => Promise<T>) {
    const result = this.queue.then(work);
    this.queue = result.then(
      () => {},
      () => {},
    );
    return result;
  }

  private get folder() {
    return this.options.folder ?? defaultFolder;
  }

  private async read() {
    if (!(await this.adapter.exists(this.path))) return new Map<string, Item>();
    const doc = decodeDocument(
      await this.adapter.read(this.path),
      this.identity,
    );
    this.version = doc.version;
    return doc.entries;
  }
  private async commit(additions: Item[]) {
    await ensureFolder(this.adapter, this.folder);
    let expected = merge(this.records.values(), additions);
    let serialized: string | undefined;
    const version = requiredVersion(expected, this.version);
    let original: string | undefined;
    const combine = (raw: string) => {
      const disk = decodeDocument(raw, this.identity);
      if (version === 2 && disk.version === 1 && raw !== original)
        throw Error("O arquivo mudou durante a migração. Reabra o PDF.");
      expected = merge(expected.values(), disk.entries.values());
      serialized = encode(expected, {
        ...this.identity,
        version: disk.version === 2 ? 2 : version,
      });
      if (original !== undefined) decode(serialized, this.identity);
      return serialized;
    };
    if (await this.adapter.exists(this.path)) {
      // O callback de process é síncrono. Conferir que os bytes protegidos
      // pelo backup ainda são os mesmos antes de substituir a versão antiga.
      if (version === 2 && this.version === 1) {
        const raw = await this.adapter.read(this.path);
        if (decodeDocument(raw, this.identity).version === 1) {
          const backup = this.path + "." + newId() + ".v1.backup";
          await this.adapter.write(backup, raw);
          if ((await this.adapter.read(backup)) !== raw)
            throw Error("Backup v1 incompleto. Migração suspensa.");
          original = raw;
        }
      }
      await this.adapter.process(this.path, combine);
    } else {
      // Publicar a primeira versão somente depois de validar o arquivo temporário.
      const tmp = this.path + "." + newId() + ".tmp";
      serialized = encode(expected, { ...this.identity, version });
      await this.adapter.write(tmp, serialized);
      if ((await this.adapter.read(tmp)) !== serialized)
        throw Error("Gravação temporária incompleta.");
      if (await this.adapter.exists(this.path))
        throw Error("Arquivo criado por outro dispositivo. Reabra o PDF.");
      await this.adapter.rename(tmp, this.path);
    }
    const actual = await this.adapter.read(this.path);
    if (actual !== serialized)
      throw Error("O arquivo mudou durante o salvamento. Reabra o PDF.");
    const committed = decodeDocument(actual, this.identity);
    this.records = committed.entries;
    this.version = committed.version;
    this.onCommitted?.(this.records);
  }

  open() {
    return this.serialize(async () => {
      this.records = merge(this.records.values(), (await this.read()).values());
      for (let i = 0; i < this.local.length; i++) {
        const key = this.local.key(i);
        if (!key?.startsWith(this.journal)) continue;
        const entry = JSON.parse(this.local.getItem(key)!) as Item;
        checkItem(entry, this.identity);
        if (key !== this.journal + idOf(entry))
          throw Error("Identificador inválido no diário.");
        this.pending.set(idOf(entry), entry);
      }
      if (this.pending.size) {
        const batch = [...this.pending.values()];
        await this.commit(batch);
        this.confirm(batch);
      }
      return [...this.records.values()].filter((s) => !s.deletedAt);
    });
  }

  private confirm(batch: Item[]) {
    for (const entry of batch) {
      const id = idOf(entry);
      if (this.pending.get(id) !== entry) continue;
      this.local.removeItem(this.journal + id);
      this.pending.delete(id);
    }
  }
  entries() {
    return [...this.records.values()];
  }
  get count() {
    return this.pending.size;
  }
  add(stroke: Stroke) {
    if (!validStroke(stroke)) throw Error("Traço inválido.");
    const entry = createEntry(stroke, this.device);
    return this.change([entry]);
  }
  change(entries: Item[]) {
    for (const entry of entries) checkItem(entry, this.identity);
    for (const entry of entries) this.pending.set(idOf(entry), entry);
    clearTimeout(this.timer);
    try {
      // Só o diário fica no aparelho. Nenhum arquivo do cofre é criado por traço.
      for (const entry of entries)
        this.local.setItem(this.journal + idOf(entry), JSON.stringify(entry));
    } catch {
      this.notify("Diário local indisponível. Gravando imediatamente.");
      return this.flush();
    }
    this.timer = setTimeout(
      () =>
        void this.flush().catch((error) =>
          this.notify(
            "Falha ao consolidar. Diário preservado. " + String(error),
          ),
        ),
      this.options.saveDelay ?? 1500,
    );
    return Promise.resolve();
  }
  flush() {
    clearTimeout(this.timer);
    return this.serialize(async () => {
      const batch = [...this.pending.values()];
      if (!batch.length) return;
      await this.commit(batch);
      this.confirm(batch);
    });
  }
}
