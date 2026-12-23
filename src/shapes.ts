import type { Point } from "./ink";

/**
 * Formas prontas com aparência de desenho à mão.
 *
 * Cada forma vira um ou mais traços comuns, com pontos e pressão. O
 * instrumento, a borracha e o arquivo não precisam saber que ela existe. As
 * contas usam milímetros da folha A4, para a irregularidade ter o mesmo
 * tamanho nos dois eixos.
 */
export const shapes = [
  { kind: "line", name: "Linha" },
  { kind: "arrow", name: "Seta" },
  { kind: "rectangle", name: "Retângulo" },
  { kind: "ellipse", name: "Círculo ou elipse" },
  { kind: "account", name: "Razonete" },
  { kind: "callout", name: "Callout" },
  { kind: "brace", name: "Chave" },
] as const;
export type ShapeKind = (typeof shapes)[number]["kind"];

export const sheetWidth = 210;
export const sheetHeight = 297;
/** Arrastes menores que isto, em milímetros, contam como toque sem querer. */
const smallest = 3;

type Mm = [number, number];
/** Vértice de um contorno, com o raio usado para arredondar o canto. */
type Corner = [x: number, y: number, radius?: number];

/** Sequência reproduzível: a mesma semente mantém a mesma "mão" enquanto o
 * arraste muda o tamanho da forma. */
function randomFrom(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function toward(a: Corner | Mm, b: Corner | Mm, distance: number): Mm {
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const t = distance / length;
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Troca cada canto por uma curva curta, como a caneta faz sem parar. */
function rounded(corners: Corner[]): Mm[] {
  const path: Mm[] = [];
  corners.forEach((corner, i) => {
    const [x, y, wanted = 0] = corner;
    const before = corners[i - 1],
      after = corners[i + 1];
    const radius =
      before && after
        ? Math.min(
            wanted,
            Math.hypot(x - before[0], y - before[1]) / 2,
            Math.hypot(x - after[0], y - after[1]) / 2,
          )
        : 0;
    if (!radius) return void path.push([x, y]);
    const a = toward(corner, before, radius),
      b = toward(corner, after, radius);
    for (let step = 0; step <= 6; step++) {
      const t = step / 6,
        u = 1 - t;
      path.push([
        u * u * a[0] + 2 * u * t * x + t * t * b[0],
        u * u * a[1] + 2 * u * t * y + t * t * b[1],
      ]);
    }
  });
  return path;
}

/**
 * Percorre o contorno como uma mão: a posição oscila devagar, em ondas longas,
 * e a pressão sobe ao encostar, varia no caminho e cai ao levantar.
 */
function byHand(path: Mm[], random: () => number): Point[] {
  const at = [0];
  for (let i = 1; i < path.length; i++)
    at.push(
      at[i - 1] +
        Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]),
    );
  const total = at[at.length - 1];
  // Cada eixo soma uma onda longa e uma curta, com fases sorteadas. Em traços
  // pequenos a curta diminui, para a linha não parecer trêmula.
  const quick = 0.35 * Math.min(1, total / 80);
  const wave = () => {
    const slow = 0.6 + 0.8 * random(),
      fast = 2 + 1.5 * random();
    const a = random() * 2 * Math.PI,
      b = random() * 2 * Math.PI;
    return (t: number) =>
      (1 - quick) * Math.sin(2 * Math.PI * slow * t + a) +
      quick * Math.sin(2 * Math.PI * fast * t + b);
  };
  const sway = wave(),
    lift = wave(),
    press = wave();
  const amount = Math.min(0.65, 0.1 + total * 0.0045);
  const count = Math.max(8, Math.ceil(total / 1.2));
  const points: Point[] = [];
  let segment = 1;
  for (let i = 0; i <= count; i++) {
    const t = i / count,
      distance = t * total;
    while (segment < path.length - 1 && at[segment] < distance) segment++;
    const [x, y] = toward(
      path[segment - 1],
      path[segment],
      distance - at[segment - 1],
    );
    const edge = Math.min(1, distance / 4, (total - distance) / 4);
    const bound = (n: number) => Math.max(0, Math.min(1, n));
    points.push([
      bound((x + amount * sway(t)) / sheetWidth),
      bound((y + amount * lift(t)) / sheetHeight),
      (0.3 + 0.08 * press(t)) * (0.6 + 0.4 * edge),
    ]);
  }
  return points;
}

/** Aproxima da horizontal ou da vertical o que o usuário quase alinhou. */
function aligned([x0, y0]: Mm, [x, y]: Mm): Mm {
  const dx = Math.abs(x - x0),
    dy = Math.abs(y - y0);
  const slack = Math.tan((4 * Math.PI) / 180);
  if (dy < dx * slack) return [x, y0];
  if (dx < dy * slack) return [x0, y];
  return [x, y];
}

