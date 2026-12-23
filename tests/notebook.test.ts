// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { newNotebook, NotebookStore, readNotebook } from "../src/notebook";
import { createEntry } from "../src/document";
import { mountSheet } from "../src/notebook-sheet";

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function fixture() {
  const file = { text: JSON.stringify(newNotebook()), fail: false };
  const status = vi.fn();
  const open = () =>
    new NotebookStore(
      readNotebook(file.text),
      "Teste",
      async (change) => {
        if (file.fail) throw Error("Disco cheio");
        return (file.text = change(file.text));
      },
      status,
      500,
    );
  return { open, file, status };
}
function entry() {
  return createEntry({ page: 1, points: [[0.1, 0.2, 0.4]] }, "teste");
}

it("recusa versões futuras, páginas extras, pontos inválidos e identificadores duplicados", () => {
  const book = newNotebook();
  const page = book.pages[0];
  const stroke = entry();
  for (const invalid of [
    { version: 3 },
    { pages: [{ ...page, strokes: [{ ...stroke, medium: "inválido" }] }] },
    {
      pages: [
        {
          ...page,
          strokes: [{ ...stroke, medium: "paint", brush: "fountain" }],
        },
      ],
    },
    { pages: [{ ...page, strokes: [{ ...stroke, brush: "desconhecido" }] }] },
    { pages: [page, page] },
    { id: null },
    { pages: [{ ...page, strokes: [stroke, stroke] }] },
    { pages: [{ ...page, strokes: [{ ...stroke, points: [[2, 0, 0]] }] }] },
  ])
    expect(() =>
      readNotebook(JSON.stringify({ ...book, ...invalid })),
    ).toThrow();
});

it("recupera o diário após erro e tolera a repetição da mesma gravação", async () => {
  const { file, open, status } = fixture();
  const first = open();
  const stroke = entry();
  file.fail = true;
  await first.save([stroke]);
  await first.flush();
  expect(status).toHaveBeenLastCalledWith(expect.stringContaining("Falha"));
  file.fail = false;
  const recovered = open();
  expect(recovered.initial).toEqual([stroke]);
  await recovered.flush();
  await first.flush();
  expect(readNotebook(file.text).pages[0].strokes).toEqual([stroke]);
  expect(localStorage.length).toBe(1);
});

it("preserva traços de outra aba e recusa sobrescrever um caderno substituído", async () => {
  const { file, open, status } = fixture();
  const a = open(),
    b = open();
  const left = entry(),
    right = entry();
  await a.save([left]);
  await b.save([right]);
  await Promise.all([a.flush(), b.flush()]);
  expect(open().initial).toEqual([left, right]);
  const other = JSON.stringify(newNotebook());
  file.text = other;
  await a.save([entry()]);
  await a.flush();
  expect(file.text).toBe(other);
  expect(status).toHaveBeenLastCalledWith(expect.stringContaining("Falha"));
});

