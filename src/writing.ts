import type { Point } from "./ink";

/** Preferências locais aplicadas somente na captura de novos gestos. */
export type Writing = { steady: number; sensitivity: number };
export const normalWriting: Writing = { steady: 0, sensitivity: 100 };

export function readWriting(raw: string | null): Writing {
  try {
    const data = JSON.parse(raw ?? "null") as Writing | null;
    if (
      data &&
      Number.isInteger(data.steady) &&
      data.steady >= 0 &&
      data.steady <= 100 &&
      Number.isInteger(data.sensitivity) &&
      data.sensitivity >= 50 &&
      data.sensitivity <= 150
    )
      return { steady: data.steady, sensitivity: data.sensitivity };
  } catch {
    // Uma preferência danificada não impede a abertura do caderno.
  }
  return { ...normalWriting };
}

/** O filtro acompanha movimentos rápidos e amortece oscilações pequenas.
 * A distância usa a largura física do A4, independente do zoom. O início
 * e o fim exatos preservam pontos, acentos e a extensão de cada gesto. */
export function adjustPoint(
  point: Point,
  previous: Point | undefined,
  settings: Writing,
  pen: boolean,
  final = false,
): Point {
  const [x, y, p] = point;
  const pressure = pen ? p ** (100 / settings.sensitivity) : p;
  if (!previous || !settings.steady || final) return [x, y, pressure];
  const dx = previous[0] - x,
    dy = previous[1] - y;
  const distance = Math.hypot(dx, (dy * 297) / 210);
  const weight =
    (0.82 * (settings.steady / 100)) / (1 + (distance / 0.004) ** 2);
  return [x + weight * dx, y + weight * dy, pressure];
}

/** Os controles ficam recolhidos para poupar espaço na barra do tablet. */
export function writingPanel(
  doc: Document,
  settings: Writing,
  save: (value: Writing) => void,
) {
  const panel = doc.createElement("div");
  panel.className = "ink-book-writing";
  panel.hidden = true;
  function slider(key: keyof Writing, title: string, min: number, max: number) {
    const label = doc.createElement("label");
    const input = doc.createElement("input");
    input.type = "range";
    input.min = String(min);
    input.max = String(max);
    input.step = "1";
    input.setAttribute("aria-label", title);
    const value = doc.createElement("output");
    function sync() {
      input.value = String(settings[key]);
      value.textContent = settings[key] + "%";
    }
    input.oninput = () => {
      settings[key] = Number(input.value);
      sync();
    };
    input.onchange = () => save(settings);
    label.append(title, input, value);
    panel.append(label);
    sync();
    return sync;
  }
  const steady = slider("steady", "Estabilização", 0, 100);
  const pressure = slider("sensitivity", "Sensibilidade à pressão", 50, 150);
  const reset = doc.createElement("button");
  reset.textContent = "Restaurar padrão";
  reset.onclick = () => {
    Object.assign(settings, normalWriting);
    steady();
    pressure();
    save(settings);
  };
  panel.append(reset);
  return panel;
}
