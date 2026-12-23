// Gera uma comparação reproduzível com gestos sintéticos. Os quatro instrumentos
// recebem exatamente as mesmas posições, pressões, cores e espessuras.
import { Canvas, createCanvas } from "@napi-rs/canvas";
import { build } from "esbuild";
import { writeFile } from "node:fs/promises";

globalThis.OffscreenCanvas = Canvas;
const bundle = await build({
  stdin: {
    contents:
      'export {pagePainter} from "./src/notebook-paint";export {instruments} from "./src/instruments";',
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
const canvas = createCanvas(1120, 680);
const ctx = canvas.getContext("2d");
ctx.fillStyle = "#faf8f2";
ctx.fillRect(0, 0, 1120, 680);
ctx.fillStyle = "#d4d9db";
ctx.fillRect(560, 30, 1, 617);
ctx.fillRect(36, 340, 1048, 1);
const loops = Array.from({ length: 161 }, (_, i) => {
  const t = (i / 160) * Math.PI * 8;
  return [
    60 + (430 * i) / 160 + 46 * Math.sin(t) - 21 * Math.cos(t),
    151 + 52 * Math.cos(t),
    0.47 - 0.44 * Math.sin(t),
  ];
});
const underline = Array.from({ length: 45 }, (_, i) => [
  46 + 10.4 * i,
  244 + 5 * Math.sin(i / 8),
  0.06 + 0.93 * Math.sin((i / 44) * Math.PI) ** 2,
]);
const painter = pagePainter(ctx, 1600, 1600);
for (const [index, { name, style }] of instruments.entries()) {
  ctx.save();
  ctx.translate((index % 2) * 560, Math.floor(index / 2) * 340);
  ctx.fillStyle = "#213348";
  ctx.font = "bold 25px sans-serif";
  ctx.fillText(name, 38, 54);
  ctx.fillStyle = "#ccd4d9";
  ctx.fillRect(36, 203, 485, 1);
  for (const [points, color] of [
    [loops, "#182d49"],
    [underline, "#c73d38"],
    [
      [
        [40, 293, 0.53],
        [503, 293, 0.53],
      ],
      "#206e68",
    ],
  ]) {
    painter.draw({
      ...style,
      page: 1,
      points: points.map(([x, y, p]) => [x / 1600, y / 1600, p]),
      color,
      width: 0.002,
    });
  }
  ctx.restore();
}
await writeFile("images/instrumentos.png", canvas.toBuffer("image/png"));
