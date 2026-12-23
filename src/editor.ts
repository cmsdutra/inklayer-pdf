import { inkDiameter } from "./instruments";
import { createEntry, type Entry } from "./document";
import type { Point, Stroke } from "./ink";
import { compactPoints } from "./simplify";

// Distância em pixels de tela até um segmento, inclusive um ponto isolado.
function distance(p: number[], a: number[], b: number[]) {
  const x = b[0] - a[0],
    y = b[1] - a[1];
  const t = Math.max(
    0,
    Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y || 1)),
  );
  return Math.hypot(p[0] - a[0] - t * x, p[1] - a[1] - t * y);
}
function side(a: number[], b: number[], p: number[]) {
  return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
}

/** Escolhe o traço mais próximo da ponta. Em cruzamentos exatos, ganha
 * o último desenhado. A tolerância é medida em pixels de tela. */
export function nearestStroke(
  entries: readonly Entry[],
  point: Point,
  box: DOMRect,
) {
  const px = (p: Point) => [p[0] * box.width, p[1] * box.height];
  const target = px(point);
  let best = 8;
  let hit: Entry | undefined;
  for (const entry of entries) {
    if (!entry.points.length || entry.deletedAt || entry.tool !== "pen")
      continue;
    let a = px(entry.points[0]);
    for (const p of entry.points) {
      const b = px(p);
      const gap = Math.max(
        0,
        distance(target, a, b) - inkDiameter(entry, box.width, p[2]) / 2,
      );
      if (gap <= best) {
        best = gap;
        hit = entry;
      }
      a = b;
    }
  }
  return hit;
}

// Testar o caminho completo entre amostras evita pular traços em gestos rápidos.
export function intersects(entry: Entry, from: Point, to: Point, box: DOMRect) {
  const px = (p: Point) => [p[0] * box.width, p[1] * box.height];
  const a = px(from),
    b = px(to);
  // Testar o segmento inteiro também nos grifos de várias linhas.
  if (entry.rects?.length)
    return entry.rects.some(([x, y, w, h]) => {
      let start = 0,
        end = 1;
      for (const [axis, min, max] of [
        [0, x * box.width, (x + w) * box.width],
        [1, y * box.height, (y + h) * box.height],
      ]) {
        const delta = b[axis] - a[axis];
        if (!delta) {
          if (a[axis] < min || a[axis] > max) return false;
          continue;
        }
        const t = (min - a[axis]) / delta,
          u = (max - a[axis]) / delta;
        start = Math.max(start, Math.min(t, u));
        end = Math.min(end, Math.max(t, u));
      }
      return start <= end;
    });
  let c = px(entry.points[0]);
  for (const point of entry.points) {
    const d = px(point);
    const r =
      9 + inkDiameter(entry, box.width, entry.opacity < 1 ? 0 : point[2]) / 2;
    if (
      Math.min(a[0], b[0]) - r <= Math.max(c[0], d[0]) &&
      Math.max(a[0], b[0]) + r >= Math.min(c[0], d[0]) &&
      Math.min(a[1], b[1]) - r <= Math.max(c[1], d[1]) &&
      Math.max(a[1], b[1]) + r >= Math.min(c[1], d[1])
    ) {
      if (
        side(a, b, c) * side(a, b, d) < 0 &&
        side(c, d, a) * side(c, d, b) < 0
      )
        return true;
      if (
        Math.min(
          distance(a, c, d),
          distance(b, c, d),
          distance(c, a, b),
          distance(d, a, b),
        ) <= r
      )
        return true;
    }
    c = d;
  }
  return false;
}

/**
 * Campos de um grifo que podem ser editados depois de criado: a cor e, nos
 * grifos guiados, o trecho (texto, retângulos e posição no texto do PDF).
 */
export type HighlightPatch = Partial<
  Pick<Entry, "color" | "text" | "rects" | "selection">
>;

/**
 * Uma ação do histórico: um traço desenhado ou um gesto de borracha
 * (`erase`), com os pedaços que restaram dos traços cortados (`pieces`), ou a edição do grifo ou do instrumento, com os valores antes e depois.
 */
type StylePatch = HighlightPatch & Pick<Entry, "brush" | "medium">;
type Action =
  | { ids: string[]; erase: boolean; pieces?: string[] }
  | { edit: string; before: StylePatch; after: StylePatch };
export class History {
  undo: Action[] = [];
  redo: Action[] = [];
}

