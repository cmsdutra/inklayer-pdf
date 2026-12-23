import { expect, it } from "vitest";
import { DestinationMemory, limit } from "../src/destination-memory";
import { pickDestination, type Destination } from "../src/destination";
import { memoryStorage } from "./vault";

it("lembra a nota de cada PDF por cofre e segue renomeações", () => {
  const storage = memoryStorage();
  const memory = new DestinationMemory("A", storage);
  memory.set("Livros/Fluxo.pdf", "Revisão/Fluxo.md");
  memory.set("Livros/DRE.pdf", "Revisão/DRE.md");
  memory.moved("Livros", "Apostilas");
  memory.moved("Revisão/Fluxo.md", "Revisão/Fluxo de Caixa.md");
  const again = new DestinationMemory("A", storage);
  expect(again.get("Apostilas/Fluxo.pdf")).toBe("Revisão/Fluxo de Caixa.md");
  expect(again.get("Apostilas/DRE.pdf")).toBe("Revisão/DRE.md");
  expect(new DestinationMemory("B", storage).get("Apostilas/DRE.pdf")).toBe(
    undefined,
  );
  again.set("Apostilas/DRE.pdf");
  expect(new DestinationMemory("A", storage).get("Apostilas/DRE.pdf")).toBe(
    undefined,
  );
});

it("esquece os PDFs mais antigos além do limite", () => {
  const memory = new DestinationMemory("A", memoryStorage());
  for (let i = 0; i <= limit; i++) memory.set(i + ".pdf", "n.md");
  // Usar de novo um PDF antigo o mantém entre os recentes.
  memory.set("1.pdf", "outra.md");
  memory.set("extra.pdf", "n.md");
  expect(memory.get("0.pdf")).toBeUndefined();
  expect(memory.get("2.pdf")).toBeUndefined();
  expect(memory.get("1.pdf")).toBe("outra.md");
});

it("prefere a nota lembrada e nunca escolhe outra", () => {
  const note = (path: string, view = {}) =>
    ({ path, view, file: {} }) as unknown as Destination;
  const a = note("A.md");
  const b = note("B.md");
  const b2 = note("B.md");
  expect(pickDestination([a, b], a, "B.md")).toBe(b);
  // Mesma nota em duas abas: manter a aba já escolhida.
  expect(pickDestination([a, b, b2], b2, "B.md")).toBe(b2);
  // Nota lembrada fechada: manter o destino atual válido.
  expect(pickDestination([a], a, "B.md")).toBe(a);
  expect(pickDestination([a, b], undefined, "C.md")).toBeUndefined();
  expect(pickDestination([a, b])).toBeUndefined();
});
