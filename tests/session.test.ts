// @vitest-environment jsdom
import { it, expect, vi } from "vitest";
import { Editor } from "../src/editor";
import { Session } from "../src/session";

it("separa leitura, toque e escrita, descarta cancelamentos e limpa a sessão", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const box = {
    left: 0,
    top: 0,
    right: 600,
    bottom: 800,
    width: 600,
    height: 800,
  } as DOMRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(box);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const root = document.createElement("div");
  root.innerHTML = '<div class="page" data-page-number="1"></div>';
  document.body.appendChild(root);

  const persist = vi.fn(async () => {});
  const session = new Session(
    root,
    new Editor([], "tablet", persist),
    () => {},
  );
  const input = root.querySelector<HTMLElement>(".inklayer-input")!;
  input.setPointerCapture = vi.fn();
  expect(input.hidden).toBe(true);
  const event = (type: string, pointerType = "pen") => {
    const e = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: 300,
      clientY: 200,
    });
    Object.assign(e, {
      pointerType,
      pointerId: pointerType === "touch" ? 2 : 1,
      pressure: 0.5,
    });
    return (input.hidden ? root : input).dispatchEvent(e);
  };
  expect(event("pointerdown")).toBe(true);
  const trigger = root.querySelector<HTMLButtonElement>(".inklayer-trigger")!;
  const panel = root.querySelector<HTMLElement>(".inklayer-tools")!;
  expect(panel.hidden).toBe(true);
  trigger.click();
  const buttons = panel.querySelectorAll("button");
  buttons[1].click();
  expect(input.hidden).toBe(false);
  expect(event("pointerdown", "touch")).toBe(false);
  const touch = new Event("touchstart", { bubbles: true, cancelable: true });
  expect(input.dispatchEvent(touch)).toBe(false);
  event("pointerup", "touch");
  expect(event("pointerdown")).toBe(false);
  expect(panel.hidden).toBe(true);
  expect(trigger.disabled).toBe(true);
  trigger.click();
  expect(panel.hidden).toBe(true);
  event("pointercancel");
  expect(trigger.disabled).toBe(false);
  expect(input.setPointerCapture).toHaveBeenCalledWith(1);
  expect(root.textContent).toContain("1 (pointercancel)");
  event("pointerdown");
  event("lostpointercapture");
  expect(root.textContent).toContain("2 (lostpointercapture)");
  expect(persist).not.toHaveBeenCalled();
  event("pointerdown");
  event("pointerdown", "touch");
  event("pointermove", "touch");
  event("pointerup", "touch");
  event("pointerup");
  expect(persist).toHaveBeenCalledWith([
    expect.objectContaining({
      page: 1,
      // A amostra repetida do pointerup é descartada ao gravar (simplify.ts).
      points: [[0.5, 0.25, 0.5]],
    }),
  ]);
  expect(persist).toHaveBeenCalledTimes(1);
  expect(trigger.disabled).toBe(false);
  trigger.click();
  const tool = (name: string) =>
    Array.from(buttons).find((b) => b.textContent === name)!;
  const marker = tool("Grifar");
  marker.click();
  expect(marker.getAttribute("aria-pressed")).toBe("true");
  root.querySelector<HTMLButtonElement>('[aria-label="Verde"]')!.click();
  event("pointerdown");
  event("pointerup");
  expect(persist).toHaveBeenLastCalledWith([
    expect.objectContaining({
      color: "#00805e",
      text: null,
      tool: "highlighter",
      opacity: 0.35,
      width: 0.025,
    }),
  ]);
  trigger.click();
  tool("Caneta").click();
  event("pointerdown");
  event("pointerup");
  expect(persist).toHaveBeenLastCalledWith([
    expect.objectContaining({
      color: "#2255d5",
      opacity: 1,
      width: 0.0015,
    }),
  ]);
  trigger.click();
  buttons[0].click();
  expect(marker.hidden).toBe(true);
  expect(input.hidden).toBe(true);
  expect(event("pointerdown", "touch")).toBe(true);
  session.destroy();
  expect(root.querySelector("canvas,button,.inklayer-input")).toBeNull();
  expect(event("pointerdown")).toBe(true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("escreve com a caneta em Ler e deixa o dedo com o leitor", () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 600, 800),
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const root = document.createElement("div");
  root.innerHTML = '<div class="page" data-page-number="1"></div>';
  document.body.appendChild(root);
  const page = root.querySelector<HTMLElement>(".page")!;
  const persist = vi.fn(async () => {});
  const session = new Session(
    root,
    new Editor([], "tablet", persist),
    () => {},
  );
  const input = root.querySelector<HTMLElement>(".inklayer-input")!;
  input.setPointerCapture = root.setPointerCapture = vi.fn();
  // O marca-texto guiado também captura o ponteiro na raiz.
  root.hasPointerCapture = () => false;
  const event = (target: HTMLElement, type: string, pointerType = "pen") => {
    const e = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: 300,
      clientY: 200,
    });
    Object.assign(e, {
      pointerType,
      pointerId: pointerType === "touch" ? 2 : 1,
      pressure: 0.5,
    });
    return target.dispatchEvent(e);
  };
  try {
    const touch = (type: string) =>
      page.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }));
    const button = (label: string) =>
      Array.from(root.querySelectorAll("button")).find(
        (b) => b.textContent === label,
      )!;
    const tap = (type = "pen") => {
      const accepted = event(page, "pointerdown", type);
      event(page, "pointerup", type);
      return accepted;
    };
    // Sem a opção, a caneta em Ler chega ao leitor.
    expect(tap()).toBe(true);
    expect(button("Borracha").hidden).toBe(true);
    session.routePen(true);
    expect(root.textContent).toContain("Navegação livre");
    // As ferramentas de tinta ficam no menu também em Ler.
    expect(button("Borracha").hidden).toBe(false);

    // O dedo continua com o leitor, assim como o mouse.
    expect(event(page, "pointerdown", "touch")).toBe(true);
    expect(touch("touchstart")).toBe(true);
    event(page, "pointerup", "touch");
    expect(event(page, "pointerdown", "mouse")).toBe(true);
    event(page, "pointerup", "mouse");
    expect(persist).not.toHaveBeenCalled();

    // Primeiro contato, sem aproximação: já é traço, e a rolagem é barrada.
    expect(event(page, "pointerdown")).toBe(false);
    expect(input.hidden).toBe(true);
    expect(touch("touchstart")).toBe(false);
    // A palma durante o traço não chega ao leitor.
    expect(event(page, "pointerdown", "touch")).toBe(false);
    expect(event(page, "pointermove")).toBe(false);
    event(page, "pointerup");
    expect(persist).toHaveBeenCalledTimes(1);
    // A palma ainda apoiada continua barrada depois de a caneta levantar.
    vi.advanceTimersByTime(5000);
    expect(touch("touchmove")).toBe(false);
    event(page, "pointerup", "touch");
    expect(touch("touchstart")).toBe(true);
    // Com a caneta longe, o dedo volta a navegar sem toque extra.
    expect(event(page, "pointerdown", "touch")).toBe(true);
    event(page, "pointerup", "touch");
    // O clique que a caneta gera ao levantar não abre o que está sob ela.
    expect(event(page, "click")).toBe(false);
    expect(event(page, "click", "touch")).toBe(true);

    // Um traço cancelado pelo navegador é descartado e contado.
    event(page, "pointermove");
    vi.advanceTimersByTime(20);
    event(page, "pointerdown");
    event(page, "pointercancel");
    expect(persist).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain(
      "caneta em Ler 2 (cancelados 1, sem aviso 1, palmas 1, aviso mediana 20.0",
    );

    // Outra ferramenta de leitura tem prioridade sobre a escrita.
    root.querySelector<HTMLButtonElement>(".inklayer-trigger")!.click();
    button("Marca-texto").click();
    tap();
    expect(persist).toHaveBeenCalledTimes(1);
    // O marca-texto recebeu o gesto e terminou nele.
    expect(button("Cancelar marca-texto")).toBeUndefined();
    // Tinta oculta: a caneta não escreve às cegas.
    button("Ocultar tinta").click();
    expect(tap()).toBe(true);
    button("Mostrar tinta").click();
    // A caneta no menu aciona os botões, sem desenhar.
    expect(event(button("Borracha"), "pointerdown")).toBe(true);
    event(button("Borracha"), "pointerup");
    expect(persist).toHaveBeenCalledTimes(1);

    // Escrever fixo continua usando a própria superfície.
    root.querySelector<HTMLButtonElement>(".inklayer-lock")!.click();
    expect(input.hidden).toBe(false);
    expect(root.textContent).toContain("Navegação bloqueada");
    const mode = root.querySelector<HTMLElement>(".inklayer-lock")!;
    expect(mode.getAttribute("aria-pressed")).toBe("true");
    event(input, "pointerdown");
    event(input, "pointerup");
    expect(persist).toHaveBeenCalledTimes(2);
    root.querySelector<HTMLButtonElement>(".inklayer-lock")!.click();
    session.routePen(false);
    // Sem a opção, o botão volta a nomear os modos.
    expect(mode.hidden).toBe(true);
    expect(button("Ler").getAttribute("aria-pressed")).toBe("true");
    expect(button("Escrever").getAttribute("aria-pressed")).toBe("false");
    expect(tap()).toBe(true);
    expect(persist).toHaveBeenCalledTimes(2);
  } finally {
    session.destroy();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    root.remove();
  }
});
