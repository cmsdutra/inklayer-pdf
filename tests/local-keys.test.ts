import { SidecarStore, sample } from "./sample";
import { expect, it } from "vitest";
import { localPrefix } from "../src/local-keys";
import { metricsKey } from "../src/metrics";
import type { DataAdapter } from "obsidian";

function memory() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    keys: () => [...data.keys()],
  } as unknown as Storage & { keys: () => string[] };
}

it("mantém o formato das chaves já gravadas", () => {
  expect(localPrefix("Meu cofre")).toBe("inklayer-pdf:Meu cofre:");
  expect(metricsKey("Meu cofre", "abc")).toBe(
    "inklayer-pdf:Meu cofre:abc:metrics-v1",
  );
});

it("separa o aparelho de cada cofre no mesmo aplicativo", () => {
  const local = memory();
  const adapter = {} as DataAdapter;
  const a = new SidecarStore(adapter, () => {}, local, sample, "A");
  const b = new SidecarStore(adapter, () => {}, local, sample, "B");
  expect(a.device).not.toBe(b.device);
  expect(new SidecarStore(adapter, () => {}, local, sample, "A").device).toBe(
    a.device,
  );
  expect(local.keys()).toEqual([
    "inklayer-pdf:A:" + sample.documentId + ":device",
    "inklayer-pdf:B:" + sample.documentId + ":device",
  ]);
});
