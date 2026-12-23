// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { newNotebook, NotebookStore, readNotebook } from "../src/notebook";
import { mountSheet } from "../src/notebook-sheet";
import { palmUndo } from "../src/notebook-zoom";
import { hoverHold, palmGrace } from "../src/pen-routing";

let now = 10_000;
let sheet: ReturnType<typeof mountSheet>;
let store: NotebookStore;
let root: HTMLElement;
let view: HTMLElement;

/** Folha A4 de 210 × 297 px que acompanha a rolagem, como no navegador. */
function mount(automatic = true) {
  let text = JSON.stringify(newNotebook());
  store = new NotebookStore(
    readNotebook(text),
    "Teste",
    async (change) => (text = change(text)),
    vi.fn(),
    500,
  );
  vi.spyOn(store, "save");
  root = document.createElement("div");
  document.body.append(root);
  sheet = mountSheet(
    root,
    store,
    document.createElement("button"),
    undefined,
    undefined,
    automatic,
  );
  view = root.querySelector<HTMLElement>(".ink-book-scroll")!;
  view.scrollTop = 100;
}
const canvas = () => root.querySelector("canvas")!;
const roll = () => root.querySelector<HTMLButtonElement>("button")!;
/** Cada traço concluído gera uma gravação. */
const strokes = () => vi.mocked(store.save).mock.calls.length;
const zoom = () =>
  root.querySelector('[aria-label="Ajustar à largura"]')!.textContent;

function send(
  pointerType: string,
  type: string,
  y = 80,
  id = pointerType === "touch" ? 2 : 1,
  target: EventTarget = canvas(),
  x = 50,
) {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    buttons: type === "pointerdown" ? 1 : 0,
  });
  target.dispatchEvent(
    Object.assign(event, { pointerType, pointerId: id, pressure: 0.5 }),
  );
}
function write(pointerType = "pen") {
  send(pointerType, "pointerdown", 80);
  send(pointerType, "pointerup", 95);
}
/** Arrasta um dedo 30 px para cima e informa quanto a folha rolou. */
function drag() {
  const before = view.scrollTop;
  send("touch", "pointerdown", 80);
  send("touch", "pointermove", 50);
  send("touch", "pointerup", 50);
  return view.scrollTop - before;
}

beforeEach(() => {
  now = 10_000;
  vi.spyOn(performance, "now").mockImplementation(() => now);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(
    new Proxy({} as CanvasRenderingContext2D, {
      get: (target, key) => Reflect.get(target, key) ?? vi.fn(),
      set: (target, key, value) => Reflect.set(target, key, value),
    }) as never,
  );
  HTMLElement.prototype.setPointerCapture = vi.fn();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const scroll = this.closest<HTMLElement>(".ink-book-scroll");
      const inside = scroll && scroll !== this;
      return new DOMRect(0, inside ? -scroll.scrollTop : 0, 210, 297);
    },
  );
});
afterEach(async () => {
  sheet.dispose();
  await store.flush();
  root.remove();
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("escreve com a caneta e o mouse e navega com o dedo sem trocar de modo", () => {
  mount();
  write();
  expect(strokes()).toBe(1);
  now += palmGrace + 1;
  expect(drag()).toBe(30);
  write("mouse");
  expect(strokes()).toBe(2);
  send("touch", "pointerdown", 80, 2, canvas(), 10);
  send("touch", "pointerdown", 80, 3, canvas(), 60);
  send("touch", "pointermove", 80, 3, canvas(), 110);
  expect(zoom()).toBe("200%");
});

it("ignora a palma com a caneta por perto até ela levantar", () => {
  mount();
  send("pen", "pointermove");
  send("touch", "pointerdown", 80);
  now += hoverHold + 1;
  send("touch", "pointermove", 20);
  expect(view.scrollTop).toBe(100);
  send("touch", "pointerup", 20);
  expect(drag()).toBe(30);
  send("pen", "pointerdown");
  now += 60_000;
  expect(drag()).toBe(0);
  send("pen", "pointerup");
  expect(drag()).toBe(0);
  now += palmGrace + 1;
  expect(drag()).toBe(30);
});

it("libera o dedo quando a caneta levanta fora da folha sem captura", () => {
  mount();
  // Aplicar um instrumento é um toque único, que não captura o ponteiro.
  root
    .querySelector<HTMLButtonElement>(
      '[aria-label="Aplicar instrumento a um traço"]',
    )!
    .click();
  send("pen", "pointerdown");
  now += 60_000;
  expect(drag()).toBe(0);
  send("pen", "pointerup", 80, 1, document);
  now += palmGrace + 1;
  expect(drag()).toBe(30);
});

it("desfaz o deslocamento e o zoom da palma que chegou pouco antes da caneta", () => {
  mount();
  send("touch", "pointerdown", 80, 2, canvas(), 10);
  send("touch", "pointermove", 60, 2, canvas(), 10);
  send("touch", "pointerdown", 60, 3, canvas(), 60);
  send("touch", "pointermove", 60, 3, canvas(), 110);
  expect(zoom()).toBe("200%");
  now += palmUndo;
  send("pen", "pointerdown");
  expect(view.scrollTop).toBe(100);
  expect(zoom()).toBe("100%");
  // A palma continua apoiada durante e depois do traço.
  send("touch", "pointermove", 10);
  send("pen", "pointerup", 95);
  now += 5000;
  send("touch", "pointermove", 0);
  expect(view.scrollTop).toBe(100);
  expect(strokes()).toBe(1);
});

it("mantém a posição quando a rolagem já era antiga ou a folha sairia da ponta", () => {
  mount();
  send("touch", "pointerdown", 80);
  send("touch", "pointermove", 50);
  now += palmUndo + 1;
  send("pen", "pointerdown");
  expect(view.scrollTop).toBe(130);
  send("pen", "pointerup");
  send("touch", "pointerup");
  now += palmGrace + 1;
  // A folha vai de -30 a 267 px após a rolagem e terminava em 167 px antes.
  view.scrollTop = 130;
  send("touch", "pointerdown", 80);
  send("touch", "pointermove", 180);
  expect(view.scrollTop).toBe(30);
  send("pen", "pointerdown", 250);
  expect(view.scrollTop).toBe(30);
});

it("bloqueia o dedo no cadeado e mantém a caneta e o mouse", () => {
  mount();
  expect(roll().dataset.icon).toBe("lock-open");
  roll().click();
  expect(roll().dataset.icon).toBe("lock");
  expect(roll().getAttribute("aria-pressed")).toBe("true");
  expect(drag()).toBe(0);
  write();
  write("mouse");
  expect(strokes()).toBe(2);
  // Trocar de ferramenta não altera o cadeado.
  root.querySelector<HTMLButtonElement>('[aria-label="Borracha"]')!.click();
  expect(roll().getAttribute("aria-pressed")).toBe("true");
  roll().click();
  now += palmGrace + 1;
  expect(drag()).toBe(30);
});

it("aplica a opção ao caderno aberto e preserva o modo manual sem ela", () => {
  mount(false);
  expect(roll().title).toBe("Rolar");
  expect(drag()).toBe(0);
  roll().click();
  expect(drag()).toBe(30);
  write();
  expect(strokes()).toBe(0);
  now += palmGrace + 1;
  sheet.setAutomatic(true);
  write();
  expect(strokes()).toBe(1);
  sheet.setAutomatic(false);
  expect(roll().dataset.icon).toBe("hand");
  expect(roll().getAttribute("aria-pressed")).toBe("false");
  now += palmGrace + 1;
  expect(drag()).toBe(0);
});
