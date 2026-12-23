import { Notice, setIcon } from "obsidian";
import type { DocumentState } from "./metrics";

const sideKey = "inklayer-pdf:menu-side";
const hiddenKey = "inklayer-pdf:hide-button";

// Os controles frequentes ficam em `strip`, dentro da barra superior do leitor.
// O painel `panel` guarda os demais e abre pelo botão ⋯ da mesma barra.
// Se a barra do leitor não for encontrada, tudo volta ao painel, aberto por um
// botão flutuante.
//
// O botão só abre o menu. Tocar nele nunca troca o modo nem edita a tinta.
// As preferências ficam no dispositivo para acomodar a mão usada na escrita.
export class ToolMenu {
  readonly dock = document.createElement("div");
  readonly panel = document.createElement("div");
  /** Controles frequentes: na barra do leitor ou no início do painel. */
  readonly strip = document.createElement("div");
  private trigger = document.createElement("button");
  /** Barra do leitor que abriga a faixa; ausente no modo flutuante. */
  private bar?: HTMLElement;
  /** Lado escolhido neste aparelho. Sem escolha, depende da posição do menu. */
  private side = localStorage.getItem(sideKey);
  private hideButton = localStorage.getItem(hiddenKey) === "true";
  private icon = "";
  onOpen?: () => void;

  constructor(
    private state: DocumentState,
    signal: AbortSignal,
  ) {
    this.dock.className = "inklayer-dock";
    this.trigger.type = "button";
    this.trigger.className = "inklayer-trigger";
    this.trigger.onclick = () => this.toggle();
    this.panel.className = "inklayer-tools";
    this.panel.hidden = true;
    this.panel.setAttribute("role", "group");
    this.panel.setAttribute("aria-label", "Ferramentas do InkLayer PDF");
    this.strip.className = "inklayer-strip";
    this.strip.setAttribute("role", "group");
    this.strip.setAttribute("aria-label", "Ferramentas do InkLayer PDF");
    this.panel.appendChild(this.strip);
    this.dock.append(this.trigger, this.panel);
    // Não consumir o evento externo. O primeiro toque ainda deve desenhar,
    // selecionar texto ou iniciar a navegação normalmente.
    document.addEventListener(
      "pointerdown",
      (event) => {
        if (!this.panel.hidden && !this.contains(event.target as Node))
          this.collapse();
      },
      { capture: true, signal },
    );
    for (const area of [this.dock, this.strip])
      area.addEventListener(
        "keydown",
        (event) => {
          if (event.key === "Escape" && !this.panel.hidden) {
            event.stopPropagation();
            this.collapse();
            if (!this.trigger.hidden) this.trigger.focus();
          }
        },
        { signal },
      );
    this.update();
  }

  /** O elemento pertence ao menu, na barra do leitor ou fora dela? */
  contains(node: Node | null) {
    return this.dock.contains(node) || this.strip.contains(node);
  }
  /** Os controles estão na barra do leitor? */
  get inBar() {
    return !!this.bar;
  }
  /**
   * Coloca os controles na barra do leitor ou, sem ela, no painel flutuante.
   * O leitor pode criar a barra depois da sessão ou recriá-la, por isso a
   * sessão repete a chamada a cada atualização; sem mudança, nada é movido.
   */
  place(native?: { bar: HTMLElement; slot: HTMLElement }) {
    if (native ? this.strip.parentElement === native.slot : !this.bar) return;
    this.leaveBar();
    if (native) {
      this.bar = native.bar;
      this.bar.classList.add("inklayer-bar");
      native.slot.appendChild(this.strip);
      this.strip.appendChild(this.trigger);
    } else {
      this.panel.prepend(this.strip);
      this.dock.prepend(this.trigger);
    }
    this.update();
  }
  private leaveBar() {
    this.bar?.classList.remove("inklayer-bar", "inklayer-drawing");
    this.bar = undefined;
  }
  /** Devolve a barra do leitor ao estado original. */
  destroy() {
    this.leaveBar();
    this.strip.remove();
    this.dock.remove();
  }

  toggle() {
    if (this.trigger.disabled) return;
    this.panel.hidden = !this.panel.hidden;
    this.update();
    if (!this.panel.hidden) this.onOpen?.();
    if (!this.panel.hidden) this.trigger.focus({ preventScroll: true });
  }
  collapse() {
    this.panel.hidden = true;
    this.update();
  }
  // Impedir que um segundo contato abra comandos durante um gesto da caneta.
  drawing(active: boolean) {
    this.trigger.disabled = active;
    this.bar?.classList.toggle("inklayer-drawing", active);
    if (active) this.collapse();
  }
  switchSide() {
    this.side = this.right ? "left" : "right";
    localStorage.setItem(sideKey, this.side);
    this.update();
  }
  /** Na barra, o painel abre sob o ⋯, à direita, salvo escolha contrária. */
  private get right() {
    return this.side ? this.side === "right" : this.inBar;
  }
  toggleButton() {
    this.hideButton = !this.hideButton;
    localStorage.setItem(hiddenKey, String(this.hideButton));
    if (this.hideButton)
      new Notice(
        "Para voltar, use Ferramentas do InkLayer no menu do PDF ou abra a paleta de comandos.",
      );
    this.collapse();
  }
  get buttonHidden() {
    return this.hideButton;
  }
  update() {
    const open = !this.panel.hidden;
    this.dock.classList.toggle("inklayer-right", this.right);
    this.dock.classList.toggle("inklayer-under-bar", this.inBar);
    // Ocultar só vale para o botão flutuante, que cobre a página.
    this.trigger.hidden = this.hideButton && !open && !this.inBar;
    this.trigger.setAttribute("aria-expanded", String(open));
    const title = this.inBar
      ? "Mais opções do InkLayer"
      : open
        ? "Recolher menu do InkLayer"
        : "Abrir menu do InkLayer";
    this.trigger.title = title;
    this.trigger.setAttribute("aria-label", title);
    this.trigger.classList.toggle(
      "inklayer-writing",
      this.state.writing && !this.inBar,
    );
    this.trigger.style.setProperty("--ink", this.state.activeColor);
    const icon = open
      ? "x"
      : this.inBar
        ? "more-horizontal"
        : this.state.inking && this.state.tool !== "pen"
          ? this.state.marking
            ? "highlighter"
            : this.state.tool
          : "pencil";
    if (this.icon !== icon) {
      this.icon = icon;
      setIcon(this.trigger, icon);
    }
  }
}
