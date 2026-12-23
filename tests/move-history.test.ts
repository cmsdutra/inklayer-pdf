import { expect, it } from "vitest";
import { MoveHistory, limit } from "../src/move-history";
import { memoryStorage } from "./vault";

it("guarda as movimentações por cofre entre sessões", () => {
  const storage = memoryStorage();
  const first = new MoveHistory("Cofre A", storage);
  first.add("Teste/Apostila.pdf", "Teste/Apostila2.pdf");
  first.add("Teste/Apostila2.pdf", "Teste/Apostila2.pdf");
  expect(new MoveHistory("Cofre A", storage).moves).toEqual([
    ["Teste/Apostila.pdf", "Teste/Apostila2.pdf"],
  ]);
  expect(new MoveHistory("Cofre B", storage).moves).toEqual([]);
});

it("descarta as mais antigas e ignora valores corrompidos", () => {
  const storage = memoryStorage();
  const history = new MoveHistory("C", storage);
  for (let i = 0; i <= limit; i++) history.add("a" + i, "b" + i);
  expect(history.moves).toHaveLength(limit);
  expect(history.moves[0]).toEqual(["a1", "b1"]);
  storage.setItem("inklayer-pdf:C:moves", "{quebrado");
  expect(new MoveHistory("C", storage).moves).toEqual([]);
});
