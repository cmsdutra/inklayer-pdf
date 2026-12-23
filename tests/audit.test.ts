// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import {
  applyChoices,
  auditVault,
  pendingAfterMove,
  type NoteSource,
} from "../src/audit";
import { AuditView } from "../src/audit-view";
import type { PdfInventory } from "../src/references";

// Notas em memória. `process` grava de uma vez, como `Vault.process`.
function memoryNotes(initial: Record<string, string>) {
  const notes = new Map(Object.entries(initial));
  const source: NoteSource = {
    notes: () => [...notes.keys()],
    read: async (path) => notes.get(path)!,
    process: vi.fn(async (path: string, update: (t: string) => string) => {
      const text = update(notes.get(path)!);
      notes.set(path, text);
      return text;
    }),
  };
  return { notes, source };
}

const inventory: PdfInventory = {
  pdfs: ["Apostilas/Fluxo.pdf", "A/Livro.pdf", "B/Livro.pdf"],
  moves: [["Antigo", "Apostilas"]],
};

it("audita, aplica só o confirmado e não gera novas pendências", async () => {
  const original = {
    "Revisão.md": "[[Antigo/Fluxo.pdf#page=2|p. 2]] e [[Livro.pdf]]",
    "Outra.md": "Sem PDFs.",
  };
  const { notes, source } = memoryNotes(original);
  const findings = await auditVault(source, inventory);
  expect(findings.map((f) => f.diagnosis)).toEqual(["missing", "ambiguous"]);

  const view = new AuditView(document.createElement("div"));
  view.show(findings);
  // A sugestão confiável já vem escolhida; a ambígua espera o usuário.
  expect(view.selected().map((c) => c.path)).toEqual(["Apostilas/Fluxo.pdf"]);

  const result = await applyChoices(source, view.selected());
  expect(result).toEqual({ applied: 1, stale: [], failed: [] });
  expect(notes.get("Revisão.md")).toBe(
    "[[Apostilas/Fluxo.pdf#page=2|p. 2]] e [[Livro.pdf]]",
  );
  expect(notes.get("Outra.md")).toBe("Sem PDFs.");
  const again = await auditVault(source, inventory);
  expect(again.filter((f) => f.diagnosis !== "ok")).toHaveLength(1);
});

it("não grava uma nota que mudou depois da prévia", async () => {
  const { notes, source } = memoryNotes({
    "n.md": "[[Antigo/Fluxo.pdf]]",
  });
  const [finding] = await auditVault(source, inventory);
  notes.set("n.md", "Texto novo.\n[[Antigo/Fluxo.pdf]]");
  const result = await applyChoices(source, [
    { finding, path: finding.proposal! },
  ]);
  expect(result.stale).toEqual(["n.md"]);
  expect(notes.get("n.md")).toBe("Texto novo.\n[[Antigo/Fluxo.pdf]]");
});

it("escolher o destino atual não altera a nota", async () => {
  const { source } = memoryNotes({ "n.md": "[[A/Livro.pdf]]" });
  const [finding] = await auditVault(source, {
    ...inventory,
    moves: [["A/Livro.pdf", "B/Livro.pdf"]],
  });
  expect(finding.diagnosis).toBe("reused");
  const result = await applyChoices(source, [{ finding, path: "A/Livro.pdf" }]);
  expect(result.applied).toBe(0);
  expect(source.process).not.toHaveBeenCalled();
});

it("após mover pelo Obsidian, só aponta o que continua no caminho antigo", async () => {
  const { source } = memoryNotes({
    "atualizada.md": "[[Apostilas/Fluxo.pdf#page=1]]",
    "esquecida.md": "[p. 1](Antigo/Fluxo.pdf#page=1)",
  });
  const pending = await pendingAfterMove(
    source,
    inventory,
    "Antigo",
    "Apostilas",
  );
  expect(pending.map((f) => f.note)).toEqual(["esquecida.md"]);
});

it("avisa após renomear mesmo quando a nota usa o nome abreviado", async () => {
  // Atualização automática desligada: Apostila2 → Apostila3 na mesma pasta.
  const { source } = memoryNotes({
    "Teste/Rev.md":
      "[[Apostila2.pdf#page=5|p. 5]] e [p. 3](Apostila2.pdf#page=3)",
  });
  const pending = await pendingAfterMove(
    source,
    {
      pdfs: ["Teste/Apostila3.pdf"],
      moves: [["Teste/Apostila2.pdf", "Teste/Apostila3.pdf"]],
    },
    "Teste/Apostila2.pdf",
    "Teste/Apostila3.pdf",
  );
  expect(pending.map((f) => f.proposal)).toEqual([
    "Teste/Apostila3.pdf",
    "Teste/Apostila3.pdf",
  ]);
});

it("mostra atual e proposto lado a lado e permite trocar o destino", async () => {
  const { source } = memoryNotes({ "n.md": "[[Livro.pdf#page=3|p. 3]]" });
  const root = document.createElement("div");
  const view = new AuditView(root);
  const apply = vi.fn();
  view.onApply = apply;
  view.show(await auditVault(source, inventory));

  const codes = () =>
    [...root.querySelectorAll(".inklayer-audit-link")]
      .filter((row) => !(row as HTMLElement).hidden)
      .map((row) => row.querySelector("code")!.textContent);
  expect(codes()).toEqual(["[[Livro.pdf#page=3|p. 3]]"]);

  const select = root.querySelector("select")!;
  select.value = "B/Livro.pdf";
  select.dispatchEvent(new Event("change"));
  expect(codes()).toEqual([
    "[[Livro.pdf#page=3|p. 3]]",
    "[[B/Livro.pdf#page=3|p. 3]]",
  ]);
  root.querySelector<HTMLButtonElement>(".mod-cta")!.click();
  expect(apply.mock.calls[0][0].map((c: { path: string }) => c.path)).toEqual([
    "B/Livro.pdf",
  ]);

  select.value = "";
  select.dispatchEvent(new Event("change"));
  expect(view.selected()).toEqual([]);
});