it.each(["Caneta", "Tinteiro", "Pincel", "Lápis"])(
  "%s ignora a palma e conserva o instrumento ao salvar, apagar e desfazer",
  async (pen) => {
    vi.useFakeTimers();
    const { open, file } = fixture();
    const store = open();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
      save: vi.fn(),
      restore: vi.fn(),
      clearRect: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      closePath: vi.fn(),
      fill: vi.fn(),
    } as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(
      new DOMRect(0, 0, 210, 297),
    );
    const root = document.createElement("div");
    const sheet = mountSheet(root, store, document.createElement("button"));
    const canvas = root.querySelector("canvas")!;
    canvas.setPointerCapture = vi.fn();
    function gesture(pointerType: string) {
      for (const type of ["pointerdown", "pointermove", "pointerup"]) {
        const event = new MouseEvent(type, {
          clientX: type === "pointerdown" ? 21 : 42,
          clientY: 30,
        });
        Object.assign(event, { pointerId: 1, pointerType, pressure: 0.4 });
        canvas.dispatchEvent(event);
      }
    }
    expect(root.querySelectorAll(".ink-book-instruments button")).toHaveLength(
      4,
    );
    click(pen);
    root.querySelector<HTMLButtonElement>(".inklayer-swatch")!.click();
    expect(
      root.querySelector('.ink-book-instruments [aria-pressed="true"]')
        ?.textContent,
    ).toBe(pen);
    gesture("touch");
    expect(
      root.querySelector<HTMLButtonElement>('[aria-label="Desfazer"]')!
        .disabled,
    ).toBe(true);
    gesture("pen");
    await vi.advanceTimersByTimeAsync(510);
    const strokes = readNotebook(file.text).pages[0].strokes;
    expect(strokes).toHaveLength(1);
    expect(strokes[0].brush).toBe(pen === "Tinteiro" ? "fountain" : undefined);
    expect(strokes[0].medium).toBe(
      pen === "Pincel" ? "paint" : pen === "Lápis" ? "graphite" : undefined,
    );
    expect(strokes[0].points[0][0]).toEqual(0.1);
    function click(name: string) {
      root
        .querySelector<HTMLButtonElement>('[aria-label="' + name + '"]')!
        .click();
    }
    click("Recolher barras");
    const tools = root.querySelector<HTMLElement>(".ink-book-tools")!;
    const navigation = root.querySelector<HTMLElement>(".ink-book-navigation")!;
    expect(tools.hidden && navigation.hidden).toBe(true);
    click("Mostrar barras");
    expect(tools.hidden || navigation.hidden).toBe(false);
    expect(root.querySelector("canvas")).toBe(canvas);
    click("Borracha");
    gesture("mouse");
    await store.flush();
    expect(open().initial[0].deletedAt).toBeTruthy();
    click("Desfazer");
    await store.flush();
    expect(open().initial[0].deletedAt).toBeNull();
    sheet.dispose();
    await store.flush();
    expect(open().initial[0].revision).toBe(3);
    expect(open().initial[0].brush).toBe(strokes[0].brush);
    expect(open().initial[0].medium).toBe(strokes[0].medium);
    expect(root.childElementCount).toBe(0);
  },
);

it("recupera antes do temporizador e conserva o gesto feito durante a gravação", async () => {
  const { file, open } = fixture();
  const a = entry(),
    b = entry();
  let release!: () => void;
  let started!: () => void;
  const inFlight = new Promise<void>((resolve) => {
    started = resolve;
  });
  const writing = new Promise<void>((resolve) => {
    release = resolve;
  });
  const store = new NotebookStore(
    readNotebook(file.text),
    "Teste",
    async (change) => {
      const next = change(file.text);
      started();
      await writing;
      return (file.text = next);
    },
    vi.fn(),
    500,
  );
  await store.save([a]);
  const pending = store.flush();
  await inFlight;
  await store.save([b]);
  release();
  await pending;
  expect(readNotebook(file.text).pages[0].strokes).toEqual([a]);
  const reopened = open();
  expect(reopened.initial).toEqual([a, b]);
  await reopened.flush();
  await store.flush();
  expect(readNotebook(file.text).pages[0].strokes).toEqual([a, b]);
});

it("abre um diário com lista simples de traços e só muda a versão ao adicionar a segunda folha", async () => {
  const { open, file } = fixture();
  const original = readNotebook(file.text);
  const first = original.pages[0];
  const stroke = entry();
  localStorage.setItem(
    "inklayer-pdf:Teste:notebook:" + original.id + ":" + first.id + ":antigo",
    JSON.stringify([stroke]),
  );
  const store = open();
  await store.flush();
  expect(readNotebook(file.text).version).toBe(1);
  expect(store.appendPage()).toBe(2);
  await store.flush();
  const updated = readNotebook(file.text);
  expect(updated.version).toBe(2);
  expect(updated.pages[0]).toEqual({ ...first, strokes: [stroke] });
  expect(updated.pages[1].strokes).toEqual([]);
  expect(updated.pages[1].id).not.toBe(first.id);
});

