// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { backlinksByPage, signature, type NoteLink } from "../src/backlinks";
import { BacklinkLayer } from "../src/backlink-layer";

const pdf = "Apostilas/Fluxo.pdf";
// Resolução simulada: nome completo ou abreviado do PDF aberto.
const resolve = (linkpath: string) =>
  linkpath === pdf || linkpath === "Fluxo.pdf" ? pdf : undefined;

const links: NoteLink[] = [
  { note: "B.md", link: pdf + "#page=3&selection=1,0,1,9", line: 7 },
  { note: "A.md", link: "Fluxo.pdf#page=3", line: 2, display: "p. 3" },
  { note: "A.md", link: "Fluxo.pdf", line: 0 },
  { note: "A.md", link: "Outro.pdf#page=3", line: 1 },
  { note: "A.md", link: "Fluxo", line: 9 },
];

it("agrupa por página e põe links ao documento na página 1", () => {
  const pages = backlinksByPage(pdf, links, resolve);
  expect([...pages.keys()].sort()).toEqual([1, 3]);
  expect(pages.get(3)).toEqual([
    { note: "A.md", line: 2, page: 3, excerpt: false, display: "p. 3" },
    { note: "B.md", line: 7, page: 3, excerpt: true, display: undefined },
  ]);
  expect(pages.get(1)![0].page).toBeUndefined();
  // A ordem de chegada não muda a assinatura.
  const reversed = backlinksByPage(pdf, [...links].reverse(), resolve);
  expect(signature(reversed)).toBe(signature(pages));
});

it("mostra marcador só nas páginas citadas e abre a nota escolhida", () => {
  const root = document.createElement("div");
  root.innerHTML =
    '<div class="page" data-page-number="1"></div>' +
    '<div class="page" data-page-number="2"></div>' +
    '<div class="page" data-page-number="3"></div>';
  document.body.appendChild(root);
  const controller = new AbortController();
  const layer = new BacklinkLayer(root, controller.signal);
  const open = vi.fn();
  layer.onOpen = open;
  const pages = new Map(
    [...root.querySelectorAll<HTMLElement>(".page")].map((page) => [
      Number(page.dataset.pageNumber),
      page,
    ]),
  );
  layer.sync(pages);
  layer.update(backlinksByPage(pdf, links, resolve));
  expect(layer.count).toBe(3);
  const markers = () =>
    [...root.querySelectorAll(".inklayer-backlink-marker")].map((m) => [
      (m.closest(".page") as HTMLElement).dataset.pageNumber,
      m.textContent,
    ]);
  expect(markers()).toEqual([
    ["1", "1"],
    ["3", "2"],
  ]);

  // Redesenhar com o mesmo índice preserva o elemento do marcador.
  const before = root.querySelector('[data-page-number="3"] button');
  layer.sync(pages);
  expect(root.querySelector('[data-page-number="3"] button')).toBe(before);

  (before as HTMLButtonElement).click();
  expect(layer.panel.hidden).toBe(false);
  const items = layer.panel.querySelectorAll<HTMLButtonElement>(
    ".inklayer-backlink-item",
  );
  expect([...items].map((i) => i.textContent)).toEqual([
    "Alinha 3 · página",
    "Blinha 8 · trecho",
  ]);
  items[1].click();
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ note: "B.md" }));
  expect(layer.panel.hidden).toBe(true);

  // Sem links, os marcadores somem.
  layer.update(new Map());
  expect(markers()).toEqual([]);
  layer.destroy();
  controller.abort();
  expect(root.querySelector(".inklayer-backlink-panel")).toBeNull();
});
