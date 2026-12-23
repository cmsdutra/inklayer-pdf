import { setIcon } from "obsidian";
import { ToolMenu } from "./menu";
import { palette } from "./palette";
import { partialEraser, setPartialEraser } from "./eraser";
import { eraserPopover, popover, type Popover } from "./popover";
import type { DocumentState } from "./metrics";

// Os controles mudam com o modo. Em leitura, manter livres a página e os
// menus do leitor. Os botões permanecem no DOM durante o uso da caneta.
//
// Os de uso frequente vão para a faixa da barra do leitor, como ícones. O
// texto continua no botão: serve aos leitores de tela e aparece quando a
// faixa volta ao painel flutuante.
export class Toolbar {
  readonly menu: ToolMenu;
  readonly status = document.createElement("span");
  private sync: (() => void)[] = [];
  private popovers: Popover[] = [];
  constructor(
    state: DocumentState,
    signal: AbortSignal,
    actions: {
      copy: () => void;
      /** Notas em edição. Também restaura o destino lembrado para o PDF. */
      notes: () => import("./destination").Destination[];
      /** Escolha explícita no menu. Sem nota, remove o vínculo. */
      choose: (destination?: import("./destination").Destination) => void;
      send: () => void;
      outline: () => void;
      outlineOpen: () => boolean;
      mark: () => void;
      marking: () => boolean;
      addNote: () => void;
      /** Recorte de área, só em Ler. */
      crop: () => void;
      cropping: () => boolean;
      placingNote: () => boolean;
      mode: () => void;
      tool: (tool: DocumentState["tool"]) => void;
      step: (direction: "undo" | "redo") => void;
      /** Janela de vínculos entre este PDF e os cadernos. */
      notebooks: () => void;
      toggle: () => void;
      close: () => void;
    },
  ) {
    this.menu = new ToolMenu(state, signal);
    const { panel, strip, dock } = this.menu;
    const button = (
      label: string,
      action: () => void,
      edit = false,
      icon?: string,
    ) => {
      const b = document.createElement("button");
      b.type = "button";
      const text = document.createElement("span");
      text.className = "inklayer-label";
      text.textContent = label;
      if (icon) {
        const image = document.createElement("span");
        image.className = "inklayer-icon";
        setIcon(image, icon);
        b.append(image);
        b.title = label;
      }
      // As cores não têm texto; um elemento vazio as tiraria do centro.
      if (label) b.append(text);
      b.onclick = () => {
        action();
        this.update();
      };
      (icon || edit ? strip : panel).appendChild(b);
      if (edit) this.sync.push(() => (b.hidden = !state.inking));
      return b;
    };
    // Não recriar nós de texto a cada leitura das métricas. O leitor observa mudanças no DOM.
    const setLabel = (b: HTMLButtonElement, label: string) => {
      const text = b.querySelector(".inklayer-label")!;
      if (text.textContent === label) return;
      text.textContent = label;
      if (b.title) b.title = label;
    };
    const mode = button("Escrever", actions.mode, false, "pencil");
    mode.className = "inklayer-mode";
    this.sync.push(() => {
      // Com a caneta escrevendo em Ler, o modo só decide se o dedo
      // navega. O cadeado mostra o estado atual; sem a opção, o botão continua
      // a nomear o modo de destino.
      const lock = state.penRouting;
      const label = lock
        ? state.writing
          ? "Navegação bloqueada"
          : "Navegação livre"
        : state.writing
          ? "Ler"
          : "Escrever";
      if (mode.title === label) return;
      setLabel(mode, label);
      mode.classList.toggle("inklayer-lock", lock);
      if (lock) mode.setAttribute("aria-pressed", String(state.writing));
      else mode.removeAttribute("aria-pressed");
      setIcon(
        mode.querySelector<HTMLElement>(".inklayer-icon")!,
        lock
          ? state.writing
            ? "lock"
            : "lock-open"
          : state.writing
            ? "book-open"
            : "pencil",
      );
    });
    const mark = button("Marca-texto", actions.mark, false, "text-select");
    const copy = button("Copiar citação", actions.copy, false, "quote");
    const send = button("Enviar à nota", actions.send, false, "send");
    const note = button(
      "Adicionar post-it",
      actions.addNote,
      false,
      "sticky-note",
    );
    const crop = button("Recortar área", actions.crop);
    // Disponível em Ler e em Escrever: navegar não altera a tinta.
    const outline = button("Anotações do PDF", actions.outline, false, "list");
    this.sync.push(() =>
      outline.setAttribute("aria-expanded", String(actions.outlineOpen())),
    );
    const select = document.createElement("select");
    select.className = "inklayer-destination";
    select.setAttribute("aria-label", "Nota de destino");
    panel.appendChild(select);
    this.menu.onOpen = () => {
      const notes = actions.notes();
      const selected = notes.findIndex(
        (n) =>
          n.view === state.destination?.view &&
          n.file === state.destination.file &&
          n.path === state.destination.path,
      );
      if (selected < 0) state.destination = undefined;
      select.replaceChildren(
        new Option(
          notes.length ? "Escolher nota de destino" : "Abra uma nota em edição",
          "",
        ),
      );
      notes.forEach((note, i) => select.add(new Option(note.path, String(i))));
      select.selectedIndex = selected + 1;
      select.onchange = () => {
        actions.choose(notes[select.selectedIndex - 1]);
      };
    };
    this.sync.push(() => {
      copy.hidden =
        mark.hidden =
        send.hidden =
        select.hidden =
        note.hidden =
        crop.hidden =
          state.writing;
      mark.setAttribute("aria-pressed", String(actions.marking()));
      note.setAttribute("aria-pressed", String(actions.placingNote()));
      setLabel(
        note,
        actions.placingNote() ? "Cancelar post-it" : "Adicionar post-it",
      );
      crop.setAttribute("aria-pressed", String(actions.cropping()));
      setLabel(crop, actions.cropping() ? "Cancelar recorte" : "Recortar área");
      setLabel(
        mark,
        actions.marking() ? "Cancelar marca-texto" : "Marca-texto",
      );
    });
    for (const [tool, label, icon] of [
      ["pen", "Caneta", "pen"],
      ["highlighter", "Grifar", "highlighter"],
      ["free", "Marca-texto livre", "brush"],
      ["eraser", "Borracha", "eraser"],
    ] as const) {
      const b = button(
        label,
        () => {
          // O segundo toque na borracha já escolhida abre as opções dela.
          if (tool === "eraser" && state.tool === tool) eraser?.toggle();
          else actions.tool(tool);
        },
        true,
        icon,
      );
      b.className = "inklayer-tool";
      // Fora da faixa, que rola na horizontal e cortaria o painel.
      const eraser =
        tool === "eraser"
          ? eraserPopover(dock, b, partialEraser, setPartialEraser)
          : undefined;
      if (eraser) this.popovers.push(eraser);
      this.sync.push(() =>
        b.setAttribute("aria-pressed", String(state.tool === tool)),
      );
    }
    const ink = button("", () => inkMenu.toggle(), true);
    ink.className = "inklayer-color";
    ink.title = "Cor e espessura";
    ink.setAttribute("aria-label", ink.title);
    this.sync.push(() => ink.style.setProperty("--ink", state.activeColor));
    const inkMenu = popover(dock, ink, ink.title);
    this.popovers.push(inkMenu);
    const swatches = document.createElement("div");
    swatches.className = "inklayer-swatches";
    inkMenu.panel.append(swatches);
    for (const { name, color } of palette()) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "inklayer-swatch";
      b.title = name;
      b.setAttribute("aria-label", name);
      b.style.setProperty("--ink-color", color);
      b.onclick = () => {
        if (state.marking) state.markerColor = color;
        else state.color = color;
        actions.tool(state.tool === "eraser" ? "pen" : state.tool);
        inkMenu.close();
        this.update();
      };
      swatches.append(b);
      this.sync.push(() =>
        b.setAttribute("aria-pressed", String(state.activeColor === color)),
      );
    }
    const widths = document.createElement("select");
    widths.setAttribute("aria-label", "Espessura");
    for (const [label, value] of [
      ["Fina", "0.0008"],
      ["Média", "0.0015"],
      ["Grossa", "0.003"],
    ]) {
      const option = document.createElement("option");
      option.textContent = label;
      option.value = value;
      widths.appendChild(option);
    }
    widths.value = String(state.width);
    widths.onchange = () => {
      state.width = Number(widths.value);
      actions.tool("pen");
      this.update();
    };
    inkMenu.panel.append(widths);
    this.sync.push(() => (widths.hidden = state.marking));
    for (const [dir, label, symbol] of [
      ["undo", "Desfazer", "↶"],
      ["redo", "Refazer", "↷"],
    ] as const) {
      // Também em Ler: grifos feitos ali entram no mesmo histórico.
      const b = button(symbol, () => actions.step(dir));
      strip.appendChild(b);
      b.className = "inklayer-arrow";
      b.title = label;
      b.setAttribute("aria-label", label);
      this.sync.push(() => (b.disabled = !state.history[dir].length));
    }
    button("Vincular caderno", () => {
      this.menu.collapse();
      actions.notebooks();
    });
    const visibility = button("Ocultar tinta", actions.toggle);
    this.sync.push(() =>
      setLabel(visibility, state.invisible ? "Mostrar tinta" : "Ocultar tinta"),
    );
    const metrics = button("Métricas", () => {
      state.hidden = !state.hidden;
    });
    this.sync.push(() => {
      this.status.hidden = state.hidden;
      metrics.setAttribute("aria-expanded", String(!state.hidden));
    });
    button("Trocar lado", () => this.menu.switchSide());
    const hide = button("Ocultar botão", () => this.menu.toggleButton());
    this.sync.push(() =>
      setLabel(hide, this.menu.buttonHidden ? "Fixar botão" : "Ocultar botão"),
    );
    this.sync.push(() => (hide.hidden = this.menu.inBar));
    button("Sair", actions.close);
    panel.appendChild(this.status);
    this.update();
  }
  update() {
    this.menu.update();
    for (const fn of this.sync) fn();
  }
  /** Fecha os painéis suspensos e retira seus eventos do documento. */
  destroy() {
    for (const item of this.popovers) item.close();
    this.menu.destroy();
  }
}
