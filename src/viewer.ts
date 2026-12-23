import { guide } from "./guided";
import type { Excerpt } from "./citation";
import { composeCrop, drawSegment, drawStroke } from "./render";
import { resolution, type Point, type Rect, type Stroke } from "./ink";
import { cropPixels } from "./crop";

// Único ponto de contato com a estrutura interna do leitor de PDF.
/**
 * Verdadeiro se o ponto (`x`, `y`) está a até `radius` de algum segmento do
 * traço. Coordenadas normalizadas: a folga é aproximada em páginas que não
 * são quadradas, o que basta para acertar um grifo com o dedo.
 */
function nearPath(points: Point[], x: number, y: number, radius: number) {
  for (let i = 0; i < points.length; i++) {
    const [ax, ay] = points[Math.max(0, i - 1)];
    const [bx, by] = points[i];
    const dx = bx - ax,
      dy = by - ay;
    const t = Math.max(
      0,
      Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)),
    );
    if (Math.hypot(x - ax - t * dx, y - ay - t * dy) <= radius) return true;
  }
  return false;
}

/** Barra superior do leitor e o ponto onde o InkLayer insere controles. */
export interface NativeBar {
  bar: HTMLElement;
  slot: HTMLElement;
}

export class PdfViewerAdapter {
  private layers = new Map<HTMLElement, HTMLCanvasElement>();
  private changes: MutationObserver;
  private sizes: ResizeObserver;
  private frame = 0;
  active?: Stroke;
  invisible = false;
  erasing = new Set<string>();
  /** Pedaços provisórios dos traços cortados pela borracha. */
  pieces: Stroke[] = [];
  /** Chamado após cada atualização das superfícies, para as métricas. */
  onSurfacesChanged?: () => void;
  /**
   * Recebe as páginas visíveis após cada atualização. Os post-its usam o
   * elemento da página como hospedeiro para acompanhar zoom e rolagem.
   */
  onPagesRefreshed?: (pages: Map<number, HTMLElement>) => void;
  /**
   * Indica se o PDF.js já desenhou alguma página. O PDF.js mantém o canvas
   * oculto até concluir o primeiro desenho, por isso `hidden` é verificado.
   */
  static rendered(root: HTMLElement) {
    return [
      ...root.querySelectorAll<HTMLCanvasElement>(
        ".page[data-page-number] canvas:not(.inklayer-surface)",
      ),
    ].some((c) => !c.hidden && c.width > 0);
  }
  /**
   * Fator de zoom do PDF.js e largura CSS da primeira página visível.
   * O fator vem da variável `--scale-factor`, definida pelo PDF.js no
   * contêiner das páginas. Retorna `NaN` se a variável não existir.
   */
  get zoom() {
    const page = [...this.layers.keys()][0] ?? this.pages[0];
    if (!page) return { scaleFactor: NaN, pageWidth: 0 };
    return {
      scaleFactor: parseFloat(
        getComputedStyle(page).getPropertyValue("--scale-factor"),
      ),
      pageWidth: page.getBoundingClientRect().width,
    };
  }
  // Ao reutilizar uma página já renderizada, o Obsidian pode atualizar a
  // posição do link sem redesenhar o destaque. Pedir ao próprio leitor que
  // reaplique a seleção, apenas se ainda corresponder ao link solicitado.
  static async refreshCitation(view: unknown, subpath: string) {
    type RangePair = [[number, number], [number, number]];
    const pdf = view as {
      viewer?: Promise<{
        subpathHighlight?: { type: string; page: number; range: RangePair };
        highlightText?: (page: number, range: RangePair) => void;
      }>;
    };
    if (!subpath.includes("&selection=")) return;
    const child = await pdf?.viewer;
    const mark = child?.subpathHighlight;
    if (
      !child?.highlightText ||
      mark?.type !== "text" ||
      !Array.isArray(mark.range)
    )
      return;
    const positions = mark.range.flat();
    if (
      positions.length !== 4 ||
      positions[0] > positions[2] ||
      subpath !== "#page=" + mark.page + "&selection=" + positions.join(",")
    )
      return;
    child.highlightText(mark.page, mark.range);
  }
  /** A página indicada pelo próprio leitor tem preferência. Se o campo
   * estiver ausente, usar a maior área visível, sem supor a primeira folha. */
  static currentPage(root: HTMLElement) {
    const input = root.querySelector<HTMLInputElement>("input.pdf-page-input");
    const number = Number(input?.value);
    if (Number.isSafeInteger(number) && number > 0) return number;
    const bounds = root.getBoundingClientRect();
    let largest = 0;
    let current: number | null = null;
    for (const page of root.querySelectorAll<HTMLElement>(
      ".page[data-page-number]",
    )) {
      const n = Number(page.dataset.pageNumber);
      if (!Number.isSafeInteger(n) || n < 1) continue;
      const box = page.getBoundingClientRect();
      const area =
        Math.max(
          0,
          Math.min(bounds.bottom, box.bottom) - Math.max(bounds.top, box.top),
        ) *
        Math.max(
          0,
          Math.min(bounds.right, box.right) - Math.max(bounds.left, box.left),
        );
      if (area > largest) {
        largest = area;
        current = n;
      }
    }
    return current;
  }
  /**
   * Barra superior do leitor e o espaço livre à direita dela. A barra de
   * busca usa a mesma classe e fica de fora. Sem a estrutura esperada,
   * retorna `undefined`, e o menu usa o botão flutuante.
   */
  static nativeBar(root: HTMLElement): NativeBar | undefined {
    const bar = root.querySelector<HTMLElement>(
      ".pdf-toolbar:not(.pdf-findbar)",
    );
    const slot = bar?.querySelector<HTMLElement>(".pdf-toolbar-right");
    return bar && slot ? { bar, slot } : undefined;
  }
  static pageCount(view: unknown) {
    const internal = view as {
      viewer?: { child?: { pdfViewer?: { pagesCount?: number } } };
    };
    const count = internal.viewer?.child?.pdfViewer?.pagesCount;
    return count && Number.isSafeInteger(count) && count > 0 ? count : null;
  }
  constructor(
    private root: HTMLElement,
    private strokes: (Stroke & { strokeId?: string })[],
  ) {
    this.changes = new MutationObserver(this.schedule);
    this.sizes = new ResizeObserver(this.schedule);
    this.sizes.observe(root);
    this.changes.observe(root, { childList: true, subtree: true });
    root.addEventListener("scroll", this.schedule, true);
    this.refresh();
  }
  private schedule = () => {
    if (!this.frame)
      this.frame = requestAnimationFrame(() => {
        this.frame = 0;
        this.refresh();
      });
  };
  /**
   * Rola o leitor até a página `page`, deixando a posição vertical `top`
   * (0 a 1) perto do terço superior da área visível.
   *
   * O PDF.js mantém um elemento `.page` com o tamanho final para todas as
   * páginas, mesmo as ainda não desenhadas. Por isso basta rolar o contêiner
   * mais próximo que tenha barra de rolagem, sem chamar a API interna do
   * leitor. Retorna falso se a página não existir no leitor.
   */
  reveal(page: number, top = 0) {
    return PdfViewerAdapter.scrollToPage(this.root, page, top);
  }
  /** Ao voltar de um caderno, alinhar o início da página ao topo. O leitor
   * pode manter a rolagem anterior ao reabrir o mesmo arquivo em outra largura. */
  static scrollToPage(root: HTMLElement, page: number, top?: number) {
    const target = root.querySelector<HTMLElement>(
      '.page[data-page-number="' + page + '"]',
    );
    if (!target) return false;
    let box: HTMLElement | null = target.parentElement;
    while (box && root.contains(box)) {
      const overflow = getComputedStyle(box).overflowY;
      if (
        box.scrollHeight > box.clientHeight &&
        (overflow === "auto" || overflow === "scroll")
      )
        break;
      box = box.parentElement;
    }
    if (!box || !root.contains(box)) {
      target.scrollIntoView({ block: "start" });
      return true;
    }
    const pageBox = target.getBoundingClientRect();
    const visible = box.getBoundingClientRect();
    box.scrollTop +=
      pageBox.top -
      visible.top +
      (top === undefined
        ? 0
        : Math.max(0, Math.min(1, top)) * pageBox.height -
          box.clientHeight / 3);
    return true;
  }
  get pages() {
    return [
      ...this.root.querySelectorAll<HTMLElement>(".page[data-page-number]"),
    ];
  }
  // O índice pertence ao leitor. Contar os spans daria posições erradas
  // quando a busca divide uma palavra em vários elementos.
  private endpoint(node: Node, offset: number) {
    const el = node.nodeType === 1 ? (node as Element) : node.parentElement;
    const layer = el?.closest(".textLayer, .textLayerNode");
    const page = layer?.closest<HTMLElement>(".page[data-page-number]");
    if (!page || !this.root.contains(page)) return;
    const span = el?.closest<HTMLElement>(
      ".textLayerNode[data-idx], .textLayer [data-idx]",
    );
    const index = Number(span?.dataset.idx);
    if (!span?.dataset.idx || !Number.isSafeInteger(index) || index < 0)
      return { page };
    const prefix = node.ownerDocument!.createRange();
    prefix.selectNodeContents(span);
    prefix.setEnd(node, offset);
    return { page, index, offset: prefix.toString().length };
  }
  // Marca-texto de seleção: um arrasto cria um intervalo nativo, sem gravar
  // tinta. A captura termina no primeiro gesto para devolver a rolagem.
  marker(signal: AbortSignal, finish: () => void) {
    const root = this.root;
    const doc = root.ownerDocument;
    const selection = () => doc.getSelection();
    let pointer: number | undefined;
    let start: Range | null = null;
    const active = () => root.classList.contains("inklayer-marking");
    const cancel = () => {
      root.classList.remove("inklayer-marking", "inklayer-marked");
      start = null;
      if (pointer !== undefined && root.hasPointerCapture(pointer))
        root.releasePointerCapture(pointer);
      pointer = undefined;
    };
    const toggle = () => {
      if (active()) return cancel();
      selection()?.removeAllRanges();
      root.classList.add("inklayer-marking");
    };
    const point = (e: PointerEvent) => {
      const range = doc.caretRangeFromPoint?.(e.clientX, e.clientY);
      return range && this.endpoint(range.startContainer, range.startOffset)
        ? range
        : null;
    };
    const options = { capture: true, signal };
    root.addEventListener(
      "pointerdown",
      (e) => {
        if (!(e.target as Element).closest(".page[data-page-number]")) return;
        root.classList.remove("inklayer-marked");
        if (!active()) return;
        e.preventDefault();
        e.stopPropagation();
        if (pointer !== undefined || e.button !== 0) return;
        pointer = e.pointerId;
        start = point(e);
        root.setPointerCapture(pointer);
      },
      options,
    );
    const move = (e: PointerEvent) => {
      if (pointer !== e.pointerId || !start) return;
      const end = point(e);
      if (end)
        selection()?.setBaseAndExtent(
          start.startContainer,
          start.startOffset,
          end.startContainer,
          end.startOffset,
        );
    };
    root.addEventListener("pointermove", move, options);
    root.addEventListener(
      "pointerup",
      (e) => {
        if (pointer !== e.pointerId) return;
        move(e);
        cancel();
        root.classList.add("inklayer-marked");
        finish();
      },
      options,
    );
    for (const name of ["pointercancel", "lostpointercapture"] as const)
      root.addEventListener(
        name,
        (e) => {
          if (pointer !== e.pointerId) return;
          cancel();
          selection()?.removeAllRanges();
        },
        options,
      );
    signal.addEventListener("abort", cancel, { once: true });
    return { active, toggle, cancel };
  }
  excerpt(): Excerpt | undefined {
    const selection = this.root.ownerDocument.getSelection();
    if (!selection || selection.isCollapsed || selection.rangeCount !== 1)
      return;
    const range = selection.getRangeAt(0);
    const start = this.endpoint(range.startContainer, range.startOffset);
    const end = this.endpoint(range.endContainer, range.endOffset);
    if (!start || !end) return;
    const page = Number(start.page.dataset.pageNumber);
    const text = selection.toString().trim();
    if (!text || !Number.isSafeInteger(page) || page < 1) return;
    if (
      start.page === end.page &&
      start.index !== undefined &&
      end.index !== undefined
    )
      return {
        text,
        page,
        selection: [start.index, start.offset, end.index, end.offset],
      };
    return { text, page };
  }
  // Para páginas escaneadas, usar a página com maior área visível.
  pageLink(): Excerpt | undefined {
    const box = this.root.getBoundingClientRect();
    let best = 0;
    let result: Excerpt | undefined;
    for (const page of this.pages) {
      const r = page.getBoundingClientRect();
      const area =
        Math.max(0, Math.min(box.bottom, r.bottom) - Math.max(box.top, r.top)) *
        Math.max(0, Math.min(box.right, r.right) - Math.max(box.left, r.left));
      const number = Number(page.dataset.pageNumber);
      if (area > best && Number.isSafeInteger(number) && number > 0) {
        best = area;
        result = { page: number, text: "" };
      }
    }
    return result;
  }
  /**
   * Página do leitor sob o alvo de um evento, com o número dela. Usado pelo
   * recorte de área, que não conhece os seletores do PDF.js.
   */
  pageAt(target: EventTarget | null) {
    const element = (target as Element | null)?.closest?.<HTMLElement>(
      ".page[data-page-number]",
    );
    const number = Number(element?.dataset.pageNumber);
    if (!element || !this.root.contains(element)) return;
    if (!Number.isSafeInteger(number) || number < 1) return;
    return { element, number };
  }
  /**
   * Bitmap desenhado pelo PDF.js para a página inteira. Em zoom alto, versões
   * recentes do leitor acrescentam um canvas de detalhe só da área visível;
   * por isso escolhe-se o maior canvas e exige-se a mesma proporção da página.
   * As superfícies de tinta do InkLayer ficam de fora.
   */
  private pageBitmap(page: HTMLElement) {
    const box = page.getBoundingClientRect();
    if (!box.width || !box.height) return;
    let best: HTMLCanvasElement | undefined;
    let bestArea = 0;
    for (const canvas of page.querySelectorAll<HTMLCanvasElement>(
      "canvas:not(.inklayer-surface)",
    )) {
      if (canvas.hidden || !canvas.width || !canvas.height) continue;
      const r = canvas.getBoundingClientRect();
      if (r.width * r.height > bestArea) {
        best = canvas;
        bestArea = r.width * r.height;
      }
    }
    if (!best) return;
    const ratio = best.width / best.height / (box.width / box.height);
    return Math.abs(ratio - 1) <= 0.02 ? best : undefined;
  }
  /**
   * Compõe em um canvas novo a área `region` (normalizada) da página com a
   * tinta ativa por cima, na resolução atual do leitor. Com a tinta oculta,
   * o recorte mostra só o PDF, como na tela. Devolve uma mensagem quando a
   * página ainda não foi desenhada ou a área é pequena demais.
   */
  crop(page: HTMLElement, region: Rect): HTMLCanvasElement | string {
    const bitmap = this.pageBitmap(page);
    if (!bitmap) return "Aguarde o leitor desenhar a página e tente de novo.";
    const pixels = cropPixels(region, bitmap.width, bitmap.height);
    if (!pixels) return "Arraste para delimitar uma área maior.";
    const number = Number(page.dataset.pageNumber);
    const strokes = this.invisible
      ? []
      : this.strokes.filter((s) => s.page === number);
    const result = page.ownerDocument.createElement("canvas");
    result.width = pixels.width;
    result.height = pixels.height;
    const ctx = result.getContext("2d");
    if (!ctx) return "O navegador não permitiu compor o recorte.";
    composeCrop(ctx, bitmap, strokes, pixels.left, pixels.top);
    return result;
  }
  get pixels() {
    return [...this.layers.values()].reduce(
      (n, c) => n + c.width * c.height,
      0,
    );
  }
  get count() {
    return this.layers.size;
  }
  private refresh(force = false) {
    const rect = this.root.getBoundingClientRect();
    const visible = this.pages.filter((page) => {
      const r = page.getBoundingClientRect();
      return (
        r.width &&
        r.height &&
        r.bottom > rect.top &&
        r.top < rect.bottom &&
        r.right > rect.left &&
        r.left < rect.right
      );
    });
    for (const [page, c] of this.layers)
      if (!visible.includes(page) || !page.contains(c)) {
        this.sizes.unobserve(page);
        c.remove();
        c.width = c.height = 0;
        this.layers.delete(page);
      }
    for (const page of visible) {
      let c = this.layers.get(page);
      const created = !c;
      if (!c) {
        c = document.createElement("canvas");
        c.className = "inklayer-surface";
        page.appendChild(c);
        this.layers.set(page, c);
        this.sizes.observe(page);
      }
      const r = c.getBoundingClientRect();
      const [w, h] = resolution(
        r.width,
        r.height,
        window.devicePixelRatio || 1,
      );
      // Rolar sem mudar o zoom não exige redesenhar os traços.
      if (!created && !force && c.width === w && c.height === h) continue;
      if (c.width !== w || c.height !== h) {
        c.width = w;
        c.height = h;
      }
      this.paint(c, Number(page.dataset.pageNumber));
    }
    this.onSurfacesChanged?.();
    this.onPagesRefreshed?.(
      new Map(visible.map((page) => [Number(page.dataset.pageNumber), page])),
    );
  }
  /**
   * Converte um toque em posição normalizada na página. Se o toque cair sobre
   * um grifo, devolve também o identificador para vincular o post-it.
   */
  pointOnPage(e: MouseEvent) {
    const page = (e.target as Element).closest<HTMLElement>(
      ".page[data-page-number]",
    );
    const number = Number(page?.dataset.pageNumber);
    if (!page || !this.root.contains(page) || !Number.isSafeInteger(number))
      return;
    const box = page.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const bound = (v: number) => Math.max(0, Math.min(1, v));
    const x = bound((e.clientX - box.left) / box.width);
    const y = bound((e.clientY - box.top) / box.height);
    const target = this.highlightOn(number, x, y);
    return {
      page: number,
      anchor: [x, y] as [number, number],
      highlightId: target?.strokeId,
    };
  }
  /**
   * Grifo (guiado ou livre) no ponto normalizado `x`, `y` da página. O grifo
   * guiado é procurado pelos retângulos; o livre, que só tem pontos, pela
   * distância até o traço, com meia espessura mais cerca de 1% da página de
   * folga. O mais recente fica por cima e vence.
   */
  private highlightOn(page: number, x: number, y: number) {
    const pad = 0.01;
    for (let i = this.strokes.length - 1; i >= 0; i--) {
      const s = this.strokes[i];
      if (s.page !== page || s.text === undefined || !s.strokeId) continue;
      const found = s.rects?.length
        ? s.rects.some(
            ([a, b, w, h]) => x >= a && x <= a + w && y >= b && y <= b + h,
          )
        : nearPath(s.points, x, y, pad + (s.width ?? 0.025) / 2);
      if (found) return s as Stroke & { strokeId: string };
    }
  }
  /**
   * Grifo sob um toque em Ler, para editá-lo. Ignora links, botões e
   * anotações do próprio PDF, e não responde com a tinta oculta.
   */
  highlightAt(e: MouseEvent) {
    if (
      this.invisible ||
      !(e.target as Element).closest(".page[data-page-number]") ||
      (e.target as Element).closest("a,button,.annotationLayer")
    )
      return;
    for (const [page, canvas] of this.layers) {
      const box = canvas.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      const x = (e.clientX - box.left) / box.width,
        y = (e.clientY - box.top) / box.height;
      if (x < 0 || x > 1 || y < 0 || y > 1) continue;
      const found = this.highlightOn(Number(page.dataset.pageNumber), x, y);
      if (found) return found;
    }
  }
  hit(e: PointerEvent) {
    for (const [page, c] of this.layers) {
      const box = c.getBoundingClientRect();
      if (
        e.clientX >= box.left &&
        e.clientX < box.right &&
        e.clientY >= box.top &&
        e.clientY < box.bottom
      )
        return { canvas: c, box, page: Number(page.dataset.pageNumber) };
    }
  }
  // Só analisar texto do PDF. Ignorar controles, anotações e o próprio menu.
  guided(canvas: HTMLCanvasElement, e: PointerEvent) {
    const page = canvas.parentElement;
    if (!page) return;
    const walker = page.ownerDocument.createTreeWalker(
      page,
      NodeFilter.SHOW_TEXT,
    );
    const nodes: Text[] = [];
    while (walker.nextNode()) {
      const node = walker.currentNode as Text;
      if (
        node.length &&
        node.parentElement?.closest(".textLayer, .textLayerNode")
      )
        nodes.push(node);
    }
    return guide(
      nodes,
      canvas.getBoundingClientRect(),
      e.clientX,
      e.clientY,
      (node, offset) => this.endpoint(node, offset),
    );
  }
  redraw() {
    this.refresh(true);
  }
  // Desenhar apenas o segmento novo durante o movimento.
  line(c: HTMLCanvasElement, a: Point, b: Point, style: Stroke) {
    const ctx = c.getContext("2d");
    if (!ctx) return;
    drawSegment(ctx, a, b, style, c.width, c.height);
  }
  // Recompõe só a página em uso, no máximo uma vez por quadro.
  private previewFrame = 0;
  previewMarker(canvas: HTMLCanvasElement, page: number) {
    cancelAnimationFrame(this.previewFrame);
    this.previewFrame = requestAnimationFrame(() => {
      this.previewFrame = 0;
      if (canvas.isConnected) this.paint(canvas, page);
    });
  }
  private paint(c: HTMLCanvasElement, page: number) {
    const ctx = c.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    if (this.invisible) return;
    let hasMarker = false;
    for (const s of [
      ...this.strokes,
      ...this.pieces,
      ...(this.active ? [this.active] : []),
    ]) {
      if (
        s.page !== page ||
        ("strokeId" in s && this.erasing.has(String(s.strokeId)))
      )
        continue;
      if (s.text !== undefined) hasMarker = true;
      drawStroke(ctx, s, c.width, c.height);
    }
    // O bitmap do leitor fica atrás da superfície transparente. A operação
    // do contexto 2D sozinha só mistura os pixels internos do canvas.
    c.classList.toggle("inklayer-multiply", hasMarker);
  }
  destroy() {
    cancelAnimationFrame(this.previewFrame);
    this.changes.disconnect();
    this.sizes.disconnect();
    this.root.removeEventListener("scroll", this.schedule, true);
    cancelAnimationFrame(this.frame);
    for (const c of this.layers.values()) {
      c.remove();
      c.width = c.height = 0;
    }
    this.layers.clear();
  }
}
