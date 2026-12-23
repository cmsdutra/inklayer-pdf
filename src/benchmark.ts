// Relatório de desempenho do plugin no aparelho em uso.
//
// Este módulo só transforma amostras em texto. A coleta fica em `Session` e
// a gravação no cofre fica em `main.ts`. Assim o formato pode ser testado sem
// Obsidian nem PDF.js.
//
// O relatório vira uma nota Markdown no cofre, para comparar aparelhos e
// versões sem copiar números da tela.

/** Uma abertura de documento, em milissegundos desde o evento de abertura. */
export interface OpeningSample {
  /** Primeira página desenhada pelo PDF.js. */
  viewer: number;
  /** Primeira superfície de tinta posicionada sobre uma página. */
  ink: number;
}

/** Pico de alocação das superfícies de tinta em um nível de zoom. */
export interface ZoomSample {
  /** Soma de largura × altura de todas as superfícies visíveis. */
  pixels: number;
  /** Quantidade de superfícies visíveis no mesmo instante. */
  surfaces: number;
}

export interface BenchmarkInput {
  generatedAt: Date;
  pluginVersion: string;
  obsidianVersion: string;
  /** Sistema informado pelo Obsidian: android, móvel ou computador. */
  platform: string;
  screen: { width: number; height: number; pixelRatio: number };
  orientation: string;
  documentPath: string;
  pageCount: number | null;
  latency: number[];
  openings: OpeningSample[];
  zooms: Record<string, ZoomSample>;
  /** Maior `usedJSHeapSize` observado, ou 0 se o WebView não o expõe. */
  heap: number;
}

export interface Summary {
  count: number;
  median: number | null;
  p95: number | null;
  max: number | null;
}

/** Percentil pelo método do posto mais próximo, o mesmo do painel. */
function nearestRank(sorted: number[], fraction: number) {
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)];
}

export function summarize(values: number[]): Summary {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!sorted.length) return { count: 0, median: null, p95: null, max: null };
  return {
    count: sorted.length,
    median: nearestRank(sorted, 0.5),
    p95: nearestRank(sorted, 0.95),
    max: sorted[sorted.length - 1],
  };
}

/**
 * Converte o `--scale-factor` do PDF.js em porcentagem de zoom.
 *
 * O PDF.js multiplica o zoom por 96/72 (pontos PDF para pixels CSS). Sem a
 * variável, a chave usa a largura da página, que ainda permite comparar
 * níveis de zoom dentro de uma mesma sessão.
 */
export function zoomKey(scaleFactor: number, pageWidth: number) {
  if (Number.isFinite(scaleFactor) && scaleFactor > 0)
    return Math.round((scaleFactor * 72 * 100) / 96) + "%";
  return "página com " + Math.round(pageWidth) + " px CSS";
}

