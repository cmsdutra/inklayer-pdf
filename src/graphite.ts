/** Um ladrilho pequeno repete a granulação na folha. A sequência fixa
 * mantém as mesmas fibras depois de fechar a aba ou mudar de aparelho.
 * O grão só clareia o tom: buracos transparentes fariam o traço parecer
 * uma caneta com a tinta acabando. */
const size = 96;
const patterns = new WeakMap<
  CanvasRenderingContext2D,
  Map<string, CanvasPattern>
>();

function makeGrain(ctx: CanvasRenderingContext2D, color: string) {
  const tile = new OffscreenCanvas(size, size);
  const paper = tile.getContext("2d");
  if (!paper) return null;
  const pixels = paper.createImageData(size, size);
  const rgb = parseInt(color.slice(1), 16);
  let state = 37;
  const noise = Array.from({ length: size * size }, () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  });
  for (let i = 0; i < noise.length; i++) {
    // A média com os vizinhos forma manchas suaves. O resto da divisão
    // une as bordas opostas para o ladrilho repetir sem emenda.
    const row = i - (i % size);
    const right = row + ((i + 1) % size);
    const below = (i + size) % noise.length;
    const grain = (2 * noise[i] + noise[right] + noise[below]) / 4;
    pixels.data[i * 4] = rgb >> 16;
    pixels.data[i * 4 + 1] = (rgb >> 8) & 255;
    pixels.data[i * 4 + 2] = rgb & 255;
    pixels.data[i * 4 + 3] = 255 * (0.45 + 0.55 * grain);
  }
  paper.putImageData(pixels, 0, 0);
  return ctx.createPattern(tile, "repeat");
}

/** Cada camada surge entre duas pressões e soma sua opacidade às de baixo.
 * As faixas cobrem de 0,10 a 0,45, onde fica a escrita comum com caneta. */
const layers = [
  { from: -1, to: 0, alpha: 0.42 },
  { from: 0.08, to: 0.32, alpha: 0.42 },
  { from: 0.25, to: 0.6, alpha: 0.5 },
];

/** Fração do raio ocupada por cada camada. O crescimento gradual muda o
 * tom ao longo do traço sem dividir o contorno em pedaços visíveis. */
export const graphiteLayers = layers.map(({ from, to, alpha }) => ({
  alpha,
  reach: (pressure: number) =>
    Math.max(0, Math.min(1, (pressure - from) / (to - from))),
}));

/** Opacidade média somada das camadas, usada pela prévia opaca. */
export function graphiteTone(pressure: number) {
  // 0,725 é a média do grão do ladrilho.
  return (
    1 -
    graphiteLayers.reduce(
      (rest, { alpha, reach }) => rest * (1 - 0.725 * alpha * reach(pressure)),
      1,
    )
  );
}

/** A escala deriva do tamanho da página, mantendo o grão preso ao papel.
 * O limite de cores evita reter texturas antigas em cadernos importados. */
export function graphite(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  color = "#2255d5",
) {
  if (typeof OffscreenCanvas === "undefined") return color;
  let colors = patterns.get(ctx);
  if (!colors) {
    colors = new Map();
    patterns.set(ctx, colors);
  }
  let pattern = colors.get(color);
  if (!pattern) {
    const grain = makeGrain(ctx, color);
    if (!grain) return color;
    if (colors.size >= 8) colors.clear();
    colors.set(color, grain);
    pattern = grain;
  }
  pattern.setTransform({
    a: width / 1200,
    d: height / 1697,
    b: 0,
    c: 0,
    e: 0,
    f: 0,
  });
  return pattern;
}