it("separa as folhas acrescentadas na mesma posição por abas concorrentes", async () => {
  const { open, file } = fixture();
  const left = open(),
    right = open();
  const a = { ...entry(), page: left.appendPage() };
  const b = { ...entry(), page: right.appendPage() };
  await left.save([a]);
  await right.save([b]);
  await right.flush();
  await left.flush();
  const again = readNotebook(file.text);
  expect(again.pages.map((p) => p.id)).toEqual([
    left.pages[0].id,
    right.pages[1].id,
    left.pages[1].id,
  ]);
  expect(again.pages.map((p) => p.strokes)).toEqual([
    [],
    [b],
    [{ ...a, page: 3 }],
  ]);
});

it("recupera folhas vazias e manuscritas sem duplicar após uma interrupção", async () => {
  const { open, file } = fixture();
  const first = open();
  first.appendPage();
  const stroke = { ...entry(), page: first.appendPage() };
  await first.save([stroke]);
  file.fail = true;
  await first.flush();
  file.fail = false;
  const second = open();
  await second.flush();
  await first.flush();
  const restored = readNotebook(file.text);
  expect(restored.pages.map((p) => p.id)).toEqual(first.pages.map((p) => p.id));
  expect(restored.pages.map((p) => p.strokes)).toEqual([[], [], [stroke]]);
  for (const invalid of [
    [restored.pages[0], restored.pages[0]],
    [restored.pages[0], restored.pages[2]],
    [],
  ])
    expect(() =>
      readNotebook(JSON.stringify({ ...restored, pages: invalid })),
    ).toThrow();
});

it("mantém apenas as superfícies visíveis ao percorrer 500 folhas e navegar pelas setas", async () => {
  const { open, file } = fixture();
  const pages = Array.from({ length: 500 }, () => newNotebook().pages[0]);
  file.text = JSON.stringify({ ...newNotebook(), version: 2, pages });
  const store = open();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    clearRect: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(200);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const slot = this.closest<HTMLElement>(".ink-book-page");
      const y = slot
        ? (Number(slot.dataset.page) - 1) * 313 -
          slot.closest<HTMLElement>(".ink-book-scroll")!.scrollTop
        : 0;
      return new DOMRect(0, y, 210, 297);
    },
  );
  const root = document.createElement("div");
  const sheet = mountSheet(root, store, document.createElement("button"));
  const view = root.querySelector<HTMLElement>(".ink-book-scroll")!;
  const visible = () =>
    Array.from(
      root.querySelectorAll("canvas"),
      (c) => c.parentElement!.dataset.page,
    );
  expect(visible()).toEqual(["1"]);
  const original = root.querySelector("canvas")!;
  view.scrollTop = 313 * 498 + 200;
  view.dispatchEvent(new Event("scroll"));
  expect(visible()).toEqual(["499", "500"]);
  expect(original.width).toBe(0);
  root
    .querySelector<HTMLButtonElement>('[aria-label="Próxima folha"]')!
    .click();
  expect(visible()).toEqual(["500"]);
  root
    .querySelector<HTMLButtonElement>('[aria-label="Adicionar folha"]')!
    .click();
  expect(visible()).toEqual(["501"]);
  root
    .querySelector<HTMLButtonElement>('[aria-label="Folha anterior"]')!
    .click();
  expect(visible()).toEqual(["500"]);
  sheet.dispose();
  await store.flush();
  expect(readNotebook(file.text).pages).toHaveLength(501);
});

it("troca o fundo por folha, mantém a tinta e recupera a última escolha do diário", async () => {
  const { open, file } = fixture();
  const store = open();
  const stroke = entry();
  await store.save([stroke]);
  store.setPaper(1, "ruled");
  store.appendPage("ruled");
  store.setPaper(2, "grid");
  store.setPaper(2, "dots");
  const recovered = open();
  expect(recovered.pages.map((p) => p.paper?.value)).toEqual(["ruled", "dots"]);
  await recovered.flush();
  await store.flush();
  const other = open();
  other.setPaper(1, "plain");
  await other.flush();
  const book = readNotebook(file.text);
  expect(book.pages[0].strokes).toEqual([stroke]);
  expect(book.pages.map((p) => p.paper?.value)).toEqual(["plain", "dots"]);
  expect(() =>
    readNotebook(file.text.replace('"dots"', '"invalid"')),
  ).toThrow();
});

