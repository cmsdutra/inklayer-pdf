import { cropRegion } from "./crop";
import type { Rect } from "./ink";

/** Página do leitor localizada pelo `PdfViewerAdapter`. */
export interface CropPage {
  element: HTMLElement;
  number: number;
}

/**
 * Seleção retangular para o recorte de área.
 *
 * Funciona em **Ler**, como o marca-texto temporário: enquanto o modo está
 * ativo, o primeiro arrasto sobre uma página desenha um retângulo tracejado
 * e, ao soltar, entrega a área normalizada a `finish`. O modo termina nesse
 * gesto para devolver a rolagem e a seleção de texto ao leitor.
 *
 * O retângulo fica dentro do elemento da página e usa porcentagens, para
 * acompanhar zoom e rolagem sem recalcular. A área se limita à página em que
 * o arrasto começou. Um segundo dedo, como numa pinça, é ignorado.
 */
export class AreaCrop {
  private pointer?: number;
  private page?: CropPage;
  private start: [number, number] = [0, 0];
  private box?: HTMLElement;
  // O navegador ainda dispara `click` após soltar. Sem isso, o toque final
  // poderia selecionar um grifo ou posicionar um post-it sob o recorte.
  private swallowUntil = 0;

  constructor(
    private root: HTMLElement,
    signal: AbortSignal,
    private locate: (target: EventTarget | null) => CropPage | undefined,
    private finish: (page: CropPage, region: Rect) => void,
  ) {
    const options = { capture: true, signal };
    root.addEventListener("pointerdown", this.down, options);
    root.addEventListener("pointermove", this.move, options);
    root.addEventListener("pointerup", this.up, options);
    root.addEventListener(
      "click",
      (e) => {
        if (performance.now() > this.swallowUntil) return;
        this.swallowUntil = 0;
        e.preventDefault();
        e.stopPropagation();
      },
      options,
    );
    for (const name of ["pointercancel", "lostpointercapture"] as const)
      root.addEventListener(
        name,
        (e) => {
          if (e.pointerId === this.pointer) this.reset();
        },
        options,
      );
    signal.addEventListener("abort", () => this.cancel(), { once: true });
  }

  /** Indica se o próximo arrasto vai recortar. */
  active() {
    return this.root.classList.contains("inklayer-cropping");
  }

  toggle() {
    if (this.active()) return this.cancel();
    this.root.ownerDocument.getSelection()?.removeAllRanges();
    this.root.classList.add("inklayer-cropping");
  }

  /** Sai do modo e descarta um arrasto em andamento. */
  cancel() {
    this.reset();
    this.root.classList.remove("inklayer-cropping");
  }

  private reset() {
    if (
      this.pointer !== undefined &&
      this.root.hasPointerCapture?.(this.pointer)
    )
      this.root.releasePointerCapture(this.pointer);
    this.pointer = undefined;
    this.page = undefined;
    this.box?.remove();
    this.box = undefined;
  }

  /** Posição do evento normalizada na página do arrasto, sem limitar. */
  private position(e: PointerEvent): [number, number] {
    const r = this.page!.element.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  }

  private region(e: PointerEvent) {
    return cropRegion(this.start, this.position(e));
  }

  private down = (e: PointerEvent) => {
    if (!this.active()) return;
    const page = this.locate(e.target);
    if (!page) return;
    // O leitor não deve iniciar seleção de texto, rolagem ou links.
    e.preventDefault();
    e.stopPropagation();
    if (this.pointer !== undefined || e.button !== 0) return;
    const r = page.element.getBoundingClientRect();
    if (!r.width || !r.height) return;
    this.pointer = e.pointerId;
    this.page = page;
    this.start = this.position(e);
    this.box = page.element.ownerDocument.createElement("div");
    this.box.className = "inklayer-crop-box";
    page.element.appendChild(this.box);
    this.draw(this.region(e));
    this.root.setPointerCapture?.(e.pointerId);
  };

  private move = (e: PointerEvent) => {
    if (e.pointerId !== this.pointer || !this.page) return;
    e.preventDefault();
    e.stopPropagation();
    this.draw(this.region(e));
  };

  private up = (e: PointerEvent) => {
    if (e.pointerId !== this.pointer || !this.page) return;
    e.preventDefault();
    e.stopPropagation();
    const page = this.page;
    const region = this.region(e);
    this.cancel();
    this.swallowUntil = performance.now() + 500;
    this.finish(page, region);
  };

  private draw([x, y, w, h]: Rect) {
    if (!this.box) return;
    const style = this.box.style;
    style.left = x * 100 + "%";
    style.top = y * 100 + "%";
    style.width = w * 100 + "%";
    style.height = h * 100 + "%";
  }
}