function contours(
  kind: ShapeKind,
  from: Mm,
  to: Mm,
  random: () => number,
): Mm[][] {
  const x0 = Math.min(from[0], to[0]),
    x1 = Math.max(from[0], to[0]),
    y0 = Math.min(from[1], to[1]),
    y1 = Math.max(from[1], to[1]);
  const w = x1 - x0,
    h = y1 - y0;
  // O desvio dos encontros acompanha o tamanho, até 0,8 mm.
  const slip = Math.min(0.8, 0.02 * Math.max(w, h));
  const off = () => (2 * random() - 1) * slip;
  switch (kind) {
    case "line":
      return [[from, aligned(from, to)]];
    case "arrow": {
      const tip = aligned(from, to);
      const length = Math.hypot(tip[0] - from[0], tip[1] - from[1]);
      const angle = Math.atan2(tip[1] - from[1], tip[0] - from[0]);
      const head = Math.max(2, Math.min(7, length * 0.2));
      const wing = (side: number): Mm => {
        const turn = angle + Math.PI + side * (0.48 + 0.12 * random());
        const reach = head * (0.92 + 0.16 * random());
        return [
          tip[0] + reach * Math.cos(turn),
          tip[1] + reach * Math.sin(turn),
        ];
      };
      return [
        [from, tip],
        [wing(1), tip, wing(-1)],
      ];
    }
    case "rectangle": {
      const r = Math.min(1.2, w / 6, h / 6);
      return [
        rounded([
          [x0, y0],
          [x1 + off(), y0 + off(), r],
          [x1 + off(), y1 + off(), r],
          [x0 + off(), y1 + off(), r],
          // O fim passa um pouco do começo, como num contorno feito à mão.
          [x0 + off() / 2, y0 - slip * random()],
        ]),
      ];
    }
    case "ellipse": {
      // Quase um círculo vira círculo, a partir do canto inicial.
      let rx = w / 2,
        ry = h / 2;
      if (Math.min(rx, ry) > 0.85 * Math.max(rx, ry)) rx = ry = (rx + ry) / 2;
      const cx = from[0] + Math.sign(to[0] - from[0]) * rx,
        cy = from[1] + Math.sign(to[1] - from[1]) * ry;
      const start = -2 + 0.4 * random(),
        turn = 2 * Math.PI + 0.15 + 0.25 * random(),
        drift = 0.02 + 0.03 * random();
      return [
        Array.from({ length: 97 }, (_, i): Mm => {
          const t = i / 96,
            size = 1 - drift * t;
          return [
            cx + rx * size * Math.cos(start + turn * t),
            cy + ry * size * Math.sin(start + turn * t),
          ];
        }),
      ];
    }
    case "account": {
      const middle = (x0 + x1) / 2 + off();
      return [
        [
          [x0, y0],
          [x1, y0 + off() / 2],
        ],
        [
          [middle, y0 - slip * random()],
          [middle + off() / 2, y1],
        ],
      ];
    }
    case "callout": {
      const base = y0 + h * 0.78;
      const r = Math.min(4, w / 5, h / 5);
      return [
        rounded([
          [x0 + r * 1.4, y0],
          [x1, y0 + off() / 2, r],
          [x1 + off() / 2, base, r],
          [x0 + w * 0.4, base + off() / 2, 0.5],
          [x0 + w * 0.16, y1, 0.3],
          [x0 + w * 0.24, base + off() / 2, 0.5],
          [x0, base, r],
          [x0 + off() / 2, y0, r],
          [x0 + r * 1.4 + slip, y0 + off() / 2],
        ]),
      ];
    }
    case "brace": {
      // Da esquerda para a direita abre "{"; no sentido contrário, "}".
      const open = to[0] < from[0] ? x0 : x1,
        tip = to[0] < from[0] ? x1 : x0;
      const spine = (open + tip) / 2 + off() / 2,
        middle = (y0 + y1) / 2 + off();
      const r = Math.min(w / 2, h / 4);
      return [
        rounded([
          [open, y0],
          [spine, y0, r],
          [spine, middle, r],
          [tip, middle],
          [spine, middle, r],
          [spine, y1, r],
          [open, y1],
        ]),
      ];
    }
  }
}

/**
 * Traços de uma forma entre dois cantos em milímetros. A lista vem vazia
 * quando o arraste é pequeno demais para ser intencional.
 */
export function shapeStrokes(
  kind: ShapeKind,
  from: Mm,
  to: Mm,
  seed: number,
): Point[][] {
  if (Math.hypot(to[0] - from[0], to[1] - from[1]) < smallest) return [];
  const random = randomFrom(seed);
  return contours(kind, from, to, random).map((path) => byHand(path, random));
}

/** Ícone gerado pela própria forma, para o painel mostrar o que será feito. */
export function shapeIcon(doc: Document, kind: ShapeKind) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = doc.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 48 48");
  svg.setAttribute("aria-hidden", "true");
  const flat = kind === "line" || kind === "arrow";
  const narrow = kind === "brace";
  const strokes = shapeStrokes(
    kind,
    [narrow ? 16 : 6, flat ? 38 : 8],
    [narrow ? 32 : 42, flat ? 10 : 40],
    4,
  );
  for (const points of strokes) {
    const line = doc.createElementNS(ns, "polyline");
    line.setAttribute(
      "points",
      points
        .map(
          ([x, y]) =>
            (x * sheetWidth).toFixed(1) + "," + (y * sheetHeight).toFixed(1),
        )
        .join(" "),
    );
    svg.append(line);
  }
  return svg;
}
