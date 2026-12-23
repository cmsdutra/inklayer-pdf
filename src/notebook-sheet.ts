import { writingPanel } from "./writing";
import { instrument, instruments } from "./instruments";
import { setupZoom } from "./notebook-zoom";
import { trackPen } from "./notebook-pen";
import { setIcon } from "obsidian";
import { Editor } from "./editor";
import type { NotebookStore } from "./notebook";
import { mountPage } from "./notebook-page";
import { papers, tints, type Paper, type Tint } from "./notebook-properties";
import { partialEraser, setPartialEraser } from "./eraser";
import { eraserPopover, popover } from "./popover";
import { shapeIcon, shapes, type ShapeKind } from "./shapes";
import { palette } from "./palette";

/** Superfície independente do PDF.js. Por padrão, somente Rolar aceita gestos
 * de toque, para que a palma não arraste a folha durante a escrita. Com
 * `automatic`, a caneta escreve e o dedo navega sem trocar de modo,
 * e um cadeado no lugar de Rolar bloqueia a navegação quando preciso. */
export function mountSheet(
  root: HTMLElement,
  store: NotebookStore,
  status: HTMLButtonElement,
  /** PDFs vinculados: abrir o da folha indicada e editar os vínculos. */
  links?: {
    open: (number: number, button: HTMLElement) => void;
    manage: (number: number) => void;
  },
  organize?: (number: number) => void,
  automatic = false,
) {
  const doc = root.ownerDocument;
  const bar = doc.createElement("div");
  bar.className = "ink-book-tools";
  const viewport = doc.createElement("div");
  viewport.className = "ink-book-scroll";
  const grid = doc.createElement("div");
  grid.className = "ink-book-grid";
  viewport.append(grid);
  let columns = 1;
  let applying = false;
  const navigation = doc.createElement("div");
  navigation.className = "ink-book-navigation";
  root.replaceChildren(bar, viewport, navigation);
  const editors = new Map<number, Editor>();
  const slots: HTMLElement[] = [];
  const mounted = new Map<number, ReturnType<typeof mountPage>>();
  let selected = 1;
  let writing = false;
  /** Cadeado fechado: o dedo não navega. Só vale com `automatic`. */
  let locked = false;
  function editorFor(number: number) {
    let editor = editors.get(number);
    if (!editor) {
      editor = new Editor(
        store.pages[number - 1].strokes,
        store.device,
        (entries) => store.save(entries),
      );
      editors.set(number, editor);
    }
    return editor;
  }
  let color = palette()[0].color;
  let mode = "Caneta";
  let pen = mode;

  function button(label: string, icon: string, action: () => void) {
    const el = doc.createElement("button");
    el.title = label;
    el.setAttribute("aria-label", label);
    if (icon) setIcon(el, icon);
    el.onclick = () => {
      if (!writing) action();
    };
    bar.append(el);
    return el;
  }
  /** Botão com ícone e texto, para os painéis suspensos. */
  function item(label: string, icon: string, action: () => void) {
    const el = button(label, icon, action);
    const text = doc.createElement("span");
    text.textContent = label;
    el.append(text);
    return el;
  }
  /** Forma escolhida para o próximo arraste. Vale para uma única inserção. */
  let shape: ShapeKind | undefined;
  function setShape(kind?: ShapeKind) {
    shape = kind;
    shaping.setAttribute("aria-pressed", String(!!kind));
    instruction.hidden = !kind;
    const name = shapes.find((item) => item.kind === kind)?.name;
    instruction.textContent = "Arraste na folha para criar: " + name + ".";
  }
  function setApplying(active: boolean) {
    setShape();
    applying = active;
    apply.setAttribute("aria-pressed", String(active));
    viewport.classList.toggle("is-applying", active);
    instruction.hidden = !active;
    instruction.textContent = "Toque em um traço para aplicar " + pen + ".";
  }
  const modes = new Map<string, HTMLButtonElement>();
  function choose(tool: string) {
    mode = tool;
    if (applying || shape) setApplying(false);
    if (instrument(tool)) pen = tool;
    for (const [name, el] of modes)
      if (name !== "Rolar" || !automatic)
        el.setAttribute("aria-pressed", String(name === tool));
    viewport.classList.toggle("is-writing", tool !== "Rolar");
    viewport.classList.toggle("is-erasing", tool === "Borracha");
  }
  const roll = button("Rolar", "hand", () => {
    if (!automatic) return choose("Rolar");
    locked = !locked;
    updateRoll();
  });
  modes.set("Rolar", roll);
  /** Mostra a mão ou, com a alternância automática, o estado do cadeado. */
  function updateRoll() {
    const label = !automatic
      ? "Rolar"
      : locked
        ? "Navegação bloqueada. Toque para liberar o dedo"
        : "Navegação livre. Toque para bloquear o dedo";
    roll.title = label;
    roll.setAttribute("aria-label", label);
    roll.setAttribute(
      "aria-pressed",
      String(automatic ? locked : mode === "Rolar"),
    );
    setIcon(roll, !automatic ? "hand" : locked ? "lock" : "lock-open");
  }
  const touch = {
    active: () => (automatic ? !locked && !writing : mode === "Rolar"),
    accepts: (e: PointerEvent) =>
      !automatic || (e.pointerType === "touch" && !presence.palm()),
  };
  const selector = doc.createElement("div");
  selector.className = "ink-book-instruments";
  selector.setAttribute("role", "group");
  selector.setAttribute("aria-label", "Instrumentos de escrita");
  bar.append(selector);
  for (const { name, icon } of instruments) {
    const control = button(name, icon, () => choose(name));
    const label = doc.createElement("span");
    label.textContent = name;
    control.append(label);
    selector.append(control);
    modes.set(name, control);
  }
  // O segundo toque na borracha já escolhida abre as opções dela.
  const eraser = button("Borracha", "eraser", () => {
    if (mode === "Borracha") erasing.toggle();
    else choose("Borracha");
  });
  eraser.classList.add("ink-book-menu");
  eraser.title = "Borracha. Toque de novo para ver as opções";
  const erasing = eraserPopover(root, eraser, partialEraser, setPartialEraser);
  modes.set("Borracha", eraser);
  choose(mode);
  updateRoll();
  const shaping = button("Formas", "shapes", () => {
    if (shape) setShape();
    else shapeMenu.toggle();
  });
  shaping.classList.add("ink-book-menu");
  const shapeMenu = popover(root, shaping, "Formas");
  shapeMenu.panel.classList.add("inklayer-shapes");
  for (const { kind, name } of shapes) {
    const el = button(name, "", () => {
      choose(pen);
      setShape(kind);
      shapeMenu.close();
    });
    el.append(shapeIcon(doc, kind));
    shapeMenu.panel.append(el);
  }
  const ink = button("Cor e espessura", "", () => inkMenu.toggle());
  ink.className = "ink-book-color ink-book-menu";
  const inkMenu = popover(root, ink, "Cor e espessura");
  const swatches = doc.createElement("div");
  swatches.className = "inklayer-swatches";
  const colors = palette().map((swatch) => {
    const el = button(swatch.name, "", () => {
      color = swatch.color;
      updateInk();
      // Mudar a cor não desiste da forma já escolhida.
      if (!shape) choose(pen);
      inkMenu.close();
    });
    el.className = "inklayer-swatch";
    el.style.setProperty("--ink-color", swatch.color);
    swatches.append(el);
    return { el, ...swatch };
  });
  function updateInk() {
    for (const swatch of colors)
      swatch.el.setAttribute("aria-pressed", String(swatch.color === color));
    ink.style.setProperty("--ink-color", color);
  }
  updateInk();
  const widths = doc.createElement("select");
  widths.setAttribute("aria-label", "Espessura");
  for (const [label, value] of [
    ["Fina", "0.0008"],
    ["Média", "0.0015"],
    ["Grossa", "0.003"],
  ]) {
    const option = doc.createElement("option");
    option.textContent = label;
    option.value = value;
    widths.append(option);
  }
  widths.value = "0.0015";
  inkMenu.panel.append(swatches, widths);
  const settings = store.writing;
  const panel = writingPanel(doc, settings, (value) =>
    store.saveWriting(value),
  );
  const adjust = item("Ajustes de escrita", "sliders-horizontal", () => {
    more.close();
    panel.hidden = !panel.hidden;
    adjust.setAttribute("aria-expanded", String(!panel.hidden));
  });
  adjust.setAttribute("aria-expanded", "false");
  const apply = item("Aplicar instrumento a um traço", "paint-roller", () => {
    more.close();
    const activate = !applying;
    choose(pen);
    setApplying(activate);
  });
  const instruction = doc.createElement("span");
  instruction.className = "ink-book-instruction";
  instruction.setAttribute("role", "status");
  setApplying(false);
  const undo = button("Desfazer", "undo-2", () => {
    void editorFor(selected).step("undo");
    refresh();
  });
  const redo = button("Refazer", "redo-2", () => {
    void editorFor(selected).step("redo");
    refresh();
  });
  const zoom = setupZoom(
    viewport,
    slots,
    touch,
    () => !writing,
    layout,
    () => columns,
  );
  const presence = trackPen(viewport, (e) => {
    if (automatic) zoom.interrupt(e);
  });
  // As funções de uso eventual ficam reunidas sob um único botão.
  const options = button("Mais opções", "more-horizontal", () => more.toggle());
  const more = popover(root, options, "Mais opções do caderno");
  bar.append(zoom.controls, status, options);
  // O botão fica fora das duas barras para permitir o retorno mesmo com
  // o rodapé oculto. O editor e a captura da caneta continuam montados.
  const compact = button("Recolher barras", "minimize-2", () =>
    toggleCompact(true),
  );
  const expand = button("Mostrar barras", "maximize-2", () =>
    toggleCompact(false),
  );
  bar.append(panel, instruction);
  expand.className = "ink-book-expand";
  expand.hidden = true;
  root.append(expand);
  function toggleCompact(active: boolean) {
    closeMenus();
    bar.hidden = navigation.hidden = active;
    expand.hidden = !active;
    (active ? expand : compact).focus({ preventScroll: true });
    layout();
  }

  const paper = doc.createElement("select");
  paper.setAttribute("aria-label", "Fundo da folha");
  for (const [value, label] of Object.entries(papers)) {
    const option = doc.createElement("option");
    option.value = value;
    option.textContent = label;
    paper.append(option);
  }
  paper.onchange = () => {
    store.setPaper(selected, paper.value as Paper);
    showPaper(selected);
  };
  const tintRow = doc.createElement("div");
  tintRow.className = "inklayer-swatches";
  tintRow.setAttribute("role", "group");
  tintRow.setAttribute("aria-label", "Cor do papel");
  const tintButtons = Object.entries(tints).map(([value, { name, color }]) => {
    const el = button("Papel " + name.toLowerCase(), "", () => {
      store.setTint(selected, value as Tint);
      showPaper(selected);
      updateControls();
    });
    el.className = "inklayer-swatch";
    el.style.setProperty("--ink-color", color);
    tintRow.append(el);
    return { el, value };
  });
  const tintAll = item("Usar esta cor em todas as folhas", "files", () => {
    const value = tintOf(selected);
    for (let number = 1; number <= slots.length; number++) {
      store.setTint(number, value);
      showPaper(number);
    }
    more.close();
  });
  function tintOf(number: number): Tint {
    return store.pages[number - 1].tint?.value ?? "white";
  }
  /** Leva o padrão e a cor da folha ao CSS, sob a tinta. */
  function showPaper(number: number) {
    const { dataset, style } = slots[number - 1];
    dataset.paper = store.pages[number - 1].paper?.value ?? "plain";
    dataset.tint = tintOf(number);
    style.setProperty("--ink-paper", tints[tintOf(number)].color);
  }
  const previous = button("Folha anterior", "chevron-left", () =>
    go(selected - 1),
  );
  const count = doc.createElement("span");
  count.setAttribute("aria-live", "polite");
  const next = button("Próxima folha", "chevron-right", () => go(selected + 1));
  function add() {
    const number = store.appendPage(
      store.pages[selected - 1].paper?.value,
      tintOf(selected),
    );
    addSlot(number);
    go(number);
  }
  const append = button("Adicionar folha", "plus", () => add());
  const origin = button("Abrir PDF", "file-text", () =>
    links?.open(selected, origin),
  );
  const manageLinks = item("Vínculos com PDFs", "link", () => {
    more.close();
    links?.manage(selected);
  });
  const manage = item("Organizar folhas", "layers", () => {
    more.close();
    organize?.(selected);
  });
  const spread = item("Duas folhas lado a lado", "columns-2", () => {
    more.close();
    columns = columns === 1 ? 2 : 1;
    spread.setAttribute("aria-pressed", String(columns === 2));
    grid.classList.toggle("is-spread", columns === 2);
    go(selected);
  });
  spread.setAttribute("aria-pressed", "false");
  navigation.append(previous, count, next, append, origin);
  for (const [title, ...controls] of [
    ["Papel desta folha", paper, tintRow, tintAll],
    ["Escrita", adjust, apply],
    ["Caderno", spread, manageLinks, manage],
  ] as const) {
    const section = doc.createElement("div");
    section.className = "inklayer-section";
    const heading = doc.createElement("div");
    heading.className = "inklayer-heading";
    heading.textContent = title;
    section.append(heading, ...controls);
    more.panel.append(section);
  }
  function closeMenus() {
    for (const menu of [erasing, shapeMenu, inkMenu, more]) menu.close();
  }

  let marked: HTMLElement | undefined;
  function updateControls() {
    marked?.removeAttribute("aria-current");
    marked = slots[selected - 1];
    marked?.setAttribute("aria-current", "page");
    const source = store.pages[selected - 1].source?.value;
    const pdfs = store.pdfs;
    manageLinks.hidden = !links;
    origin.hidden = !source && !pdfs.length;
    if (!origin.hidden) {
      origin.textContent = source ? "PDF · p. " + source.page : "PDF";
      origin.title = source
        ? "Voltar a " + source.path + " · p. " + source.page
        : pdfs.length === 1
          ? "Abrir " + pdfs[0].path
          : "Escolher um dos " + pdfs.length + " PDFs vinculados";
      origin.setAttribute("aria-label", origin.title);
    }
    paper.value = store.pages[selected - 1].paper?.value ?? "plain";
    for (const { el, value } of tintButtons)
      el.setAttribute("aria-pressed", String(value === tintOf(selected)));
    tintAll.hidden = slots.length < 2;
    const history = editors.get(selected)?.history;
    undo.disabled = !history?.undo.length;
    redo.disabled = !history?.redo.length;
    previous.disabled = selected === 1;
    next.disabled = selected === slots.length;
    count.textContent = selected + " / " + slots.length;
  }
  function refresh() {
    mounted.get(selected)?.paint();
    updateControls();
  }
  function addSlot(number: number) {
    const slot = doc.createElement("div");
    slot.className = "ink-book-page";
    slot.dataset.page = String(number);
    slot.onpointerdown = (e) => {
      if (!writing && touch.active() && touch.accepts(e)) {
        selected = number;
        updateControls();
      }
    };
    grid.append(slot);
    slots.push(slot);
    showPaper(number);
  }
  // Em janelas altas, a última folha pode ficar visível sem chegar ao topo.
  // Nesses saltos, manter a seleção pedida pelas setas até a rolagem manual.
  let jumpTop: number | undefined;
  function go(number: number) {
    if (!slots[number - 1]) return;
    const first = slots[0].getBoundingClientRect();
    const samePair =
      columns === 2 &&
      number !== selected &&
      Math.floor((number - 1) / 2) === Math.floor((selected - 1) / 2);
    if (!samePair)
      viewport.scrollTop =
        slots[number - 1].getBoundingClientRect().top - first.top;
    const target = slots[number - 1].getBoundingClientRect();
    const view = viewport.getBoundingClientRect();
    if (target.left < view.left || target.right > view.right)
      viewport.scrollLeft += target.left - view.left - 12;
    jumpTop = viewport.scrollTop;
    selected = number;
    layout();
    updateControls();
  }
  // As folhas têm a mesma altura. Medir as duas primeiras linhas basta para
  // encontrar o intervalo visível, mesmo em cadernos com centenas de folhas.
  function layout() {
    const first = slots[0].getBoundingClientRect();
    const step =
      slots.length > columns
        ? slots[columns].getBoundingClientRect().top - first.top
        : first.height;
    // A coordenada da primeira folha já desconta o espaçamento do contêiner.
    const top = viewport.getBoundingClientRect().top - first.top;
    const height = viewport.clientHeight;
    const start =
      step > 0
        ? Math.max(
            1,
            (Math.floor((top - first.height) / step) + 1) * columns + 1,
          )
        : 1;
    const end =
      step > 0
        ? Math.min(
            slots.length,
            Math.max(start, Math.ceil((top + height) / step) * columns),
          )
        : 1;
    for (const [number, page] of mounted) {
      if ((number < start || number > end) && !page.busy()) {
        page.dispose();
        mounted.delete(number);
      }
    }
    for (let number = start; number <= end; number++) {
      const existing = mounted.get(number);
      if (existing) {
        existing.resize();
        continue;
      }
      const page = mountPage(slots[number - 1], number, editorFor(number), {
        viewport,
        tool: () => ({
          mode,
          color,
          width: Number(widths.value),
          settings,
          apply: applying,
          shape,
        }),
        paper: () => tints[tintOf(number)].color,
        applied: () => setApplying(false),
        shaped: () => setShape(),
        begin: () => {
          if (writing) return false;
          selected = number;
          writing = true;
          updateControls();
          return true;
        },
        end: () => {
          writing = false;
          updateControls();
        },
      });
      mounted.set(number, page);
    }
  }
  function onScroll() {
    layout();
    if (writing || jumpTop === viewport.scrollTop) return;
    jumpTop = undefined;
    const first = slots[0].getBoundingClientRect();
    const step = slots[columns]?.getBoundingClientRect().top - first.top;
    if (step > 0) {
      const focus =
        viewport.scrollTop + Math.min(viewport.clientHeight / 2, step / 2);
      const row = Math.max(0, Math.floor(focus / step));
      const number = Math.min(
        slots.length,
        row * columns + 1 + ((selected - 1) % columns),
      );
      if (number !== selected) {
        selected = number;
        updateControls();
      }
    }
  }
  for (let number = 1; number <= store.pages.length; number++) addSlot(number);
  // A rotação altera a altura de todas as folhas. Reancorar a folha ativa
  // evita saltar dezenas de páginas em um caderno comprido.
  let width = viewport.clientWidth;
  const observer = new ResizeObserver(() => {
    if (viewport.clientWidth && width !== viewport.clientWidth && !writing) {
      width = viewport.clientWidth;
      go(selected);
    } else layout();
  });
  observer.observe(viewport);
  viewport.onscroll = onScroll;
  layout();
  updateControls();
  return {
    go,
    /** Atualiza os botões após uma mudança de vínculo feita fora da folha. */
    refreshLinks: updateControls,
    /** Liga ou desliga a alternância automática sem recarregar o caderno. */
    setAutomatic(on: boolean) {
      if (on === automatic) return;
      automatic = on;
      locked = false;
      // O cadeado substitui Rolar, que deixa de existir como ferramenta.
      if (on && mode === "Rolar") choose(pen);
      updateRoll();
    },
    /** Vai à primeira folha que marca esta página do PDF, se houver. */
    showSource(path: string, page: number) {
      if (writing) return;
      const index = store.pages.findIndex(
        ({ source }) =>
          source?.value?.path === path && source.value.page === page,
      );
      if (index >= 0) go(index + 1);
    },
    dispose: () => {
      observer.disconnect();
      viewport.onscroll = null;
      closeMenus();
      presence.dispose();
      for (const page of mounted.values()) page.dispose();
      root.replaceChildren();
    },
  };
}
