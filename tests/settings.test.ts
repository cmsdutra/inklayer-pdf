import { SidecarStore, sample } from "./sample";
import { it, expect } from "vitest";
import {
  defaultSettings,
  normalizeColor,
  normalizeFolder,
  normalizePalette,
  normalizeSettings,
  normalizeTemplates,
} from "../src/settings";
import { colorName, palette, setPalette } from "../src/palette";
import { fakeVault } from "./vault";
import { moveInkFolder } from "../src/ink-folder";
import { pathFor } from "../src/catalog";
import { memoryStorage } from "./vault";

it("completa data.json ausente, parcial ou inválido com o padrão", () => {
  expect(normalizeSettings(null)).toEqual(defaultSettings());
  expect(normalizeSettings("lixo")).toEqual(defaultSettings());
  const partial = normalizeSettings({ saveDelay: 3000, extra: 1 });
  expect(partial).toEqual({ ...defaultSettings(), saveDelay: 3000 });
  const broken = normalizeSettings({
    folder: "../fora",
    palette: [{ name: 3, color: "azul" }],
    saveDelay: "rápido",
    autoSwitch: "sim",
  });
  expect(broken).toEqual(defaultSettings());
});

it("limita os tempos aos intervalos aceitos e arredonda", () => {
  const s = normalizeSettings({ saveDelay: 50 });
  expect(s.saveDelay).toBe(500);
  expect(normalizeSettings({ saveDelay: 2500.4 }).saveDelay).toBe(2500);
});

it("normaliza a pasta de tinta e recusa caminhos inseguros", () => {
  expect(normalizeFolder(" /InkLayer//ink/ ")).toBe("InkLayer/ink");
  expect(normalizeFolder("InkLayer\\ink")).toBe("InkLayer/ink");
  expect(normalizeFolder(".__lib/ink")).toBe(".__lib/ink");
  for (const bad of ["", "  /  ", "../ink", "a/./b", "a:b", "x?", 3])
    expect(normalizeFolder(bad)).toBeUndefined();
  expect(normalizeFolder(".obsidian/ink")).toBeUndefined();
  expect(normalizeFolder(".config/ink", ".config")).toBeUndefined();
  expect(normalizeFolder(".obsidian/ink", ".config")).toBe(".obsidian/ink");
});

it("valida cores e descarta repetições da paleta", () => {
  expect(normalizeColor("#ABC")).toBe("#aabbcc");
  expect(normalizeColor(" #12AbEf ")).toBe("#12abef");
  expect(normalizeColor("#12345")).toBeUndefined();
  expect(
    normalizePalette([
      { name: " Roxo ", color: "#7A4FD0" },
      { name: "Repetida", color: "#7a4fd0" },
      { name: "", color: "#000" },
      { color: "inválida" },
    ]),
  ).toEqual([
    { name: "Roxo", color: "#7a4fd0" },
    { name: "#000000", color: "#000000" },
  ]);
  expect(normalizePalette([])).toEqual(defaultSettings().palette);
  const many = Array.from({ length: 20 }, (_, i) => ({
    name: "c" + i,
    color: "#0000" + String(i).padStart(2, "0"),
  }));
  expect(normalizePalette(many)).toHaveLength(10);
});

it("dá nome às cores da paleta ativa e mantém o código das removidas", () => {
  try {
    setPalette([{ name: "Roxo", color: "#7a4fd0" }]);
    expect(palette()).toHaveLength(1);
    expect(colorName("#7A4FD0")).toBe("Roxo");
    // Grifos antigos com a cor padrão continuam com nome legível.
    expect(colorName("#ffde00")).toBe("Amarelo");
    expect(colorName("#123456")).toBe("#123456");
  } finally {
    setPalette(defaultSettings().palette);
  }
});

