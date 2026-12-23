/**
 * Post-its em texto plano.
 *
 * Este módulo não toca no DOM nem no disco. Ele define o registro de uma nota,
 * valida os dados lidos do `.ink.json`, cria novas versões a cada edição local
 * e mescla versões vindas de outro aparelho.
 *
 * Premissas:
 * - Cada nota pertence a uma página e guarda a âncora em coordenadas
 *   normalizadas [x, y], como os traços. Assim ela acompanha o zoom.
 * - O vínculo `highlightId` é apenas uma referência. Apagar o grifo não apaga
 *   a nota, que continua visível na própria âncora.
 * - Abrir ou recolher uma nota é estado de interface e nunca gera gravação.
 *
 * Por que um relógio por aparelho (`clock`)? A revisão única dos traços não
 * distingue "editei depois de ver a sua versão" de "editamos ao mesmo tempo".
 * Para traços isso basta, mas uma nota perderia texto. O relógio conta as
 * edições de cada aparelho. Se nenhum dos dois relógios contém o outro, as
 * edições foram concorrentes e os dois textos são preservados para revisão.
 */
import { newId } from "./document";

export type Anchor = [number, number];

export interface Note {
  noteId: string;
  page: number;
  /** Texto plano digitado, com quebras de linha. */
  text: string;
  anchor: Anchor;
  /** Grifo da mesma página que originou a nota, se houver. */
  highlightId?: string;
  /** Quantidade de edições conhecidas por aparelho. */
  clock: Record<string, number>;
  /** Soma do relógio. Mantida para leitura humana e ordenação simples. */
  revision: number;
  deviceId: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

/** Separador inserido quando duas edições concorrentes precisam de revisão. */
export const conflictMark = "\n\n——— Versão concorrente para revisar ———\n";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export function isNote(item: object): item is Note {
  return "noteId" in item;
}

function timestamp(value: unknown) {
  return (
    typeof value === "string" &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

function sum(clock: Record<string, number>) {
  return Object.values(clock).reduce((total, n) => total + n, 0);
}

/** Recusa notas malformadas antes de gravar ou depois de ler o arquivo. */
export function checkNote(note: Note, pageCount = Number.MAX_SAFE_INTEGER) {
  const clock = note.clock;
  const valid =
    typeof note.noteId === "string" &&
    uuid.test(note.noteId) &&
    Number.isSafeInteger(note.page) &&
    note.page > 0 &&
    note.page <= pageCount &&
    typeof note.text === "string" &&
    Array.isArray(note.anchor) &&
    note.anchor.length === 2 &&
    note.anchor.every((n) => Number.isFinite(n) && n >= 0 && n <= 1) &&
    (note.highlightId === undefined ||
      (typeof note.highlightId === "string" && uuid.test(note.highlightId))) &&
    !!clock &&
    typeof clock === "object" &&
    !Array.isArray(clock) &&
    Object.keys(clock).length > 0 &&
    Object.values(clock).every((n) => Number.isSafeInteger(n) && n > 0) &&
    note.revision === sum(clock) &&
    typeof note.deviceId === "string" &&
    !!note.deviceId &&
    timestamp(note.createdAt) &&
    timestamp(note.updatedAt) &&
    (note.deletedAt === null || timestamp(note.deletedAt));
  if (!valid) throw Error("Post-it inválido. O arquivo foi preservado.");
}

export function createNote(
  page: number,
  anchor: Anchor,
  text: string,
  deviceId: string,
  highlightId?: string,
  time = new Date().toISOString(),
  noteId = newId(),
): Note {
  return {
    noteId,
    page,
    text,
    anchor,
    ...(highlightId ? { highlightId } : {}),
    clock: { [deviceId]: 1 },
    revision: 1,
    deviceId,
    createdAt: time,
    updatedAt: time,
    deletedAt: null,
  };
}

/**
 * Cria a próxima versão local de uma nota. Toda edição, movimento ou
 * exclusão incrementa apenas a contagem deste aparelho.
 */
export function editNote(
  note: Note,
  deviceId: string,
  change: Partial<Pick<Note, "text" | "anchor">> & { deleted?: boolean },
  time = new Date().toISOString(),
): Note {
  const clock = { ...note.clock, [deviceId]: (note.clock[deviceId] ?? 0) + 1 };
  const { deleted, ...fields } = change;
  return {
    ...note,
    ...fields,
    clock,
    revision: sum(clock),
    deviceId,
    updatedAt: time,
    deletedAt: deleted === undefined ? note.deletedAt : deleted ? time : null,
  };
}

/** 1 se `a` contém todas as edições de `b`, -1 no inverso, 0 se iguais, NaN se concorrentes. */
export function compareClocks(
  a: Record<string, number>,
  b: Record<string, number>,
) {
  let ahead = false;
  let behind = false;
  for (const device of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[device] ?? 0;
    const y = b[device] ?? 0;
    if (x > y) ahead = true;
    if (x < y) behind = true;
  }
  if (ahead && behind) return NaN;
  return ahead ? 1 : behind ? -1 : 0;
}

function canonical(note: Note) {
  return JSON.stringify(note, Object.keys(note).sort());
}

/**
 * Mescla duas versões da mesma nota. O resultado não depende da ordem dos
 * argumentos, para que os dois aparelhos cheguem ao mesmo arquivo.
 *
 * Regras para edições concorrentes:
 * - Textos iguais: vale a versão mais recente, e a exclusão prevalece.
 * - Textos diferentes e uma das versões apagada: mantém a versão viva, pois
 *   apagar não deve descartar um texto que o outro aparelho acabou de editar.
 * - Textos diferentes e ambas vivas: junta os textos com `conflictMark`,
 *   o mais recente primeiro, para o usuário revisar.
 */
export function mergeNote(a: Note, b: Note): Note {
  if (a.page !== b.page) throw Error("Página divergente para " + a.noteId);
  const order = compareClocks(a.clock, b.clock);
  if (order > 0) return a;
  if (order < 0) return b;
  if (order === 0) {
    if (canonical(a) !== canonical(b))
      throw Error("Conflito no post-it " + a.noteId);
    return a;
  }
  const newer =
    a.updatedAt !== b.updatedAt
      ? a.updatedAt > b.updatedAt
      : a.deviceId > b.deviceId;
  const [winner, loser] = newer ? [a, b] : [b, a];
  const clock: Record<string, number> = {};
  for (const device of Object.keys({ ...a.clock, ...b.clock }).sort())
    clock[device] = Math.max(a.clock[device] ?? 0, b.clock[device] ?? 0);
  const joined = { clock, revision: sum(clock), updatedAt: winner.updatedAt };
  if (winner.text === loser.text) {
    const deleted = winner.deletedAt ?? loser.deletedAt;
    return { ...winner, ...joined, deletedAt: deleted };
  }
  if (winner.deletedAt && !loser.deletedAt) return { ...loser, ...joined };
  if (loser.deletedAt && !winner.deletedAt) return { ...winner, ...joined };
  return {
    ...winner,
    ...joined,
    text: winner.text + conflictMark + loser.text,
  };
}

/**
 * Conjunto de post-its do PDF aberto. Concentra as operações do usuário e
 * entrega ao gravador apenas versões completas, como o `Editor` faz com os
 * traços. Não há desfazer para notas: excluir é uma ação explícita do painel.
 */
export class NoteBoard {
  private notes = new Map<string, Note>();
  constructor(
    notes: Iterable<Note>,
    private device: string,
    private save: (notes: Note[]) => Promise<void>,
  ) {
    for (const note of notes) this.notes.set(note.noteId, note);
  }
  /** Notas visíveis, em ordem de página e posição vertical. */
  get active() {
    return [...this.notes.values()]
      .filter((note) => !note.deletedAt)
      .sort(
        (a, b) =>
          a.page - b.page ||
          a.anchor[1] - b.anchor[1] ||
          a.anchor[0] - b.anchor[0],
      );
  }
  get(id: string) {
    const note = this.notes.get(id);
    return note && !note.deletedAt ? note : undefined;
  }
  private commit(note: Note) {
    this.notes.set(note.noteId, note);
    return this.save([note]).then(() => note);
  }
  create(page: number, anchor: Anchor, text: string, highlightId?: string) {
    return this.commit(
      createNote(page, anchor, text, this.device, highlightId),
    );
  }
  /** Grava só quando algo mudou, para não criar revisões vazias. */
  update(id: string, change: Partial<Pick<Note, "text" | "anchor">>) {
    const note = this.get(id);
    if (!note) return Promise.resolve(undefined);
    const same =
      (change.text === undefined || change.text === note.text) &&
      (change.anchor === undefined ||
        (change.anchor[0] === note.anchor[0] &&
          change.anchor[1] === note.anchor[1]));
    if (same) return Promise.resolve(note);
    return this.commit(editNote(note, this.device, change));
  }
  remove(id: string) {
    const note = this.get(id);
    if (!note) return Promise.resolve(undefined);
    return this.commit(editNote(note, this.device, { deleted: true }));
  }
  /**
   * Incorpora versões gravadas no cofre, inclusive as do outro aparelho.
   * Retorna verdadeiro quando alguma nota mudou e a interface deve redesenhar.
   */
  absorb(items: Iterable<object>) {
    let changed = false;
    for (const item of items) {
      if (!isNote(item)) continue;
      const local = this.notes.get(item.noteId);
      const next = local ? mergeNote(local, item) : item;
      if (next !== local) {
        this.notes.set(next.noteId, next);
        changed = true;
      }
    }
    return changed;
  }
}
