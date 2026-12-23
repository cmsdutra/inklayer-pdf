// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import { citation, copyCitation, noteCallout } from "../src/citation";
import { PdfViewerAdapter } from "../src/viewer";

const path = "Estudo/Fluxo.pdf";
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  document.getSelection()?.removeAllRanges();
  document.body.replaceChildren();
});

it("preserva linhas, caminho do cofre e posição exata", () => {
  expect(
    citation(path, { page: 4, text: "uma\noutra", selection: [0, 1, 8, 6] }),
  ).toBe(
    "> [!quote] Trecho Destacado\n> uma\n> outra\n> \\- [[Estudo/Fluxo.pdf#page=4&selection=0,1,8,6|p. 4]]",
  );
  expect(citation(path, { page: 9, text: "" })).toBe(
    "[[Estudo/Fluxo.pdf#page=9|p. 9]]",
  );
});

it("mede posições dentro de resultados de busca e limita a seleção ao PDF ativo", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  const root = document.createElement("main");
  document.body.append(root);
  root.innerHTML =
    '<div class="page" data-page-number="3"><div class="textLayer"><span class="textLayerNode" data-idx="0">a<b>bc</b></span><span data-idx="7">def</span></div></div><div class="page" data-page-number="4"><div class="textLayer"><span>ghi</span></div></div>';
  const viewer = new PdfViewerAdapter(root, []);
  const selection = document.getSelection()!;
  const start = root.querySelector("b")!.firstChild!;
  const spans = root.querySelectorAll("span");
  selection.setBaseAndExtent(spans[1].firstChild!, 2, start, 1);
  expect(viewer.excerpt()).toEqual({
    page: 3,
    text: "cde",
    selection: [0, 2, 7, 2],
  });
  selection.setBaseAndExtent(start, 1, spans[2].firstChild!, 1);
  expect(viewer.excerpt()).toEqual({ page: 3, text: "cdefg" });
  const outside = document.createTextNode("outra nota");
  document.body.append(outside);
  selection.setBaseAndExtent(start, 1, outside, 3);
  expect(viewer.excerpt()).toBeUndefined();
  viewer.destroy();
});

it("copia somente por comando e permite repetir uma cópia negada", async () => {
  const writeText = vi
    .fn()
    .mockRejectedValueOnce(new Error())
    .mockResolvedValue(undefined);
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const notify = vi.fn();
  const sample = { page: 3, text: "trecho" };
  await copyCitation(path, sample, notify);
  expect(notify).toHaveBeenCalledWith(expect.stringContaining("bloqueada"));
  await copyCitation(path, sample, notify);
  expect(writeText).toHaveBeenCalledWith(citation(path, sample));
});

it("formata o post-it como callout, com ou sem o grifo vinculado", () => {
  const note = { page: 3, text: "  Ideia\r\n\r\ncom acento: ação \n" };
  expect(noteCallout("A/Livro.pdf", note)).toBe(
    "> [!note] Comentário:\n> Ideia\n>\n> com acento: ação\n" +
      "> \\- [[A/Livro.pdf#page=3|p. 3]]",
  );
  // Grifo livre, sem texto, não gera citação.
  expect(noteCallout("A/Livro.pdf", note, { page: 3, text: "" })).toBe(
    noteCallout("A/Livro.pdf", note),
  );
  expect(noteCallout("A/Livro.pdf", note, { page: 3, text: "trecho" })).toBe(
    "> [!quote] Trecho Destacado\n> trecho\n> \\- [[A/Livro.pdf#page=3|p. 3]]\n\n" +
      noteCallout("A/Livro.pdf", note),
  );
});
