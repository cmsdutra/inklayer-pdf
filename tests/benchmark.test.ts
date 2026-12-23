// @vitest-environment jsdom
import { it, expect, vi, afterEach } from "vitest";
import {
  buildReport,
  reportName,
  summarize,
  zoomKey,
  type BenchmarkInput,
} from "../src/benchmark";
import { Metrics } from "../src/metrics";
import { Editor } from "../src/editor";
import { Session } from "../src/session";
import { DocumentState } from "../src/metrics";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.body.replaceChildren();
});

it("resume amostras com mediana e p95 pelo posto mais próximo", () => {
  const values = Array.from({ length: 100 }, (_, i) => i + 1);
  expect(summarize(values)).toEqual({
    count: 100,
    median: 50,
    p95: 95,
    max: 100,
  });
  expect(summarize([NaN, 3])).toEqual({ count: 1, median: 3, p95: 3, max: 3 });
  expect(summarize([]).median).toBeNull();
});

it("converte o fator de escala do PDF.js em zoom e usa a largura como reserva", () => {
  expect(zoomKey(96 / 72, 816)).toBe("100%");
  expect(zoomKey(0.5 * (96 / 72), 408)).toBe("50%");
  expect(zoomKey(2.5 * (96 / 72), 2040)).toBe("250%");
  expect(zoomKey(NaN, 815.6)).toBe("página com 816 px CSS");
});

it("gera nomes de arquivo ordenáveis e sem caracteres proibidos", () => {
  expect(reportName(new Date(2026, 11, 21, 9, 5), "a/b:c")).toBe(
    "Desempenho 2026-12-21 09h05 a-b-c.md",
  );
});

it("monta o relatório com ambiente, resumos, zooms e amostras brutas", () => {
  const input: BenchmarkInput = {
    generatedAt: new Date("2026-12-21T12:00:00Z"),
    pluginVersion: "1.2.3",
    obsidianVersion: "1.15.1",
    platform: "android",
    screen: { width: 1280, height: 800, pixelRatio: 2 },
    orientation: "paisagem",
    documentPath: "Livros/Exemplo.pdf",
    pageCount: 178,
    latency: [4, 8, 12],
    openings: [{ viewer: 900, ink: 120 }],
    zooms: {
      "100%": { pixels: 2_000_000, surfaces: 2 },
      "250%": { pixels: 4_000_000, surfaces: 2 },
    },
    heap: 52_300_000,
  };
  const text = buildReport(input);
  expect(text).toContain("# Desempenho — Exemplo.pdf");
  expect(text).toContain("| 3 | 8,0 ms | 12,0 ms | 12,0 ms |");
  expect(text).toContain("| Primeira página do PDF.js | 1 | 900,0 ms");
  expect(text).toContain("| Camada de tinta pronta | 1 | 120,0 ms");
  expect(text).toContain("| 250% | 4.000.000 | 16,0 MB | 2 |");
  expect(text).toContain("178 páginas");
  expect(text).toContain("52,3 MB");
  const raw = text.split("```json\n")[1].split("\n```")[0];
  expect(JSON.parse(raw).openings).toEqual(input.openings);
});

it("relatório vazio indica ausência de dados sem falhar", () => {
  const text = buildReport({
    generatedAt: new Date(0),
    pluginVersion: "?",
    obsidianVersion: "?",
    platform: "",
    screen: { width: 0, height: 0, pixelRatio: 1 },
    orientation: "retrato",
    documentPath: "a.pdf",
    pageCount: null,
    latency: [],
    openings: [],
    zooms: {},
    heap: 0,
  });
  expect(text).toContain("| 0 | — | — | — |");
  expect(text).toContain("Indisponível neste WebView.");
});

it("preserva as amostras ao restaurar e zera só o desempenho", () => {
  const metrics = new Metrics("teste");
  metrics.times = [5];
  metrics.cancels = 2;
  metrics.openings = [{ viewer: 10, ink: 5 }];
  metrics.surfaces("100%", 100, 1);
  metrics.surfaces("100%", 50, 1);
  metrics.heap = 7;
  metrics.checkpoint();
  const restored = Metrics.restore("teste");
  expect(restored.zooms).toEqual({ "100%": { pixels: 100, surfaces: 1 } });
  expect(restored.openings).toEqual([{ viewer: 10, ink: 5 }]);
  expect(restored.heap).toBe(7);
  restored.resetPerformance();
  const reset = Metrics.restore("teste");
  expect(reset.times).toEqual([]);
  expect(reset.openings).toEqual([]);
  expect(reset.zooms).toEqual({});
  expect(reset.cancels).toBe(2);
});

it("mede a abertura quando a página do PDF.js aparece e registra o zoom", async () => {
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
  // O PDF.js define a variável no contêiner e o navegador a herda. O jsdom
  // não propaga variáveis CSS, então o teste a define na própria página.
  root
    .querySelector<HTMLElement>(".page")!
    .style.setProperty("--scale-factor", String(1.25 * (96 / 72)));
  document.body.appendChild(root);
  const state = new DocumentState("abertura");
  const session = new Session(
    root,
    new Editor([], "tablet", async () => {}),
    () => {},
    state,
    () => 0,
    performance.now(),
  );
  expect(state.metrics.zooms["125%"]?.surfaces).toBe(1);
  expect(state.metrics.openings).toEqual([]);
  // O PDF.js mostra o canvas da página após o primeiro desenho.
  const pdfCanvas = document.createElement("canvas");
  pdfCanvas.width = 10;
  root.querySelector(".page")!.appendChild(pdfCanvas);
  await vi.waitFor(() => expect(state.metrics.openings).toHaveLength(1));
  const [opening] = state.metrics.openings;
  expect(opening.viewer).toBeGreaterThanOrEqual(opening.ink);
  session.destroy();
});