/** Nome de arquivo estável e ordenável, sem caracteres proibidos no Android. */
export function reportName(date: Date, platform: string) {
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp =
    date.getFullYear() +
    "-" +
    pad(date.getMonth() + 1) +
    "-" +
    pad(date.getDate()) +
    " " +
    pad(date.getHours()) +
    "h" +
    pad(date.getMinutes());
  return (
    "Desempenho " + stamp + " " + platform.replace(/[\\/:*?"<>|]/g, "-") + ".md"
  );
}

const ms = (value: number | null) =>
  value === null ? "—" : value.toFixed(1).replace(".", ",") + " ms";
const megabytes = (pixels: number) =>
  ((pixels * 4) / 1_000_000).toFixed(1).replace(".", ",") + " MB";
const cell = (text: string) => text.replace(/\|/g, "\\|");

export function buildReport(input: BenchmarkInput) {
  const latency = summarize(input.latency);
  const viewer = summarize(input.openings.map((o) => o.viewer));
  const ink = summarize(input.openings.map((o) => o.ink));
  const zooms = Object.entries(input.zooms).sort(
    ([, a], [, b]) => a.pixels - b.pixels,
  );
  const peak = zooms.reduce((n, [, z]) => Math.max(n, z.pixels), 0);
  const name = input.documentPath.split("/").pop() ?? input.documentPath;

  const lines = [
    "---",
    "gerado: " + input.generatedAt.toISOString(),
    "plugin: " + input.pluginVersion,
    "---",
    "",
    "# Desempenho — " + name,
    "",
    "Relatório gerado pelo InkLayer PDF. Os valores medem o plugin dentro do WebView. A latência física da caneta e a RAM do processo exigem medição externa (seção final).",
    "",
    "## Ambiente",
    "",
    "| Item | Valor |",
    "|---|---|",
    "| Plugin | " + cell(input.pluginVersion) + " |",
    "| Obsidian (API) | " + cell(input.obsidianVersion) + " |",
    "| Sistema | " + cell(input.platform) + " |",
    "| Tela | " +
      input.screen.width +
      " × " +
      input.screen.height +
      " px CSS, DPR " +
      input.screen.pixelRatio +
      ", " +
      cell(input.orientation) +
      " |",
    "| Documento | " +
      cell(input.documentPath) +
      (input.pageCount ? ", " + input.pageCount + " páginas" : "") +
      " |",
    "",
    "## Latência do evento até o próximo quadro",
    "",
    "Estimativa interna, do `timeStamp` do `PointerEvent` até o `requestAnimationFrame` seguinte. Não inclui o digitalizador nem a tela.",
    "",
    "| Amostras | Mediana | p95 | Máximo |",
    "|---|---|---|---|",
    "| " +
      latency.count +
      " | " +
      ms(latency.median) +
      " | " +
      ms(latency.p95) +
      " | " +
      ms(latency.max) +
      " |",
    "",
    "## Abertura",
    "",
    "Conta só aberturas em que nenhuma página estava desenhada. O tempo parte do evento de abertura do Obsidian. A camada de tinta corre em paralelo ao PDF.js e pode ficar pronta antes da página.",
    "",
    "| Medida | Amostras | Mediana | p95 | Máximo |",
    "|---|---|---|---|---|",
    "| Primeira página do PDF.js | " +
      viewer.count +
      " | " +
      ms(viewer.median) +
      " | " +
      ms(viewer.p95) +
      " | " +
      ms(viewer.max) +
      " |",
    "| Camada de tinta pronta | " +
      ink.count +
      " | " +
      ms(ink.median) +
      " | " +
      ms(ink.p95) +
      " | " +
      ms(ink.max) +
      " |",
    "",
    "## Pixels das superfícies de tinta por zoom",
    "",
    "Pico observado em cada zoom. MB brutos = pixels × 4 bytes (RGBA).",
    "",
    "| Zoom | Pico de pixels | MB brutos | Superfícies |",
    "|---|---|---|---|",
    ...(zooms.length
      ? zooms.map(
          ([key, z]) =>
            "| " +
            cell(key) +
            " | " +
            z.pixels.toLocaleString("pt-BR") +
            " | " +
            megabytes(z.pixels) +
            " | " +
            z.surfaces +
            " |",
        )
      : ["| — | — | — | — |"]),
    "",
    "Pico geral: " +
      peak.toLocaleString("pt-BR") +
      " px (" +
      megabytes(peak) +
      ").",
    "",
    "## Heap JavaScript",
    "",
    input.heap > 0
      ? "Maior `usedJSHeapSize` observado: " +
        (input.heap / 1_000_000).toFixed(1).replace(".", ",") +
        " MB. Não inclui a memória dos canvas nem do PDF.js fora do heap."
      : "Indisponível neste WebView.",
    "",
    "## Medição externa (preencher)",
    "",
    "Com o tablet ligado ao computador por USB e a depuração ativa, `adb shell dumpsys meminfo md.obsidian` mostra o **TOTAL PSS**. Medir após abrir o PDF e após rolar e ampliar. Para o caso sem plugin, desativar o InkLayer PDF e reiniciar o Obsidian.",
    "",
    "| Medida | Sem plugin | Com plugin |",
    "|---|---|---|",
    "| RAM após abrir (MB) |  |  |",
    "| Pico de RAM após rolar e ampliar (MB) |  |  |",
    "| Abertura cronometrada (s) |  |  |",
    "",
    "## Amostras brutas",
    "",
    "```json",
    JSON.stringify({
      latency: input.latency.map((n) => Math.round(n * 10) / 10),
      openings: input.openings,
      zooms: input.zooms,
      heap: input.heap,
    }),
    "```",
    "",
  ];
  return lines.join("\n");
}
