// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { setupZoom, zoomAnchor } from "../src/notebook-zoom";

it("mantém o ponto da folha sob a pinça com erro menor que meio pixel", () => {
  const before = new DOMRect(12, -340, 710, 1004);
  const from = { x: 186.8, y: 321.2 },
    to = { x: 212, y: 284 };
  for (const scale of [0.5, 1, 2.5]) {
    const after = new DOMRect(32, -1200, 710 * scale, 1004 * scale);
    const delta = zoomAnchor(before, after, from, to);
    for (const [rendered, expected] of [
      [after.x + (from.x - before.x) * scale - delta.x, to.x],
      [after.y + (from.y - before.y) * scale - delta.y, to.y],
    ])
      expect(Math.abs(rendered - expected)).toBeLessThan(0.5);
  }
});

it("ignora a palma durante a escrita, amplia com pinça em Rolar e limita o zoom", () => {
  const view = document.createElement("div"),
    slot = document.createElement("div");
  slot.getBoundingClientRect = () => new DOMRect(0, 0, 210, 297);
  view.setPointerCapture = vi.fn();
  let enabled = false;
  const { controls } = setupZoom(
    view,
    [slot],
    { active: () => enabled, accepts: () => true },
    () => true,
    vi.fn(),
  );
  const [minus, fit, plus] = controls.querySelectorAll("button");
  function pinch() {
    for (const [type, id, x] of [
      ["pointerdown", 1, 10],
      ["pointerdown", 2, 60],
      ["pointermove", 2, 110],
      ["pointerup", 1, 10],
      ["pointerup", 2, 110],
    ] as const) {
      const event = new MouseEvent(type, { clientX: x, clientY: 80 });
      Object.assign(event, { pointerId: id, pointerType: "touch" });
      view.dispatchEvent(event);
    }
  }
  pinch();
  expect(fit.textContent).toBe("100%");
  enabled = true;
  pinch();
  expect(fit.textContent).toBe("200%");
  for (let i = 0; i < 20; i++) plus.click();
  expect(fit.textContent).toBe("300%");
  for (let i = 0; i < 20; i++) minus.click();
  expect(fit.textContent).toBe("50%");
  fit.click();
  expect(fit.textContent).toBe("100%");
});
