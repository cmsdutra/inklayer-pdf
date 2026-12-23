/**
 * Backlinks na margem do PDF.
 *
 * Cada página citada por alguma nota recebe um pequeno marcador na margem
 * direita com a quantidade de links. Tocar no marcador abre uma lista com as
 * notas e linhas; tocar em um item pede a abertura da nota.
 *
 * Premissas:
 * - A camada só lê. O índice vem de `backlinks.ts`, e quem usa a camada
 *   decide como abrir a nota (`onOpen`).
 * - Como os post-its, os marcadores ficam dentro do elemento da página e
 *   acompanham zoom e rolagem sem recalcular coordenadas. Em Escrever, a
 *   superfície de entrada fica por cima e eles não interceptam a caneta.
 * - O leitor observa mutações no DOM. Um marcador só é recriado quando a
 *   lista daquela página muda.
 */
import { setIcon } from "obsidian";
import type { Backlink } from "./backlinks";

export class BacklinkLayer {
  readonly panel = document.createElement("div");
  private list = document.createElement("div");
  private heading = document.createElement("strong");
  private pages = new Map<number, HTMLElement>();
  private hosts = new Map<number, HTMLElement>();
  private index = new Map<number, Backlink[]>();
  /** Pedido para abrir a nota de um backlink. */
  onOpen?: (backlink: Backlink) => void;

  constructor(root: HTMLElement, signal: AbortSignal) {
    const panel = this.panel;
    panel.className = "inklayer-backlink-panel";
    this.list.className = "inklayer-backlink-list";
    panel.hidden = true;
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Notas que citam esta página");
    const header = document.createElement("div");
    header.className = "inklayer-backlink-header";
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "Recolher";
    close.onclick = () => this.close();
    header.append(this.heading, close);
    panel.append(header, this.list);
    root.appendChild(panel);
    // Um toque fora do painel e dos marcadores recolhe a lista.
    root.ownerDocument.addEventListener(
      "pointerdown",
      (e) => {
        if (panel.hidden) return;
        const path = e.composedPath();
        if (
          path.some(
            (n) =>
              n === panel ||
              (n as Element).classList?.contains("inklayer-backlink-marker"),
          )
        )
          return;
        this.close();
      },
      { capture: true, signal },
    );
  }

  /** Troca o índice de backlinks e redesenha os marcadores. */
  update(index: Map<number, Backlink[]>) {
    this.index = index;
    this.render();
  }

  /** Recebe as páginas visíveis do leitor. */
  sync(pages: Map<number, HTMLElement>) {
    this.pages = pages;
    this.render();
  }

  /** Total de links para o PDF, em todas as páginas. */
  get count() {
    let total = 0;
    for (const list of this.index.values()) total += list.length;
    return total;
  }

  private render() {
    for (const [page, host] of this.hosts)
      if (!this.pages.has(page) || !this.index.has(page)) {
        host.remove();
        this.hosts.delete(page);
      }
    for (const [number, page] of this.pages) {
      const links = this.index.get(number);
      if (!links) continue;
      const signature = links.length + ":" + number;
      let host = this.hosts.get(number);
      if (host && page.contains(host) && host.dataset.signature === signature)
        continue;
      if (!host) {
        host = document.createElement("div");
        host.className = "inklayer-backlinks";
        this.hosts.set(number, host);
      }
      if (!page.contains(host)) page.appendChild(host);
      host.dataset.signature = signature;
      const marker = document.createElement("button");
      marker.type = "button";
      marker.className = "inklayer-backlink-marker";
      const label =
        links.length === 1
          ? "1 nota cita esta página"
          : links.length + " links de notas para esta página";
      marker.title = label;
      marker.setAttribute("aria-label", label);
      const icon = document.createElement("span");
      setIcon(icon, "links-coming-in");
      const count = document.createElement("span");
      count.textContent = String(links.length);
      marker.append(icon, count);
      marker.onclick = (e) => {
        e.stopPropagation();
        this.show(number);
      };
      host.replaceChildren(marker);
    }
    // A lista aberta acompanha mudanças nas notas.
    const open = Number(this.panel.dataset.page);
    if (!this.panel.hidden) {
      if (this.index.has(open)) this.show(open);
      else this.close();
    }
  }

  /** Abre a lista de backlinks de uma página. */
  show(page: number) {
    const links = this.index.get(page) ?? [];
    this.panel.dataset.page = String(page);
    this.heading.textContent = "Notas que citam a página " + page;
    this.list.replaceChildren(
      ...links.map((backlink) => {
        const item = document.createElement("button");
        item.type = "button";
        item.className = "inklayer-backlink-item";
        const name = document.createElement("span");
        name.textContent = backlink.note.replace(/\.md$/i, "");
        const detail = document.createElement("small");
        detail.textContent =
          "linha " +
          (backlink.line + 1) +
          " · " +
          (backlink.page === undefined
            ? "documento"
            : backlink.excerpt
              ? "trecho"
              : "página");
        item.append(name, detail);
        item.onclick = () => {
          this.close();
          this.onOpen?.(backlink);
        };
        return item;
      }),
    );
    this.panel.hidden = false;
  }

  close() {
    this.panel.hidden = true;
  }

  destroy() {
    for (const host of this.hosts.values()) host.remove();
    this.hosts.clear();
    this.panel.remove();
  }
}