it("guarda a cor do papel à parte do padrão, no diário e nas folhas novas", async () => {
  const { open, file } = fixture();
  const store = open();
  store.setPaper(1, "grid");
  store.setTint(1, "gray");
  store.setTint(1, "pollen");
  store.appendPage("grid", "pollen");
  const recovered = open();
  expect(recovered.pages.map((p) => [p.paper?.value, p.tint?.value])).toEqual([
    ["grid", "pollen"],
    ["grid", "pollen"],
  ]);
  await recovered.flush();
  await store.flush();
  const saved = file.text;
  open().setTint(2, "pollen");
  // Repetir a cor atual não cria revisões.
  expect(localStorage.length).toBe(1);
  const other = open();
  other.setTint(2, "white");
  await other.flush();
  expect(readNotebook(file.text).pages[1].tint?.value).toBe("white");
  expect(() => readNotebook(saved.replace(/"pollen"/g, '"toString"'))).toThrow(
    "Cor de folha",
  );
});

it("mostra pares de folhas, troca o instrumento à direita e preserva a última folha ímpar", async () => {
  const { file, open } = fixture();
  const pages = Array.from({ length: 5 }, () => newNotebook().pages[0]);
  const stroke = { ...entry(), page: 2 };
  pages[1].strokes.push(stroke);
  file.text = JSON.stringify({ ...newNotebook(), version: 2, pages });
  const store = open();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    clearRect: vi.fn(),
    beginPath: vi.fn(),
    moveTo: vi.fn(),
    lineTo: vi.fn(),
    arc: vi.fn(),
    closePath: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    translate: vi.fn(),
  } as unknown as CanvasRenderingContext2D);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(250);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function (this: HTMLElement) {
      const slot = this.closest<HTMLElement>(".ink-book-page");
      if (!slot) return new DOMRect(0, 0, 436, 250);
      const columns = slot.parentElement!.classList.contains("is-spread")
        ? 2
        : 1;
      const index = Number(slot.dataset.page) - 1;
      const scroll = slot.closest<HTMLElement>(".ink-book-scroll")!;
      return new DOMRect(
        (index % columns) * 226,
        Math.floor(index / columns) * 313 - scroll.scrollTop,
        210,
        297,
      );
    },
  );
  const root = document.createElement("div");
  const sheet = mountSheet(root, store, document.createElement("button"));
  const click = (name: string) =>
    root
      .querySelector<HTMLButtonElement>('[aria-label="' + name + '"]')!
      .click();
  const visible = () =>
    Array.from(
      root.querySelectorAll("canvas"),
      (c) => c.parentElement!.dataset.page,
    );
  const selected = () =>
    root.querySelector<HTMLElement>('[aria-current="page"]')!.dataset.page;
  click("Duas folhas lado a lado");
  expect(visible()).toEqual(["1", "2"]);
  click("Pincel");
  click("Aplicar instrumento a um traço");
  const event = new MouseEvent("pointerdown", { clientX: 247, clientY: 59 });
  Object.assign(event, { pointerType: "pen", pointerId: 1 });
  root.querySelectorAll("canvas")[1].dispatchEvent(event);
  expect(selected()).toBe("2");
  await store.flush();
  expect(open().pages[1].strokes[0].medium).toBe("paint");
  click("Desfazer");
  await store.flush();
  expect(open().pages[1].strokes[0].medium).toBeUndefined();
  click("Próxima folha");
  expect(visible()).toEqual(["3", "4"]);
  sheet.go(5);
  expect(visible()).toEqual(["5"]);
  click("Duas folhas lado a lado");
  expect(selected()).toBe("5");
  expect(visible()).toEqual(["5"]);
  click("Ajustes de escrita");
  const slider = root.querySelector<HTMLInputElement>(
    '[aria-label="Estabilização"]',
  )!;
  slider.value = "68";
  slider.dispatchEvent(new Event("input"));
  slider.dispatchEvent(new Event("change"));
  expect(open().writing.steady).toBe(68);
  sheet.dispose();
});
