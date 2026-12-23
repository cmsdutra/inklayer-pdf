import type { Point } from "./ink";

/**
 * Compactação dos pontos de um traço antes de gravá-lo no sidecar.
 *
 * O `PointerEvent` entrega coordenadas com até 17 dígitos significativos, e
 * o leitor costuma repetir a mesma amostra (por exemplo, no `pointerup`).
 * Gravado assim, cada ponto ocuparia de 64 a 95 bytes no `.ink.json`. Uma
 * página com 200 traços passaria de 400 KB, regravados a cada salvamento e
 * enviados à sincronização.
 *
 * A compactação não altera a forma do traço:
 *
 * - **Posição com 5 casas decimais.** O erro máximo é de 0,000005 da página.
 *   Mesmo a 250% de zoom, numa página de 2.040 px CSS, isso dá 0,01 px, bem
 *   abaixo do limite de 0,5 px usado nos testes. A cópia do PDF erra
 *   menos de 0,01 pt.
 * - **Pressão com 3 casas.** Canetas ativas costumam informar degraus de 1/4095. Arredondar para 0,001 muda a espessura desenhada em menos de
 *   0,01 px.
 * - **Pontos repetidos em sequência viram um só.** Depois do arredondamento,
 *   um ponto na mesma posição do anterior não desenha nada novo além de uma
 *   bolinha. Fica a maior pressão entre eles. Um toque isolado continua
 *   sendo um ponto.
 *
 * A simplificação por Ramer–Douglas–Peucker ficou de fora de propósito: ela
 * descarta pontos intermediários com pressões diferentes, o que mudaria a
 * espessura do traço.
 *
 * Só os traços novos passam por aqui. Os importados ou já gravados não são reescritos,
 * porque isso criaria revisões novas em todos eles e conflitos de sync.
 */

/** Casas decimais da posição normalizada (x e y). */
export const positionDigits = 5;
/** Casas decimais da pressão. */
export const pressureDigits = 3;

function round(value: number, digits: number) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Arredonda um ponto, mantendo-o dentro do intervalo de 0 a 1. */
export function compactPoint([x, y, pressure]: Point): Point {
  const bound = (n: number) => Math.max(0, Math.min(1, n));
  return [
    bound(round(x, positionDigits)),
    bound(round(y, positionDigits)),
    bound(round(pressure, pressureDigits)),
  ];
}

/**
 * Devolve uma lista nova de pontos arredondados, sem repetições seguidas.
 * A lista original não é alterada, porque a sessão ainda pode usá-la para
 * desenhar o traço em andamento.
 */
export function compactPoints(points: readonly Point[]): Point[] {
  const result: Point[] = [];
  for (const point of points) {
    const next = compactPoint(point);
    const last = result[result.length - 1];
    if (last && last[0] === next[0] && last[1] === next[1]) {
      // Mesma posição: só a pressão pode mudar. Guardar a maior evita
      // afinar o início do traço, quando a ponta ainda está assentando.
      last[2] = Math.max(last[2], next[2]);
      continue;
    }
    result.push(next);
  }
  return result;
}
