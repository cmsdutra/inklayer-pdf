// @vitest-environment jsdom
import { SidecarStore, decode, encode, sidecar } from "./sample";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import { createEntry, merge } from "../src/document";
import { fakeVault } from "./vault";
import type { Stroke } from "../src/ink";

const line: Stroke = {
  page: 2,
  points: [
    [0.1, 0.2, 0.43],
    [0.4, 0.3, 0.1],
  ],
};
function setup() {
  const { adapter, files } = fakeVault();
  const notify = vi.fn();
  return { adapter, files, notify, store: new SidecarStore(adapter, notify) };
}
beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("aplica o intervalo de 1,5 s a partir do último traço", async () => {
  const { files, store } = setup();
  await store.open();
  await store.add(line);
  await vi.advanceTimersByTimeAsync(1000);
  await store.add(line);
  await vi.advanceTimersByTimeAsync(1499);
  expect(files.size).toBe(0);
  await vi.advanceTimersByTimeAsync(1);
  expect(files.size).toBe(1);
  expect(decode(files.get(sidecar)!).size).toBe(2);
  expect(store.count).toBe(0);
});
it("recupera o diário após interrupção e não duplica uma gravação já publicada", async () => {
  const { files, store, adapter, notify } = setup();
  await store.open();
  await store.add(line);
  vi.clearAllTimers();
  const restarted = new SidecarStore(adapter, notify);
  expect(await restarted.open()).toHaveLength(1);
  await store.flush();
  expect(decode(files.get(sidecar)!).size).toBe(1);
});
it("não sobrescreve um conflito de sincronização e recupera pendências após correção", async () => {
  const { files, store } = setup();
  await store.open();
  await store.add(line);
  files.set(sidecar, "<<<<<<< HEAD");
  await expect(store.flush()).rejects.toThrow();
  expect(store.count).toBe(1);
  expect(files.get(sidecar)).toBe("<<<<<<< HEAD");
  files.set(sidecar, encode(merge([createEntry(line, "pc")])));
  await store.flush();
  expect(decode(files.get(sidecar)!).size).toBe(2);
});
it("preserva um traço criado durante a gravação de outro", async () => {
  const { files, store, adapter } = setup();
  await store.open();
  await store.add(line);
  const write = adapter.write;
  adapter.write = async (path, data) => {
    await store.add(line);
    await write(path, data);
  };
  await store.flush();
  expect(store.count).toBe(1);
  await store.flush();
  expect(decode(files.get(sidecar)!).size).toBe(2);
});
it("combina alterações de dois aparelhos de forma determinística", () => {
  const a = createEntry(line, "pc"),
    b = createEntry(line, "tablet");
  const removed = { ...a, deletedAt: a.updatedAt, deviceId: "tablet" };
  const restored = { ...a, revision: 2 };
  expect(encode(merge([a, b], [removed]))).toBe(
    encode(merge([removed], [b, a])),
  );
  expect(merge([a], [removed]).get(a.strokeId)).toEqual(removed);
  expect(merge([restored], [removed]).get(a.strokeId)).toEqual(restored);
  expect(() => merge([a], [{ ...a, width: 0.4 }])).toThrow("Conflito");
});
