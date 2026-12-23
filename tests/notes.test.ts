// @vitest-environment jsdom
import { SidecarStore, decode, encode, sidecar } from "./sample";
import { beforeEach, expect, it, vi } from "vitest";
import { createEntry, inkOf, merge, notesOf } from "../src/document";
import {
  NoteBoard,
  compareClocks,
  conflictMark,
  createNote,
  editNote,
  mergeNote,
  type Note,
} from "../src/notes";
import { fakeVault, memoryStorage } from "./vault";

beforeEach(() => localStorage.clear());

const t = (s: number) =>
  new Date(Date.UTC(2026, 11, 21, 12, 0, s)).toISOString();
const highlight = createEntry(
  {
    page: 2,
    points: [],
    text: "fluxo de caixa",
    rects: [[0.2, 0.3, 0.4, 0.05]],
    opacity: 0.35,
    color: "#ffde00",
  },
  "tablet",
);
const base = createNote(
  2,
  [0.6, 0.32],
  "Revisar\ncom calma: ação, opção",
  "tablet",
  highlight.strokeId,
  t(0),
);

it("compara relógios por aparelho", () => {
  expect(compareClocks({ a: 2 }, { a: 1 })).toBe(1);
  expect(compareClocks({ a: 1 }, { a: 1, b: 1 })).toBe(-1);
  expect(compareClocks({ a: 1 }, { a: 1 })).toBe(0);
  expect(compareClocks({ a: 2 }, { a: 1, b: 1 })).toBeNaN();
});

it("grava notas no mesmo arquivo e relê texto multilinha com acentos", () => {
  const raw = encode(merge([highlight, base]));
  const doc = JSON.parse(raw);
  expect(doc.version).toBe(2);
  expect(doc.pages[2].notes[base.noteId]).toMatchObject({
    text: "Revisar\ncom calma: ação, opção",
    anchor: [0.6, 0.32],
    highlightId: highlight.strokeId,
  });
  const restored = decode(raw);
  expect(notesOf(restored.values())).toEqual([base]);
  expect(inkOf(restored.values())).toEqual([highlight]);
  // A mesma entrada gera os mesmos bytes, mesmo com o relógio em outra ordem.
  const shuffled = { ...base, clock: { z: 1, a: 1 }, revision: 2 };
  const reversed = { ...base, clock: { a: 1, z: 1 }, revision: 2 };
  expect(encode(merge([shuffled]))).toBe(encode(merge([reversed])));
});

it("mantém o formato dos arquivos sem notas", () => {
  const raw = encode(merge([highlight]));
  expect(raw).not.toContain('"notes"');
});

it("rejeita notas em arquivo v1 e notas malformadas", () => {
  const pen = createEntry({ page: 1, points: [[0.1, 0.1, 0.5]] }, "pc");
  const raw = encode(merge([pen]));
  const v1 = JSON.parse(raw);
  v1.pages[1].notes = { [base.noteId]: { ...base, page: undefined } };
  expect(() => decode(JSON.stringify(v1))).toThrow();
  const bad = { ...base, anchor: [1.2, 0] as [number, number] };
  expect(() => encode(merge([bad]))).toThrow("Post-it inválido");
});

it("a edição posterior prevalece sem perder texto", () => {
  const edited = editNote(base, "pc", { text: "Nova leitura" }, t(5));
  expect(mergeNote(base, edited)).toBe(edited);
  expect(mergeNote(edited, base)).toBe(edited);
});

it("preserva edições concorrentes nos dois aparelhos", () => {
  const pc = editNote(base, "pc", { text: "Versão do computador" }, t(5));
  const tablet = editNote(base, "tablet", { text: "Versão do tablet" }, t(6));
  const a = mergeNote(pc, tablet);
  const b = mergeNote(tablet, pc);
  expect(a).toEqual(b);
  expect(a.text).toBe(
    "Versão do tablet" + conflictMark + "Versão do computador",
  );
  expect(a.clock).toEqual({ pc: 1, tablet: 2 });
  // O resultado contém as duas edições e encerra o conflito.
  expect(mergeNote(a, pc)).toBe(a);
  expect(mergeNote(tablet, a)).toBe(a);
});

