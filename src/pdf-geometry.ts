/**
 * Geometria da cópia anotada: converte a tinta, gravada em
 * coordenadas normalizadas da página como o leitor a mostra, para o espaço
 * de usuário do PDF, em pontos.
 *
 * Premissas, conferidas com o `PageViewport` do PDF.js usado pelo Obsidian:
 * - o leitor mostra a área visível da página (`view`): a CropBox recortada
 *   pela MediaBox, ou a MediaBox quando a CropBox falta ou é inválida;
 * - a rotação própria da página (`/Rotate`, múltiplo de 90°, no sentido
 *   horário) já vem aplicada na tela. Valores fora disso valem 0;
 * - na tela, a origem é o canto superior esquerdo e o eixo y desce. No PDF,
 *   a origem é o canto inferior esquerdo e o eixo y sobe.
 *
 * Por isso a mesma conta serve à tela e à cópia: a cópia aplica o inverso da
 * transformação que o leitor usou para desenhar a página.
 *
 * Módulo sem DOM e sem pdf-lib, testado à parte.
 */

/** Retângulo em pontos do PDF, como `[x0, y0, x1, y1]` em qualquer ordem. */
export type Box = readonly [number, number, number, number];

/** Retângulo com cantos ordenados: `x0 < x1` e `y0 < y1`. */
function ordered([a, b, c, d]: Box): Box {
  return [Math.min(a, c), Math.min(b, d), Math.max(a, c), Math.max(b, d)];
}

/**
 * Área visível da página, como no PDF.js: a interseção da CropBox com a
 * MediaBox. Sem CropBox, ou com interseção vazia, vale a MediaBox.
 */
export function visibleBox(media: Box, crop?: Box): Box {
  const m = ordered(media);
  if (!crop) return m;
  const c = ordered(crop);
  const box: Box = [
    Math.max(m[0], c[0]),
    Math.max(m[1], c[1]),
    Math.min(m[2], c[2]),
    Math.min(m[3], c[3]),
  ];
  return box[2] > box[0] && box[3] > box[1] ? box : m;
}

/** Rotação efetiva: 0, 90, 180 ou 270 graus no sentido horário. */
export function normalizeRotation(angle: number) {
  if (!Number.isFinite(angle) || angle % 90 !== 0) return 0;
  return (((angle % 360) + 360) % 360) as 0 | 90 | 180 | 270;
}

export interface PageFrame {
  /** Largura e altura da página como o leitor a mostra, em pontos. */
  width: number;
  height: number;
  /** Converte um ponto normalizado da tela (`u`, `v` de 0 a 1) para o PDF. */
  toPdf(u: number, v: number): [number, number];
}

/**
 * Quadro de conversão de uma página. As fórmulas invertem a matriz do
 * `PageViewport` do PDF.js para cada rotação; os testes conferem os quatro
 * cantos de cada caso.
 */
export function pageFrame(box: Box, rotation: number): PageFrame {
  const [x0, y0, x1, y1] = ordered(box);
  const w = x1 - x0;
  const h = y1 - y0;
  switch (normalizeRotation(rotation)) {
    case 90:
      // A borda esquerda do PDF vira o topo da tela.
      return {
        width: h,
        height: w,
        toPdf: (u, v) => [x0 + v * w, y0 + u * h],
      };
    case 180:
      return {
        width: w,
        height: h,
        toPdf: (u, v) => [x1 - u * w, y0 + v * h],
      };
    case 270:
      // A borda direita do PDF vira o topo da tela.
      return {
        width: h,
        height: w,
        toPdf: (u, v) => [x1 - v * w, y1 - u * h],
      };
    default:
      return {
        width: w,
        height: h,
        toPdf: (u, v) => [x0 + u * w, y1 - v * h],
      };
  }
}

/**
 * Retângulo normalizado da tela (`[x, y, largura, altura]`, como os grifos
 * guiados) no PDF. Rotações de 90° mantêm os lados alinhados aos eixos, então
 * basta converter dois cantos opostos.
 */
export function rectToPdf(
  frame: PageFrame,
  [x, y, w, h]: readonly [number, number, number, number],
) {
  const [ax, ay] = frame.toPdf(x, y);
  const [bx, by] = frame.toPdf(x + w, y + h);
  return {
    x: Math.min(ax, bx),
    y: Math.min(ay, by),
    width: Math.abs(bx - ax),
    height: Math.abs(by - ay),
  };
}
