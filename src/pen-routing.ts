/**
 * Escrita direta com a caneta em Ler (experimental).
 *
 * A entrada é separada pelo tipo de ponteiro: a caneta sobre uma página
 * escreve, e o dedo continua com o leitor. Não há
 * superfície de escrita para exibir quando a caneta se aproxima: o contato é capturado na raiz do
 * leitor, antes que o PDF.js o receba.
 *
 * `PenPresence` decide, sem DOM e com relógio injetável, se um toque é palma.
 * `PenRouter` traduz os eventos do navegador e entrega o traço à sessão.
 *
 * Limitação conhecida: a palma que encosta antes de qualquer sinal da caneta
 * é indistinguível de um dedo e ainda pode rolar a página.
 */

/** Tempo após o último sinal em que um toque ainda é tratado como palma. */
export const palmGrace = 400;

/**
 * Uma caneta parada no ar pode deixar de emitir eventos. Sem aviso de saída,
 * ela é considerada próxima por este tempo. O limite existe para que um aviso
 * perdido não bloqueie o dedo para sempre.
 */
export const hoverHold = 1500;

export class PenPresence {
  private contact = false;
  private hovering = false;
  private lastSignal = -Infinity;
  private approach?: number;

  constructor(private now: () => number = () => performance.now()) {}

  /** A caneta se moveu perto da tela, sem encostar. */
  near() {
    if (!this.close()) this.approach = undefined;
    this.approach ??= this.now();
    this.hovering = true;
    this.lastSignal = this.now();
  }
  /**
   * A caneta encostou. Retorna há quantos milissegundos a aproximação havia
   * sido percebida, ou `undefined` se o contato veio sem aviso.
   */
  down() {
    const lead =
      this.approach !== undefined && this.close()
        ? this.now() - this.approach
        : undefined;
    this.contact = true;
    this.approach = undefined;
    this.lastSignal = this.now();
    return lead;
  }
  up() {
    this.contact = this.hovering = false;
    this.lastSignal = this.now();
  }
  /** A caneta saiu da área sensível. No Android, isso precede o contato. */
  away() {
    this.hovering = false;
    this.lastSignal = this.now();
  }
  /** Um toque agora deve ser tratado como palma? */
  close() {
    if (this.contact) return true;
    return (
      this.now() - this.lastSignal <= (this.hovering ? hoverHold : palmGrace)
    );
  }
}

/** O que o roteador precisa da sessão. */
export interface PenHost {
  /** Falso em Escrever, com a tinta oculta ou outra ferramenta ativa. */
  available(): boolean;
  /** O evento está sobre uma página, e não sobre um menu ou painel? */
  onPage(event: PointerEvent): boolean;
  /** Recebe o contato inicial da caneta, com o aviso prévio medido. */
  start(event: PointerEvent, lead?: number): void;
  /** Recebe a continuação do traço e os toques tratados como palma. */
  follow(event: PointerEvent): void;
  /** Um novo toque foi classificado como palma. */
  palm(): void;
}

export class PenRouter {
  private listeners = new AbortController();
  /** Contato da caneta em andamento. */
  private pen?: number;
  /** Palmas apoiadas: continuam ignoradas até levantar. */
  private palms = new Set<number>();

  constructor(
    root: HTMLElement,
    private host: PenHost,
    private presence = new PenPresence(),
  ) {
    const options = { capture: true, signal: this.listeners.signal };
    root.addEventListener("pointerdown", this.down, options);
    root.addEventListener("pointermove", this.move, options);
    root.addEventListener(
      "pointerleave",
      (e) => {
        // `pointerleave` dos elementos internos também passa pela captura.
        if (e.target === root && e.pointerType === "pen") this.presence.away();
      },
      options,
    );
    // No documento: se a página for removida durante o contato, o fim do
    // gesto não passa mais pela raiz, e a palma ficaria presa como apoiada.
    for (const type of [
      "pointerup",
      "pointercancel",
      "lostpointercapture",
    ] as const)
      root.ownerDocument.addEventListener(type, this.end, options);
    // O navegador decide rolar ou selecionar a partir do toque, que chega
    // logo após o `pointerdown`. Cancelá-lo evita o `pointercancel` do traço.
    // Exige um ouvinte não passivo, por isso só existe com a opção ligada.
    for (const type of ["touchstart", "touchmove"])
      root.addEventListener(
        type,
        (e) => {
          if (this.pen !== undefined || this.palms.size) this.block(e);
        },
        { ...options, passive: false },
      );
    // Toque longo com a caneta ou a palma.
    root.addEventListener(
      "contextmenu",
      (e) => {
        if (this.pen !== undefined || this.palms.size) this.block(e);
      },
      options,
    );
    // Onde a caneta não gera eventos de toque, o traço terminaria em clique
    // e abriria o link ou o grifo sob a ponta.
    root.addEventListener(
      "click",
      (e) => {
        const click = e;
        if (
          click.pointerType === "pen" &&
          this.host.available() &&
          this.host.onPage(click)
        )
          this.block(e);
      },
      options,
    );
  }

  destroy() {
    this.listeners.abort();
  }

  private block(event: Event) {
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
  }
  private down = (e: PointerEvent) => {
    if (!this.host.available()) return;
    if (e.pointerType === "touch") {
      if (!this.presence.close() || !this.host.onPage(e)) return;
      this.palms.add(e.pointerId);
      this.host.palm();
      this.host.follow(e);
    } else if (
      e.pointerType === "pen" &&
      e.button === 0 &&
      this.pen === undefined &&
      this.host.onPage(e)
    ) {
      this.pen = e.pointerId;
      this.host.start(e, this.presence.down());
    }
  };
  private move = (e: PointerEvent) => {
    if (e.pointerId === this.pen || this.palms.has(e.pointerId))
      this.host.follow(e);
    else if (e.pointerType === "pen" && !e.buttons) this.presence.near();
  };
  private end = (e: PointerEvent) => {
    if (e.pointerId === this.pen) {
      this.pen = undefined;
      this.presence.up();
    } else if (!this.palms.delete(e.pointerId)) return;
    this.host.follow(e);
  };
}