it("move os arquivos de tinta para a nova pasta sem tocar nos demais", async () => {
  const { adapter, files } = fakeVault();
  files.set(".__lib/ink/a.ink.json", "A");
  files.set(".__lib/ink/b.ink.json", "B");
  files.set(".__lib/ink/a.v1.backup", "C");
  files.set(".__lib/ink/c.ink.json.1.tmp", "parcial");
  files.set(".__lib/ink/sub/d.ink.json", "D");
  files.set(".__lib/outro.md", "nota");
  expect(await moveInkFolder(adapter, ".__lib/ink", "InkLayer/ink")).toEqual({
    moved: 3,
  });
  expect(files.get("InkLayer/ink/a.ink.json")).toBe("A");
  expect(files.get("InkLayer/ink/b.ink.json")).toBe("B");
  expect(files.get("InkLayer/ink/a.v1.backup")).toBe("C");
  expect(files.has(".__lib/ink/a.ink.json")).toBe(false);
  expect(files.get(".__lib/ink/c.ink.json.1.tmp")).toBe("parcial");
  expect(files.get(".__lib/ink/sub/d.ink.json")).toBe("D");
  expect(files.get(".__lib/outro.md")).toBe("nota");
});

it("não move nada se a pasta nova já tiver um arquivo com o mesmo nome", async () => {
  const { adapter, files } = fakeVault();
  files.set("old/a.ink.json", "A");
  files.set("old/b.ink.json", "B");
  files.set("new/b.ink.json", "outro aparelho");
  expect(await moveInkFolder(adapter, "old", "new")).toEqual({
    conflict: ["new/b.ink.json"],
  });
  expect(files.get("old/a.ink.json")).toBe("A");
  expect(files.get("new/b.ink.json")).toBe("outro aparelho");
  expect(await moveInkFolder(adapter, "vazia", "new")).toEqual({ moved: 0 });
});

it("informa quantos arquivos chegaram quando a mudança falha no meio", async () => {
  const { adapter, files } = fakeVault();
  files.set("old/a.ink.json", "A");
  files.set("old/b.ink.json", "B");
  const rename = adapter.rename;
  adapter.rename = async (from, to) => {
    if (from.endsWith("b.ink.json")) throw Error("disco cheio");
    await rename(from, to);
  };
  const result = await moveInkFolder(adapter, "old", "new");
  expect(result).toEqual({ error: "Error: disco cheio", moved: 1 });
});

it("grava na pasta e com a espera escolhidas", async () => {
  const { adapter, files } = fakeVault();
  const created: string[] = [];
  const mkdir = adapter.mkdir;
  adapter.mkdir = async (path) => {
    created.push(path);
    await mkdir(path);
  };
  const store = new SidecarStore(
    adapter,
    () => {},
    memoryStorage(),
    sample,
    "Cofre",
    { folder: "InkLayer/ink", saveDelay: 4000 },
  );
  expect(store.path).toBe(pathFor(sample, "InkLayer/ink"));
  await store.open();
  const timers: number[] = [];
  const original = globalThis.setTimeout;
  globalThis.setTimeout = ((fn: () => void, ms: number) => {
    timers.push(ms);
    return original(fn, 0);
  }) as typeof setTimeout;
  try {
    await store.add({
      page: 1,
      points: [
        [0.1, 0.1, 0.5],
        [0.2, 0.2, 0.5],
      ],
      color: "#2255d5",
      width: 0.0015,
    });
  } finally {
    globalThis.setTimeout = original;
  }
  expect(timers).toContain(4000);
  await store.flush();
  expect(created).toEqual(["InkLayer", "InkLayer/ink"]);
  expect(files.has("InkLayer/ink/" + sample.documentId + ".ink.json")).toBe(
    true,
  );
});

it("valida os modelos da exportação campo a campo", () => {
  const base = defaultSettings().templates;
  expect(normalizeTemplates(undefined)).toEqual(base);
  expect(
    normalizeTemplates({
      highlight: "> {{text}}\r\n> {{link}}",
      bare: "   ",
      comment: "x".repeat(2001),
    }),
  ).toEqual({
    highlight: "> {{text}}\n> {{link}}",
    bare: base.bare,
    comment: base.comment,
  });
  expect(
    normalizeSettings({ templates: { bare: "- {{link}}" } }).templates,
  ).toEqual({ ...base, bare: "- {{link}}" });
});
