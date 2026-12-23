import { filePath } from "./sample";
import { fakeVault } from "./vault";
// @vitest-environment jsdom
import { expect, it, vi, afterEach } from "vitest";
import type { App, PluginManifest } from "obsidian";
import InkLayer from "../src/main";
import { Metrics } from "../src/metrics";
import { setPalette } from "../src/palette";
import { defaultSettings } from "../src/settings";

/** Chave das medições do único documento aberto no teste. */
const metricsSaved = () =>
  Object.keys(localStorage).find((key) => key.endsWith(":metrics-v1"));

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.body.replaceChildren();
});

it("reabre o PDF após trocar de aba durante a gravação sem duplicar a barra", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 600, 800),
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const root = document.createElement("div");
  root.innerHTML = '<div class="page" data-page-number="1"></div>';
  document.body.appendChild(root);
  const view = {
    file: { path: filePath, stat: { size: 16, mtime: 1 } },
    contentEl: root,
    getViewType: () => "pdf",
    addAction: () => document.createElement("button"),
  };
  let active: typeof view | null = view;
  const events: Record<string, () => void> = {};
  const workspace = {
    getLeavesOfType: () => [],
    getActiveViewOfType: () => active,
    on: (name: string, callback: () => void) => (events[name] = callback),
    onLayoutReady: (callback: () => void) => callback(),
  };
  const { files, adapter } = fakeVault();
  let finish!: () => void;
  const wait = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const write = adapter.write;
  adapter.write = async (path, data) => {
    await wait;
    await write(path, data);
  };
  // Uma nota cita a página 1 do PDF: o marcador de backlink aparece nela.
  const note = { path: "Revisão.md" };
  const metadataCache = {
    on: vi.fn(),
    resolvedLinks: { "Revisão.md": { [filePath]: 1 } },
    getFileCache: () => ({
      links: [
        {
          link: filePath + "#page=1",
          position: { start: { line: 4 } },
          displayText: "p. 1",
        },
      ],
    }),
    getFirstLinkpathDest: (linkpath: string) =>
      linkpath === filePath ? { path: filePath } : null,
  };
  const app = {
    workspace,
    metadataCache,
    vault: {
      getName: () => "Cofre de teste",
      adapter,
      on: vi.fn(),
      getFileByPath: (path: string) => (path === note.path ? note : null),
    },
  } as unknown as App;
  const plugin = new InkLayer(app, {} as PluginManifest);
  try {
    plugin.onload();
    await vi.waitFor(() =>
      expect(root.querySelector(".inklayer-tools")).toBeTruthy(),
    );
    root.querySelector<HTMLButtonElement>(".inklayer-trigger")!.click();
    root.querySelectorAll<HTMLButtonElement>(".inklayer-mode")[1].click();
    const input = root.querySelector<HTMLElement>(".inklayer-input")!;
    input.setPointerCapture = vi.fn();
    for (const type of ["pointerdown", "pointerup"]) {
      const e = new MouseEvent(type, { clientX: 50, clientY: 60 });
      Object.assign(e, { pointerType: "pen", pointerId: 1, pressure: 0.43 });
      input.dispatchEvent(e);
    }
    active = null;
    events["active-leaf-change"]();
    expect(root.querySelector(".inklayer-tools")).toBeNull();
    expect(Metrics.restore(metricsSaved()).pressure).toBe(0.43);
    active = view;
    events["active-leaf-change"]();
    events["file-open"]();
    finish();
    await vi.waitFor(() => expect(root.textContent).toContain("1 traço"));
    expect(root.textContent).toContain("pressão máx. 0.43");
    expect(root.textContent).toContain("Escrita fixa");
    expect(root.querySelectorAll(".inklayer-tools")).toHaveLength(1);
    expect(files.size).toBe(1);
    const marker = root.querySelector(".inklayer-backlink-marker");
    expect(marker?.textContent).toBe("1");
  } finally {
    plugin.onunload();
  }
  expect(root.querySelector(".inklayer-input")).toBeNull();
  expect(root.querySelector(".inklayer-backlinks")).toBeNull();
});

it("usa a pasta de data.json e leva a tinta ao mudar a pasta", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 600, 800),
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const root = document.createElement("div");
  root.innerHTML = '<div class="page" data-page-number="1"></div>';
  document.body.appendChild(root);
  const view = {
    file: { path: filePath, stat: { size: 16, mtime: 1 } },
    contentEl: root,
    getViewType: () => "pdf",
    addAction: () => document.createElement("button"),
  };
  const { files, adapter } = fakeVault();
  const app = {
    workspace: {
      getLeavesOfType: () => [],
      getActiveViewOfType: () => view,
      on: vi.fn(),
      onLayoutReady: (callback: () => void) => callback(),
    },
    metadataCache: { on: vi.fn(), resolvedLinks: {} },
    vault: {
      getName: () => "Cofre de teste",
      configDir: ".obsidian",
      adapter,
      on: vi.fn(),
      getFileByPath: () => null,
    },
  } as unknown as App;
  const plugin = new InkLayer(app, {} as PluginManifest);
  const saved: unknown[] = [];
  plugin.loadData = async () => ({ folder: "Tinta", saveDelay: 500 });
  plugin.saveData = async (data: unknown) => void saved.push(data);
  try {
    await plugin.onload();
    await vi.waitFor(() =>
      expect(root.querySelector(".inklayer-tools")).toBeTruthy(),
    );
    root.querySelector<HTMLButtonElement>(".inklayer-trigger")!.click();
    root.querySelectorAll<HTMLButtonElement>(".inklayer-mode")[1].click();
    const input = root.querySelector<HTMLElement>(".inklayer-input")!;
    input.setPointerCapture = vi.fn();
    for (const type of ["pointerdown", "pointerup"]) {
      const e = new MouseEvent(type, { clientX: 50, clientY: 60 });
      Object.assign(e, { pointerType: "pen", pointerId: 1, pressure: 0.5 });
      input.dispatchEvent(e);
    }
    await vi.waitFor(() => expect([...files.keys()]).toHaveLength(1));
    const name = [...files.keys()][0];
    expect(name.startsWith("Tinta/")).toBe(true);

    expect(await plugin.changeFolder("../fora")).toBe(false);
    expect(await plugin.changeFolder(" InkLayer/ink/ ")).toBe(true);
    expect([...files.keys()]).toEqual([
      "InkLayer/ink/" + name.slice("Tinta/".length),
    ]);
    expect(saved[saved.length - 1]).toMatchObject({ folder: "InkLayer/ink" });
    await vi.waitFor(() => expect(root.textContent).toContain("1 traço"));

    // Paleta nova vale ao reabrir as ferramentas, sem reiniciar.
    await plugin.updateSettings({
      palette: [{ name: "Roxo", color: "#7a4fd0" }],
    });
    await vi.waitFor(() =>
      expect(root.querySelector('[aria-label="Roxo"]')).toBeTruthy(),
    );
    expect(root.querySelector('[aria-label="Azul"]')).toBeNull();
    expect(saved[saved.length - 1]).toMatchObject({ folder: "InkLayer/ink" });
  } finally {
    plugin.onunload();
    setPalette(defaultSettings().palette);
  }
});
