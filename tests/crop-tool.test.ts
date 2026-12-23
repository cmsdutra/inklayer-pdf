// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { AreaCrop } from "../src/crop-tool";
import { Editor } from "../src/editor";
import { Session } from "../src/session";
import { PdfViewerAdapter } from "../src/viewer";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function stubLayout() {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  // Página de 600 × 800 px a partir da origem da tela.
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    left: 0,
    top: 0,
    right: 600,
    bottom: 800,
    width: 600,
    height: 800,
  } as DOMRect);
}

function pointer(
  target: EventTarget,
  type: string,
  x: number,
  y: number,
  pointerId = 1,
) {
  const e = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
  });
  Object.assign(e, { pointerId, pointerType: "touch" });
  target.dispatchEvent(e);
  return e;
}

it("desenha a área em porcentagens, entrega a região e encerra o modo", () => {
  stubLayout();
  const root = document.createElement("div");
  root.innerHTML =
    '<div class="page" data-page-number="2"><span class="textLayer">x</span></div>';
  document.body.append(root);
  const viewer = new PdfViewerAdapter(root, []);
  const finish = vi.fn();
  const controller = new AbortController();
  const crop = new AreaCrop(
    root,
    controller.signal,
    (t) => viewer.pageAt(t),
    finish,
  );
  const page = root.querySelector(".page")!;
  // Fora do modo, o leitor recebe o gesto normalmente.
  expect(pointer(page, "pointerdown", 60, 80).defaultPrevented).toBe(false);
  crop.toggle();
  expect(crop.active()).toBe(true);
  expect(pointer(page, "pointerdown", 420, 400).defaultPrevented).toBe(true);
  // Um segundo dedo não reinicia nem amplia a área.
  pointer(page, "pointerdown", 0, 0, 2);
  pointer(root, "pointermove", 60, 80);
  const box = page.querySelector<HTMLElement>(".inklayer-crop-box")!;
  expect(box.style.left).toBe("10%");
  expect(box.style.top).toBe("10%");
  expect(box.style.width).toBe("60%");
  expect(box.style.height).toBe("40%");
  pointer(root, "pointerup", 60, 80);
  expect(finish).toHaveBeenCalledWith({ element: page, number: 2 }, [
    0.1,
    0.1,
    0.6,
    expect.closeTo(0.4),
  ]);
  expect(crop.active()).toBe(false);
  expect(page.querySelector(".inklayer-crop-box")).toBeNull();
  // O clique que o navegador dispara após soltar não chega ao leitor.
  const click = vi.fn();
  root.addEventListener("click", click);
  page.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(click).not.toHaveBeenCalled();
  page.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  expect(click).toHaveBeenCalledTimes(1);

  // Cancelar no meio do arrasto não entrega nada.
  crop.toggle();
  pointer(page, "pointerdown", 0, 0);
  pointer(root, "pointercancel", 0, 0);
  expect(page.querySelector(".inklayer-crop-box")).toBeNull();
  expect(finish).toHaveBeenCalledTimes(1);
  controller.abort();
  expect(crop.active()).toBe(false);
});

it("pede nova tentativa sem bitmap do leitor e recorta só a proporção da página", () => {
  stubLayout();
  const root = document.createElement("div");
  root.innerHTML = '<div class="page" data-page-number="1"></div>';
  document.body.append(root);
  const viewer = new PdfViewerAdapter(root, []);
  const page = root.querySelector<HTMLElement>(".page")!;
  expect(viewer.crop(page, [0, 0, 0.5, 0.5])).toMatch(/Aguarde/);
  // Canvas de detalhe com outra proporção não serve como página inteira.
  const detail = document.createElement("canvas");
  detail.width = 900;
  detail.height = 300;
  page.append(detail);
  expect(viewer.crop(page, [0, 0, 0.5, 0.5])).toMatch(/Aguarde/);
  const full = document.createElement("canvas");
  full.width = 1200;
  full.height = 1600;
  page.append(full);
  // Caixas próprias de cada canvas, sem mexer no espião do protótipo.
  full.getBoundingClientRect = () => ({ width: 600, height: 800 }) as DOMRect;
  detail.getBoundingClientRect = () => ({ width: 300, height: 100 }) as DOMRect;
  expect(viewer.crop(page, [0, 0, 0.001, 0.5])).toMatch(/área maior/);
  const drawImage = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    save() {},
    restore() {},
    translate() {},
    drawImage,
  } as unknown as CanvasRenderingContext2D);
  const result = viewer.crop(page, [0.25, 0.5, 0.5, 0.25]);
  expect(result).toBeInstanceOf(HTMLCanvasElement);
  expect([
    (result as HTMLCanvasElement).width,
    (result as HTMLCanvasElement).height,
  ]).toEqual([600, 400]);
  expect(drawImage).toHaveBeenCalledWith(full, 0, 0);
  expect(viewer.pageAt(document.body)).toBeUndefined();
});

it("oferece o recorte só em Ler e cancela o marca-texto", () => {
  stubLayout();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  const root = document.createElement("div");
  root.innerHTML = '<div class="page" data-page-number="1"></div>';
  document.body.append(root);
  const session = new Session(
    root,
    new Editor([], "tablet", async () => {}),
    () => {},
  );
  root.querySelector<HTMLButtonElement>(".inklayer-trigger")!.click();
  const button = (label: string) =>
    [...root.querySelectorAll("button")].find((b) => b.textContent === label)!;
  button("Marca-texto").click();
  expect(root.classList.contains("inklayer-marking")).toBe(true);
  root.querySelector<HTMLButtonElement>(".inklayer-trigger")!.click();
  button("Recortar área").click();
  expect(root.classList.contains("inklayer-marking")).toBe(false);
  expect(root.classList.contains("inklayer-cropping")).toBe(true);
  expect(button("Cancelar recorte").getAttribute("aria-pressed")).toBe("true");
  button("Cancelar recorte").click();
  expect(root.classList.contains("inklayer-cropping")).toBe(false);
  session.toggleCrop();
  button("Escrever").click();
  expect(root.classList.contains("inklayer-cropping")).toBe(false);
  expect(button("Recortar área").hidden).toBe(true);
  session.toggleCrop();
  expect(root.classList.contains("inklayer-cropping")).toBe(false);
  session.destroy();
});
