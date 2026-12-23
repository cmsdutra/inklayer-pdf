/** Um painel suspenso ligado ao botão que o abre. */
export interface Popover {
  readonly panel: HTMLElement;
  toggle: () => void;
  close: () => void;
}

/**
 * Cria um painel sob `trigger`, dentro de `host`. O toque fora fecha o painel
 * sem ser consumido: o mesmo contato da caneta já começa o traço.
 */
export function popover(
  host: HTMLElement,
  trigger: HTMLElement,
  label: string,
): Popover {
  const doc = host.ownerDocument;
  const panel = doc.createElement("div");
  panel.className = "inklayer-popover";
  panel.hidden = true;
  panel.setAttribute("role", "group");
  panel.setAttribute("aria-label", label);
  trigger.setAttribute("aria-expanded", "false");
  host.append(panel);

  function outside(event: Event) {
    const target = event.target as Node;
    if (!panel.contains(target) && !trigger.contains(target)) close();
  }
  function escape(event: KeyboardEvent) {
    if (event.key !== "Escape") return;
    event.stopPropagation();
    close();
    trigger.focus({ preventScroll: true });
  }
  function close() {
    panel.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
    doc.removeEventListener("pointerdown", outside, true);
    doc.removeEventListener("keydown", escape, true);
  }
  /** Mede a partir da origem do contêiner, seja qual for o elemento que
   * posiciona o painel, e o mantém dentro da janela. */
  function place() {
    for (const name of ["left", "top", "max-height"])
      panel.style.removeProperty(name);
    const origin = panel.getBoundingClientRect();
    const box = trigger.getBoundingClientRect();
    const view = doc.documentElement;
    // O contêiner do PDF é uma coluna estreita. O limite é a aba inteira.
    const area = (host.parentElement ?? host).getBoundingClientRect();
    const right = Math.min(view.clientWidth, area.right) - 8;
    const centered = box.left + box.width / 2 - origin.width / 2;
    const left = Math.max(
      Math.max(0, area.left) + 8,
      Math.min(centered, right - origin.width),
    );
    const top = box.bottom + 6;
    panel.style.left = left - origin.left + "px";
    panel.style.top = top - origin.top + "px";
    panel.style.maxHeight = Math.max(120, view.clientHeight - top - 8) + "px";
  }
  return {
    panel,
    close,
    toggle() {
      if (!panel.hidden) return close();
      panel.hidden = false;
      trigger.setAttribute("aria-expanded", "true");
      place();
      doc.addEventListener("pointerdown", outside, true);
      doc.addEventListener("keydown", escape, true);
    },
  };
}

/** Opções da borracha, iguais no caderno e no PDF. */
export function eraserPopover(
  host: HTMLElement,
  trigger: HTMLElement,
  partial: () => boolean,
  choose: (partial: boolean) => void,
): Popover {
  const menu = popover(host, trigger, "Opções da borracha");
  const options = [
    ["Traço inteiro", false],
    ["Só o trecho tocado", true],
  ] as const;
  const buttons = options.map(([label, value]) => {
    const option = host.ownerDocument.createElement("button");
    option.type = "button";
    option.textContent = label;
    option.onclick = () => {
      choose(value);
      sync();
      menu.close();
    };
    menu.panel.append(option);
    return option;
  });
  function sync() {
    options.forEach(([, value], i) =>
      buttons[i].setAttribute("aria-pressed", String(partial() === value)),
    );
  }
  sync();
  return {
    ...menu,
    toggle() {
      // A outra barra pode ter mudado a escolha desde a última abertura.
      sync();
      menu.toggle();
    },
  };
}