it("exclusão concorrente não descarta texto editado no outro aparelho", () => {
  const deleted = editNote(base, "pc", { deleted: true }, t(9));
  const edited = editNote(base, "tablet", { text: "Ainda útil" }, t(5));
  const result = mergeNote(deleted, edited);
  expect(result.deletedAt).toBeNull();
  expect(result.text).toBe("Ainda útil");
  // Mover e apagar ao mesmo tempo mantém a exclusão, pois o texto é igual.
  const moved = editNote(base, "tablet", { anchor: [0.1, 0.1] }, t(5));
  expect(mergeNote(moved, deleted).deletedAt).toBe(t(9));
});

it("apagar o grifo mantém a nota vinculada", () => {
  const erased = {
    ...highlight,
    revision: 2,
    updatedAt: t(30),
    deletedAt: t(30),
  };
  const restored = decode(encode(merge([highlight, base], [erased])));
  expect(restored.get(base.noteId)).toEqual(base);
  expect(restored.get(highlight.strokeId)).toMatchObject({ deletedAt: t(30) });
});

it("só grava quando o conteúdo muda e cria nova versão ao mover ou excluir", async () => {
  const saved: Note[][] = [];
  const board = new NoteBoard([], "tablet", async (notes) => {
    saved.push(notes);
  });
  const note = await board.create(1, [0.5, 0.5], "a");
  await board.update(note.noteId, { text: "a" });
  expect(saved).toHaveLength(1);
  await board.update(note.noteId, { anchor: [0.2, 0.2] });
  expect(board.get(note.noteId)?.anchor).toEqual([0.2, 0.2]);
  await board.remove(note.noteId);
  expect(board.active).toHaveLength(0);
  expect(saved.map(([n]) => n.revision)).toEqual([1, 2, 3]);
});

it("edições concorrentes entre aparelhos chegam ao arquivo sem perda", async () => {
  const { adapter, files } = fakeVault();
  const tabletLocal = localStorage;
  const pcLocal = memoryStorage();
  const tablet = new SidecarStore(adapter, vi.fn(), tabletLocal);
  await tablet.open();
  await tablet.change([base]);
  await tablet.flush();

  // O computador recebe o arquivo pelo Git e edita em paralelo.
  const pc = new SidecarStore(adapter, vi.fn(), pcLocal);
  const [pcNote] = notesOf(await pc.open());
  const boardPc = new NoteBoard([pcNote], pc.device, (n) => pc.change(n));
  const boardTablet = new NoteBoard([base], tablet.device, (n) =>
    tablet.change(n),
  );
  await boardTablet.update(base.noteId, { text: "Tablet escreveu" });
  await boardPc.update(base.noteId, { text: "PC escreveu" });
  await tablet.flush();
  await pc.flush();

  const [final] = notesOf(decode(files.get(sidecar)!).values());
  expect(final.text).toContain("Tablet escreveu");
  expect(final.text).toContain("PC escreveu");
  expect(final.text).toContain(conflictMark.trim());

  // O tablet incorpora a versão mesclada e a próxima edição a substitui.
  const reopened = new SidecarStore(adapter, vi.fn(), tabletLocal);
  expect(boardTablet.absorb(await reopened.open())).toBe(true);
  expect(boardTablet.get(base.noteId)?.text).toBe(final.text);
  await boardTablet.update(base.noteId, { text: "Revisado" });
  await tablet.flush();
  expect(notesOf(decode(files.get(sidecar)!).values())[0].text).toBe(
    "Revisado",
  );
});

it("recupera do diário uma edição interrompida antes da consolidação", async () => {
  const { adapter, files } = fakeVault();
  const store = new SidecarStore(adapter, vi.fn());
  await store.open();
  const board = new NoteBoard([], store.device, (n) => store.change(n));
  const note = await board.create(3, [0.4, 0.4], "Rascunho interrompido");
  // O aplicativo fecha antes do intervalo de 1,5 s.
  expect(files.has(sidecar)).toBe(false);
  const reopened = new SidecarStore(adapter, vi.fn());
  const items = await reopened.open();
  expect(notesOf(items)).toEqual([note]);
  expect(files.get(sidecar)).toContain("Rascunho interrompido");
  // Nenhum arquivo por anotação: só o sidecar e nada além dele.
  expect([...files.keys()]).toEqual([sidecar]);
});
