import { pagePainter } from "./notebook-paint";
import { previewNib } from "./nib";
import { instrument } from "./instruments";
import { pageWindow, type PageWindow } from "./notebook-window";
import { adjustPoint, normalWriting, type Writing } from "./writing";
import { Editor, nearestStroke } from "./editor";
import { EraserGesture, partialEraser } from "./eraser";
import { sample, type Stroke } from "./ink";
import {
  sheetHeight,
  sheetWidth,
  shapeStrokes,
  type ShapeKind,
} from "./shapes";
import { drawSegment } from "./render";

/** O canvas só existe enquanto a folha está visível ou há um gesto em curso.
 * O editor e o histórico permanecem na aba quando o bitmap é liberado. */
export function mountPage(
  slot: HTMLElement,
  number: number,
  editor: Editor,
  tools: {
    viewport: HTMLElement;
    tool: () => {
      mode: string;
      color: string;
      width: number;
      settings: Writing;
      apply: boolean;
      /** Forma a inserir no próximo arraste, se houver. */
      shape?: ShapeKind;
    };
    shaped: () => void;
    /** Cor atual do papel, usada pela prévia do Lápis. */
    paper: () => string;
    applied: () => void;
    begin: () => boolean;
    end: () => void;
  },
) {
  const doc = slot.ownerDocument;
  const canvas = doc.createElement("canvas");
  canvas.textContent = "Folha A4 " + number;
  slot.append(canvas);
  const context = canvas.getContext("2d");
  if (!context) throw Error("Não foi possível desenhar a folha.");
  const ctx = context;
  let mode = "Caneta";
  let settings = normalWriting;
  let pen = false;
  let current:
    | {
        id: number;
        stroke: Stroke;
        eraser: EraserGesture;
        shape?: ReturnType<typeof startShape>;
      }
    | undefined;
  let painter = pagePainter(ctx, canvas.width, canvas.height);
  /** Durante o gesto da borracha, os pedaços entram sobre os demais traços. */
  function visible() {
    const pieces = current?.eraser.pieces;
    return pieces?.length ? [...editor.strokes, ...pieces] : editor.strokes;
  }
  function paint() {
    painter.paint(visible(), current?.eraser.erased);
    if (current && mode !== "Borracha") painter.draw(current.stroke);
  }
  let frame: PageWindow | undefined;
  function resize() {
    const box = slot.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const next = pageWindow(
      box,
      tools.viewport.getBoundingClientRect(),
      doc.defaultView?.devicePixelRatio || 1,
      frame,
    );
    if (next === frame) return;
    frame = next;
    const { width, height, left, top, right, bottom } = next;
    canvas.width = right - left;
    canvas.height = bottom - top;
    canvas.style.left = (left / width) * 100 + "%";
    canvas.style.top = (top / height) * 100 + "%";
    canvas.style.width = (canvas.width / width) * 100 + "%";
    canvas.style.height = (canvas.height / height) * 100 + "%";
    // Alterar as dimensões do canvas já restabelece a matriz identidade.
    if (left || top) ctx.translate(-left, -top);
    painter = pagePainter(ctx, width, height, frame);
    paint();
  }
  const observer = new ResizeObserver(resize);
  observer.observe(slot);
  resize();

  /**
   * Arraste de uma forma. A prévia usa um canvas próprio sobre a folha, para
   * redimensionar sem redesenhar a escrita que está embaixo.
   */
  function startShape(kind: ShapeKind, base: Stroke, start: PointerEvent) {
    const layer = doc.createElement("canvas");
    layer.className = "ink-book-preview";
    slot.append(layer);
    const seed = Math.floor(Math.random() * 2 ** 32);
    const place = (event: PointerEvent): [number, number] => {
      const [x, y] = sample(event, slot.getBoundingClientRect());
      return [x * sheetWidth, y * sheetHeight];
    };
    const from = place(start);
    let strokes: Stroke[] = [];
    return {
      move(event: PointerEvent) {
        strokes = shapeStrokes(kind, from, place(event), seed).map(
          (points) => ({ ...base, points }),
        );
        const surface = layer.getContext("2d");
        if (!surface || !frame) return;
        // Redefinir o tamanho também limpa e acompanha uma eventual mudança.
        layer.width = canvas.width;
        layer.height = canvas.height;
        layer.style.cssText = canvas.style.cssText;
        surface.translate(-frame.left, -frame.top);
        const preview = pagePainter(surface, frame.width, frame.height);
        for (const stroke of strokes) preview.draw(stroke);
      },
      /** Retira a prévia e devolve os traços da forma. */
      finish() {
        layer.remove();
        layer.width = layer.height = 0;
        return strokes;
      },
    };
  }

  function addPoint(event: PointerEvent) {
    if (!current || event.pointerId !== current.id || !frame) return;
    const box = slot.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const raw = sample(event, box);
    const { stroke, eraser } = current;
    const point =
      mode === "Borracha"
        ? raw
        : adjustPoint(
            raw,
            stroke.points[stroke.points.length - 1],
            settings,
            pen,
          );
    const previous = stroke.points[stroke.points.length - 1] ?? point;
    stroke.points.push(point);
    if (mode === "Borracha") {
      const changed = eraser.move(editor.strokes, previous, point, box);
      if (changed.length) painter.repaint(visible(), changed, eraser.erased);
    } else if (stroke.brush || stroke.medium)
      previewNib(
        ctx,
        previous,
        point,
        stroke,
        frame.width,
        frame.height,
        tools.paper(),
      );
    else drawSegment(ctx, previous, point, stroke, frame.width, frame.height);
  }
  canvas.onpointerdown = (event) => {
    if (
      current ||
      tools.tool().mode === "Rolar" ||
      event.pointerType === "touch" ||
      event.button !== 0 ||
      !tools.begin()
    )
      return;
    const {
      color,
      width,
      mode: chosen,
      settings: preferences,
      apply,
      shape,
    } = tools.tool();
    settings = { ...preferences };
    pen = event.pointerType === "pen";
    if (apply) {
      event.preventDefault();
      const box = slot.getBoundingClientRect();
      const hit = nearestStroke(editor.strokes, sample(event, box), box);
      const target = instrument(chosen);
      if (hit && target) {
        void editor.changeInstrument(hit.strokeId, target.style);
        paint();
        tools.applied();
      }
      tools.end();
      return;
    }
    mode = chosen;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    current = {
      id: event.pointerId,
      stroke: {
        page: number,
        color,
        width,
        points: [],
        ...instrument(mode)?.style,
      },
      eraser: new EraserGesture(partialEraser()),
    };
    if (shape) current.shape = startShape(shape, current.stroke, event);
    else addPoint(event);
  };
  canvas.onpointermove = (event) => {
    if (!current || event.pointerId !== current.id) return;
    if (current.shape) return current.shape.move(event);
    const samples = event.getCoalescedEvents?.();
    if (samples?.length) samples.forEach(addPoint);
    else addPoint(event);
  };
  function finish(cancelled = false) {
    if (!current) return;
    const { stroke, eraser, shape } = current;
    current = undefined;
    if (shape) {
      const strokes = shape.finish();
      if (strokes.length && !cancelled) {
        void editor.drawAll(strokes);
        for (const entry of editor.strokes.slice(-strokes.length))
          painter.draw(entry);
        tools.shaped();
      }
      tools.end();
      return;
    }
    if (eraser.erased.size) {
      void editor.erase([...eraser.erased], eraser.pieces);
      // Os pedaços gravados substituem os provisórios na mesma posição.
      if (eraser.pieces.length) paint();
    } else if (mode !== "Borracha" && stroke.points.length) {
      // O editor já inclui a versão compactada antes da gravação assíncrona.
      void editor.draw(stroke);
      painter.repaint(editor.strokes, [stroke]);
    }
    tools.end();
  }
  canvas.onpointerup = (event) => {
    if (event.pointerId !== current?.id) return;
    if (current.shape) {
      current.shape.move(event);
      return finish();
    }
    const points = current.stroke.points;
    const last = points[points.length - 1];
    const end = sample(event, slot.getBoundingClientRect());
    if (last && (last[0] !== end[0] || last[1] !== end[1])) {
      if (mode === "Borracha") addPoint(event);
      else {
        // No levantamento, a pressão volta a zero antes da posição final.
        if (pen && !event.pressure) end[2] = last[2];
        points.push(
          adjustPoint(end, last, settings, pen && !!event.pressure, true),
        );
      }
    }
    finish();
  };
  canvas.onpointercancel = canvas.onlostpointercapture = (event) => {
    if (event.pointerId === current?.id) finish(true);
  };
  return {
    paint,
    resize,
    busy: () => !!current,
    dispose: () => {
      observer.disconnect();
      finish(true);
      canvas.remove();
      canvas.width = canvas.height = 0;
    },
  };
}
