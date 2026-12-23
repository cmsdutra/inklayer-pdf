// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { guide } from "../src/guided";
import type { Stroke } from "../src/ink";
import { PdfViewerAdapter } from "../src/viewer";
import { citation } from "../src/citation";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

it.each([0.5, 1, 2.5])(
  "agrupa fragmentos e linhas em arrasto inverso com zoom %s",
  (zoom) => {
    const nodes = ["Fluxo", " de", "caixa"].map((s) =>
      document.createTextNode(s),
    );
    const page = new DOMRect(10, 10, 200 * zoom, 200 * zoom);
    class MeasuredRange extends Range {
      getBoundingClientRect() {
        const i = nodes.indexOf(this.startContainer as Text);
        return new DOMRect(
          10 + ((i === 1 ? 50 : 0) + this.startOffset * 10) * zoom,
          10 + (i === 2 ? 60 : 20) * zoom,
          (this.endOffset - this.startOffset) * 10 * zoom,
          20 * zoom,
        );
      }
    }
    vi.spyOn(document, "createRange").mockImplementation(
      () => new MeasuredRange(),
    );
    const draw = guide(
      nodes,
      page,
      10 + 50 * zoom,
      10 + 70 * zoom,
      (node, offset) => ({ index: nodes.indexOf(node), offset }),
    )!;
    const stroke: Stroke = { page: 6, points: [] };
    draw(stroke, 10, 10 + 30 * zoom);
    expect(stroke.text).toBe("Fluxo de caixa");
    expect(stroke.rects).toEqual([
      [0, 0.1, 0.4, 0.1],
      [0, 0.3, 0.25, 0.1],
    ]);
    expect(stroke.selection).toEqual([0, 0, 2, 5]);
    draw(stroke, 10 + 50 * zoom, 10 + 70 * zoom);
    expect(stroke.text).toBe("");
    expect(stroke.rects).toEqual([]);
    expect(stroke.selection).toBeUndefined();
    expect(guide([], page, 10, 10, () => undefined)).toBeUndefined();
  },
);

it("recupera a citação de um grifo visível pelo toque na segunda linha", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 200, 200),
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const root = document.createElement("div");
  root.innerHTML =
    '<div class="page" data-page-number="6"><span>texto</span></div>';
  document.body.append(root);
  const viewer = new PdfViewerAdapter(root, [
    {
      page: 6,
      points: [],
      text: "Fluxo de caixa",
      rects: [
        [0, 0.1, 0.4, 0.1],
        [0, 0.3, 0.25, 0.1],
      ],
      selection: [0, 0, 2, 5],
      strokeId: "grifo",
    },
  ]);
  const event = new MouseEvent("click", { clientX: 30, clientY: 68 });
  root.querySelector("span")!.dispatchEvent(event);
  const found = viewer.highlightAt(event)!;
  expect(found.strokeId).toBe("grifo");
  expect(
    citation("Exemplo.pdf", {
      page: found.page,
      text: found.text!,
      selection: found.selection,
    }),
  ).toContain("Fluxo de caixa\n> \\- [[Exemplo.pdf#page=6&selection=0,0,2,5");
  // Fora dos retângulos, nada é encontrado.
  const outside = new MouseEvent("click", { clientX: 150, clientY: 68 });
  root.querySelector("span")!.dispatchEvent(outside);
  expect(viewer.highlightAt(outside)).toBeUndefined();
  viewer.invisible = true;
  expect(viewer.highlightAt(event)).toBeUndefined();
  viewer.destroy();
});
