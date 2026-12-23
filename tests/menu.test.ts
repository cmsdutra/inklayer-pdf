// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { ToolMenu } from "../src/menu";
import { DocumentState } from "../src/metrics";

const listeners: AbortController[] = [];
function mount() {
  const controller = new AbortController();
  listeners.push(controller);
  const menu = new ToolMenu(new DocumentState(), controller.signal);
  document.body.appendChild(menu.dock);
  const button = menu.dock.querySelector("button")!;
  return { menu, button };
}
afterEach(() => {
  for (const c of listeners.splice(0)) c.abort();
  localStorage.clear();
  document.body.replaceChildren();
});

it("começa recolhido e não consome o gesto que fecha o menu", () => {
  const { menu, button } = mount();
  expect(menu.panel.hidden).toBe(true);
  button.click();
  expect(button.getAttribute("aria-expanded")).toBe("true");
  menu.panel.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  expect(menu.panel.hidden).toBe(false);
  const page = document.createElement("div");
  document.body.appendChild(page);
  const start = vi.fn();
  page.addEventListener("pointerdown", start);
  expect(
    page.dispatchEvent(
      new Event("pointerdown", { bubbles: true, cancelable: true }),
    ),
  ).toBe(true);
  expect(start).toHaveBeenCalledOnce();
  expect(menu.panel.hidden).toBe(true);
});
it("lembra o lado e permite recuperar o botão pelo comando", () => {
  const { menu } = mount();
  menu.switchSide();
  menu.toggleButton();
  const next = mount();
  expect(next.menu.dock.classList.contains("inklayer-right")).toBe(true);
  expect(next.button.hidden).toBe(true);
  next.menu.toggle();
  expect(next.menu.panel.hidden).toBe(false);
  next.button.dispatchEvent(
    new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
  );
  expect(next.button.hidden).toBe(true);
  next.menu.toggle();
  next.menu.toggleButton();
  expect(next.button.hidden).toBe(false);
  expect(mount().button.hidden).toBe(false);
});
it("fica na barra do leitor, resiste à troca da barra e a devolve ao sair", () => {
  const { menu, button } = mount();
  const native = () => {
    const bar = document.createElement("div");
    bar.className = "pdf-toolbar";
    const slot = document.createElement("div");
    bar.appendChild(slot);
    document.body.appendChild(bar);
    return { bar, slot };
  };
  // Mesmo com o botão flutuante oculto, o ⋯ da barra aparece.
  menu.toggleButton();
  const first = native();
  menu.place(first);
  expect(menu.strip.parentElement).toBe(first.slot);
  expect(menu.strip.lastElementChild).toBe(button);
  expect(button.hidden).toBe(false);
  // O painel abre sob o ⋯, à direita, sem escolha anterior de lado.
  expect(menu.dock.classList.contains("inklayer-right")).toBe(true);
  // Tocar em um controle da barra não recolhe o painel aberto.
  button.click();
  menu.strip.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  expect(menu.panel.hidden).toBe(false);
  // Durante o traço, a barra inteira ignora toques.
  menu.drawing(true);
  expect(first.bar.classList.contains("inklayer-drawing")).toBe(true);
  menu.drawing(false);
  // O leitor pode recriar a barra; repetir a chamada não move nada.
  const second = native();
  menu.place(second);
  menu.place(second);
  expect(first.bar.className).toBe("pdf-toolbar");
  expect(first.slot.childElementCount).toBe(0);
  expect(menu.strip.parentElement).toBe(second.slot);
  // Sem a barra, volta ao painel flutuante.
  menu.place(undefined);
  expect(menu.strip.parentElement).toBe(menu.panel);
  expect(menu.dock.firstElementChild).toBe(button);
  menu.place(second);
  menu.destroy();
  expect(second.bar.className).toBe("pdf-toolbar");
  expect(second.slot.childElementCount).toBe(0);
});