// Um gesto de borracha corresponde a uma única ação. Restaurar e desfazer
// criam novas revisões para que o outro aparelho veja a alteração.
export class Editor {
  private records = new Map<string, Entry>();
  readonly strokes: Entry[] = [];
  constructor(
    entries: Entry[],
    private device: string,
    private save: (entries: Entry[]) => Promise<void>,
    readonly history = new History(),
  ) {
    for (const entry of entries) this.records.set(entry.strokeId, entry);
    this.refresh();
  }
  private refresh() {
    this.strokes.length = 0;
    for (const entry of this.records.values())
      if (!entry.deletedAt) this.strokes.push(entry);
  }
  private remember(action: Action) {
    this.history.undo.push(action);
    this.history.redo.length = 0;
  }
  /**
   * Grava um traço novo. Os pontos são compactados (ver `simplify.ts`) numa
   * cópia, sem alterar o objeto que a sessão usou para desenhar o gesto.
   */
  draw(stroke: Stroke) {
    return this.drawAll([stroke]);
  }
  /** Grava os traços de uma forma como uma única ação do histórico. */
  drawAll(strokes: readonly Stroke[]) {
    const entries = strokes.map((stroke) =>
      createEntry(
        { ...stroke, points: compactPoints(stroke.points) },
        this.device,
      ),
    );
    for (const entry of entries) {
      this.records.set(entry.strokeId, entry);
      this.strokes.push(entry);
    }
    this.remember({ ids: entries.map((e) => e.strokeId), erase: false });
    return this.save(entries);
  }
  /**
   * Edita um grifo existente, mantendo o identificador. Assim os post-its
   * vinculados continuam vinculados e o outro aparelho recebe uma revisão
   * nova do mesmo item. Retorna `undefined` se o grifo não existe mais.
   */
  edit(id: string, patch: HighlightPatch) {
    const prev = this.records.get(id);
    if (!prev || prev.deletedAt) return;
    return this.rememberEdit(id, prev, patch);
  }
  /** A troca limpa os dois campos anteriores, inclusive ao voltar à Caneta. */
  changeInstrument(id: string, style: Pick<Entry, "brush" | "medium">) {
    const prev = this.records.get(id);
    if (
      !prev ||
      prev.deletedAt ||
      prev.tool !== "pen" ||
      (prev.brush === style.brush && prev.medium === style.medium)
    )
      return;
    return this.rememberEdit(id, prev, {
      brush: style.brush,
      medium: style.medium,
    });
  }
  private rememberEdit(id: string, prev: Entry, patch: StylePatch) {
    const before: StylePatch = {};
    for (const key of Object.keys(patch) as (keyof StylePatch)[])
      Object.assign(before, { [key]: prev[key] });
    this.remember({ edit: id, before, after: patch });
    return this.patch(id, patch);
  }
  /** Grava os campos como uma nova revisão, sem tocar no histórico. */
  private patch(id: string, patch: StylePatch) {
    const prev = this.records.get(id);
    if (!prev || prev.deletedAt) return Promise.resolve();
    const next: Entry = {
      ...prev,
      ...patch,
      deviceId: this.device,
      revision: prev.revision + 1,
      updatedAt: new Date().toISOString(),
    };
    // Um campo ausente antes da edição (como a posição no texto de um grifo
    // feito sobre página escaneada) volta a ficar ausente ao desfazer.
    for (const key of Object.keys(patch) as (keyof StylePatch)[])
      if (patch[key] === undefined) delete next[key];
    this.records.set(id, next);
    this.refresh();
    return this.save([next]);
  }
  /**
   * Apaga traços inteiros e grava os pedaços restantes como traços novos. O
   * original fica no arquivo, apagado, e volta inteiro ao desfazer.
   */
  erase(ids: string[], pieces: readonly Stroke[] = []) {
    const entries = pieces.map((piece) =>
      createEntry(
        { ...piece, points: compactPoints(piece.points) },
        this.device,
      ),
    );
    const action = {
      ids,
      erase: true,
      ...(entries.length ? { pieces: entries.map((e) => e.strokeId) } : {}),
    };
    this.remember(action);
    for (const entry of entries) this.records.set(entry.strokeId, entry);
    return this.apply(action, true, entries);
  }
  private apply(
    action: { ids: string[]; pieces?: string[] },
    erase: boolean,
    created: Entry[] = [],
  ) {
    const changed = [...created];
    const now = new Date().toISOString();
    // Os pedaços existem somente enquanto o original está apagado.
    const targets = [
      ...action.ids.map((id) => ({ id, erase })),
      ...(action.pieces ?? []).map((id) => ({ id, erase: !erase })),
    ];
    for (const { id, erase } of targets) {
      const prev = this.records.get(id);
      if (!prev || Boolean(prev.deletedAt) === erase) continue;
      const next = {
        ...prev,
        deviceId: this.device,
        revision: prev.revision + 1,
        updatedAt: now,
        deletedAt: erase ? now : null,
      };
      this.records.set(id, next);
      changed.push(next);
    }
    this.refresh();
    return changed.length ? this.save(changed) : Promise.resolve();
  }
  step(direction: "undo" | "redo") {
    const action = this.history[direction].pop();
    if (!action) return Promise.resolve();
    this.history[direction === "undo" ? "redo" : "undo"].push(action);
    if ("edit" in action)
      return this.patch(
        action.edit,
        direction === "undo" ? action.before : action.after,
      );
    return this.apply(
      action,
      direction === "undo" ? !action.erase : action.erase,
    );
  }
}
