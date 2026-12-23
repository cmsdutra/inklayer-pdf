// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { HeaderActions } from "../src/header-actions";

it("mostra desfazer, refazer e cadernos no cabeçalho e os remove ao sair", () => {
  const header = document.createElement("div");
  const view = {
    // Como no Obsidian, cada ação entra antes das anteriores.
    addAction: (_icon: string, title: string, run: () => void) => {
      const b = document.createElement("button");
      b.title = title;
      b.onclick = run;
      header.prepend(b);
      return b;
    },
  };
  const step = vi.fn();
  const notebooks = vi.fn();
  let undo = false;
  const actions = new HeaderActions(view as never, {
    step,
    notebooks,
    available: (direction) => direction === "undo" && undo,
  });
  const buttons = [...header.querySelectorAll("button")];
  expect(buttons.map((b) => b.title)).toEqual([
    "Desfazer",
    "Refazer",
    "Caderno deste PDF",
  ]);
  expect(buttons[0].getAttribute("aria-disabled")).toBe("true");
  undo = true;
  actions.update();
  expect(buttons[0].getAttribute("aria-disabled")).toBe("false");
  expect(buttons[1].getAttribute("aria-disabled")).toBe("true");
  for (const b of buttons) b.click();
  expect(step.mock.calls).toEqual([["undo"], ["redo"]]);
  expect(notebooks).toHaveBeenCalledOnce();
  actions.destroy();
  expect(header.childElementCount).toBe(0);
});
