// Compara o custo de repintura no computador. A leitura força a conclusão
// das operações de desenho. O ensaio não mede a latência da caneta física.
import { Canvas, createCanvas } from "@napi-rs/canvas";
import { build } from "esbuild";
globalThis.OffscreenCanvas = Canvas;
const bundle = await build({
  stdin: {
    contents:
      'export {pagePainter} from "./src/notebook-paint"; export {instruments} from "./src/instruments";',
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: "esm",
  write: false,
});
const { pagePainter, instruments } = await import(
  "data:text/javascript;base64," +
    Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);
const width = 1440,
  height = 2036;
const ctx = createCanvas(width, height).getContext("2d");
const painter = pagePainter(ctx, width, height);

function median(action) {
  const samples = [];
  for (let i = 0; i < 11; i++) {
    const start = performance.now();
    action();
    ctx.getImageData(0, 0, 1, 1);
    if (i) samples.push(performance.now() - start);
  }
  samples.sort((a, b) => a - b);
  return ((samples[4] + samples[5]) / 2).toFixed(2);
}

for (const { name, style } of instruments) {
  const entries = Array.from({ length: 200 }, (_, n) => ({
    strokeId: String(n),
    ...style,
    page: 1,
    points: Array.from({ length: 60 }, (_, i) => [
      ((n % 10) + 0.15 + i / 90) / 10,
      (Math.floor(n / 10) + 0.5 + 0.3 * Math.sin(i / 6)) / 20,
      0.5 + 0.4 * Math.cos(i / 6),
    ]),
  }));
  const last = entries[entries.length - 1];
  const full = median(() => painter.paint(entries));
  const single = median(() => painter.repaint(entries, [last]));
  // O sublinhado cruza os dez gestos da última linha.
  const underline = {
    strokeId: "linha",
    page: 1,
    ...style,
    points: [
      [0.01, 0.975, 0.5],
      [0.99, 0.975, 0.5],
    ],
  };
  entries.push(underline);
  const row = median(() => painter.repaint(entries, [underline]));
  console.log(name, {
    folhaMs: full,
    gestoIsoladoMs: single,
    sublinhadoMs: row,
  });
}
