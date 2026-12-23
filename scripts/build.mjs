import { build } from "esbuild";
import { copyFile, mkdir, readFile } from "node:fs/promises";
await mkdir("dist", { recursive: true });
// Manter os avisos de licença das dependências incorporadas ao plugin. O
// pdf-lib traz o pako, as métricas das fontes padrão, o UPNG e o
// tslib.
const licenses = [
  ["@noble/hashes", "node_modules/@noble/hashes/LICENSE"],
  ["pdf-lib", "node_modules/pdf-lib/LICENSE.md"],
  ["pako", "node_modules/pako/LICENSE"],
  [
    "@pdf-lib/standard-fonts",
    "node_modules/@pdf-lib/standard-fonts/LICENSE.md",
  ],
  ["@pdf-lib/upng", "node_modules/@pdf-lib/upng/LICENSE"],
  ["tslib", "node_modules/tslib/LICENSE.txt"],
];
let banner =
  "/*! InkLayer PDF. Copyright (C) 2026 Caio Dutra. GPL-3.0-only.\n" +
  "Código-fonte: https://github.com/cmsdutra/inklayer-pdf */\n";
for (const [name, file] of licenses)
  banner +=
    "/*! " +
    name +
    "\n" +
    (await readFile(file, "utf8")).replace(/\*\//g, "* /") +
    "*/\n";
await build({
  banner: { js: banner },
  // Minificar reduz o main.js à metade e encurta a carga na abertura do
  // Obsidian; o pdf-lib só é avaliado quando a cópia anotada é pedida.
  minify: true,
  legalComments: "none",
  entryPoints: ["src/main.ts"],
  bundle: true,
  external: ["obsidian"],
  platform: "browser",
  format: "cjs",
  target: "es2020",
  outfile: "dist/main.js",
});
for (const file of ["manifest.json", "styles.css"])
  await copyFile(file, "dist/" + file);
