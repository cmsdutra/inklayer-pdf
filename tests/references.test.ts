import { describe, expect, it } from "vitest";
import {
  applyRepairs,
  auditNote,
  auditReport,
  diagnose,
  findPdfReferences,
  matchPdf,
  repairLink,
  type PdfInventory,
} from "../src/references";

const pdfs = ["Apostilas/Fluxo de Caixa.pdf", "Livros/Contabilidade.pdf"];

describe("localização dos links", () => {
  it("lê link wiki com página, seleção e título", () => {
    const text =
      "Antes\n> \\- [[Apostilas/Fluxo de Caixa.pdf#page=6&selection=103,0,106,55|p. 6]] fim";
    const [ref] = findPdfReferences(text);
    expect(ref).toMatchObject({
      kind: "wiki",
      embed: false,
      target: "Apostilas/Fluxo de Caixa.pdf",
      subpath: "#page=6&selection=103,0,106,55",
      page: 6,
      selection: [103, 0, 106, 55],
      display: "p. 6",
      line: 2,
      column: 6,
    });
    expect(text.slice(ref.start, ref.end)).toBe(ref.raw);
  });

  it("lê links Markdown codificados, entre < > e incorporados", () => {
    const text =
      "[p. 2](Apostilas/Fluxo%20de%20Caixa.pdf#page=2) " +
      "[x](<Livros/Contabilidade.pdf>) ![[Livros/Contabilidade.pdf#page=1]]";
    const refs = findPdfReferences(text);
    expect(refs.map((r) => [r.kind, r.target, r.page, r.embed])).toEqual([
      ["markdown", "Apostilas/Fluxo de Caixa.pdf", 2, false],
      ["markdown", "Livros/Contabilidade.pdf", undefined, false],
      ["wiki", "Livros/Contabilidade.pdf", 1, true],
    ]);
  });

  it("ignora código, endereços externos e outros arquivos", () => {
    const text = [
      "```",
      "[[Apostilas/Fluxo de Caixa.pdf#page=1]]",
      "```",
      "Use `[[Livros/Contabilidade.pdf]]` como exemplo.",
      "[site](https://exemplo.org/a.pdf) [[Notas/Resumo]] [[imagem.png]]",
      "~~~~",
      "[[Sem fechamento.pdf]]",
    ].join("\n");
    expect(findPdfReferences(text)).toEqual([]);
  });
});

describe("resolução e diagnóstico", () => {
  const inventory: PdfInventory = {
    pdfs,
    documents: new Map([
      ["Apostilas/Fluxo de Caixa.pdf", { documentId: "uuid-1", pageCount: 10 }],
    ]),
  };
  const check = (text: string, extra: Partial<PdfInventory> = {}) =>
    auditNote("Revisão/Nota.md", text, { ...inventory, ...extra })[0];

  it("aceita nome abreviado sem diferenciar maiúsculas", () => {
    expect(matchPdf("fluxo de caixa.pdf", pdfs)).toEqual([pdfs[0]]);
    expect(matchPdf("Caixa.pdf", pdfs)).toEqual([]);
  });

  it("valida links e informa o UUID", () => {
    const finding = check("[[Fluxo de Caixa.pdf#page=3|p. 3]]");
    expect(finding).toMatchObject({
      diagnosis: "ok",
      resolved: pdfs[0],
      documentId: "uuid-1",
    });
  });

  it("pede revisão quando a página não existe", () => {
    expect(check("[[Fluxo de Caixa.pdf#page=11]]")).toMatchObject({
      diagnosis: "review",
      review: true,
    });
  });

  it("propõe o novo caminho de um PDF movido pelo Obsidian", () => {
    const finding = check("[[Antigo/Fluxo.pdf#page=2|p. 2]]", {
      moves: [
        ["Antigo", "Meio"],
        ["Meio/Fluxo.pdf", "Apostilas/Fluxo de Caixa.pdf"],
      ],
    });
    expect(finding).toMatchObject({
      diagnosis: "missing",
      proposal: "Apostilas/Fluxo de Caixa.pdf",
      review: false,
    });
  });

  it("segue renomeações em sequência a partir do nome abreviado", () => {
    // Apostila → Apostila2 (links atualizados) → Apostila3 (sem atualização).
    const moves: [string, string][] = [
      ["Teste-INK/Apostila.pdf", "Teste-INK/Apostila2.pdf"],
      ["Teste-INK/Apostila2.pdf", "Teste-INK/Apostila3.pdf"],
    ];
    const pdfs = ["Teste-INK/Apostila3.pdf", "Outra/Apostila2 cópia.pdf"];
    for (const text of [
      "[[Apostila2.pdf#page=5|p. 5]]",
      "[[apostila.pdf]]",
      "[p. 3](Apostila2.pdf#page=3)",
      "[[Teste-INK/Apostila2.pdf]]",
    ])
      expect(check(text, { pdfs, moves })).toMatchObject({
        diagnosis: "missing",
        proposal: "Teste-INK/Apostila3.pdf",
      });
  });

  it("segue a renomeação de uma pasta para links abreviados", () => {
    // `[[Livro.pdf]]` continua válido; `[[Velha/Livro.pdf]]` não.
    const inventory = {
      pdfs: ["Base/Nova/Livro.pdf"],
      moves: [["Base/Velha", "Base/Nova"]] as [string, string][],
    };
    expect(check("[[Livro.pdf]]", inventory).diagnosis).toBe("ok");
    expect(check("[[Velha/Livro.pdf#page=2]]", inventory).proposal).toBe(
      "Base/Nova/Livro.pdf",
    );
  });

  it("exige escolha se dois PDFs movidos tinham o mesmo nome", () => {
    const finding = check("[[Livro.pdf]]", {
      pdfs: ["X/Livro 2.pdf", "Y/Livro 2.pdf"],
      moves: [
        ["X/Livro.pdf", "X/Livro 2.pdf"],
        ["Y/Livro.pdf", "Y/Livro 2.pdf"],
      ],
    });
    expect(finding).toMatchObject({ diagnosis: "ambiguous" });
    expect(finding.proposal).toBeUndefined();
    expect(finding.candidates).toHaveLength(2);
  });

  it("propõe o único PDF homônimo e exige escolha entre cópias", () => {
    expect(check("[[Velho/Contabilidade.pdf]]").proposal).toBe(pdfs[1]);
    const copies = check("[[Velho/Contabilidade.pdf]]", {
      pdfs: [...pdfs, "Cópia/Contabilidade.pdf"],
    });
    expect(copies.diagnosis).toBe("ambiguous");
    expect(copies.proposal).toBeUndefined();
    expect(copies.candidates).toHaveLength(2);
  });

  it("sinaliza nome abreviado ambíguo", () => {
    const finding = check("[[Contabilidade.pdf]]", {
      pdfs: [...pdfs, "Outro/Contabilidade.pdf"],
    });
    expect(finding.diagnosis).toBe("ambiguous");
    expect(finding.proposal).toBeUndefined();
  });

  it("exige revisão quando a paginação muda após movimentação externa", () => {
    const finding = check("[[Velho/Contabilidade.pdf#page=4]]", {
      documents: new Map([
        ["Velho/Contabilidade.pdf", { documentId: "uuid-2", pageCount: 30 }],
        ["Livros/Contabilidade.pdf", { documentId: "uuid-3", pageCount: 28 }],
      ]),
    });
    expect(finding).toMatchObject({ proposal: pdfs[1], review: true });
  });

  it("detecta caminho reutilizado por outro arquivo", () => {
    const finding = check("[[Apostilas/Fluxo de Caixa.pdf#page=2]]", {
      pdfs: [...pdfs, "Arquivo/Fluxo de Caixa.pdf"],
      moves: [["Apostilas/Fluxo de Caixa.pdf", "Arquivo/Fluxo de Caixa.pdf"]],
    });
    expect(finding).toMatchObject({
      diagnosis: "reused",
      candidates: [
        "Arquivo/Fluxo de Caixa.pdf",
        "Apostilas/Fluxo de Caixa.pdf",
      ],
    });
    expect(finding.proposal).toBeUndefined();
  });

  it("resolve links Markdown relativos à pasta da nota", () => {
    const ref = findPdfReferences("[a](../Livros/Contabilidade.pdf)")[0];
    expect(diagnose("Revisão/Nota.md", ref, { pdfs }).diagnosis).toBe("ok");
  });
});

describe("reparo", () => {
  it("troca só o caminho e mantém página, seleção e título", () => {
    const [ref] = findPdfReferences(
      "![[Velho/Fluxo.pdf#page=6&selection=1,0,2,5|Meu título]]",
    );
    expect(repairLink(ref, "Novo/Fluxo.pdf", "Nota.md")).toBe(
      "![[Novo/Fluxo.pdf#page=6&selection=1,0,2,5|Meu título]]",
    );
  });

  it("mantém o estilo do link Markdown", () => {
    const [encoded, relative, angle] = findPdfReferences(
      "[a](Velho/Fluxo.pdf#page=2) [b](./Fluxo.pdf) [c](<Velho/Fluxo.pdf>)",
    );
    const target = "Novo Dir/Fluxo (2).pdf";
    expect(repairLink(encoded, target, "Notas/N.md")).toBe(
      "[a](Novo%20Dir/Fluxo%20%282%29.pdf#page=2)",
    );
    expect(repairLink(relative, target, "Notas/N.md")).toBe(
      "[b](../Novo%20Dir/Fluxo%20%282%29.pdf)",
    );
    expect(repairLink(angle, target, "Notas/N.md")).toBe(
      "[c](<Novo Dir/Fluxo (2).pdf>)",
    );
  });

  it("aplica vários reparos e recusa uma nota alterada", () => {
    const text = "A [[V/a.pdf#page=1|p. 1]] B [[V/b.pdf]] C [[V/a.pdf]]";
    const refs = findPdfReferences(text);
    const repairs = [
      { reference: refs[0], path: "N/a.pdf" },
      { reference: refs[2], path: "N/a.pdf" },
    ];
    expect(applyRepairs(text, "x.md", repairs)).toBe(
      "A [[N/a.pdf#page=1|p. 1]] B [[V/b.pdf]] C [[N/a.pdf]]",
    );
    expect(
      applyRepairs("Novo início. " + text, "x.md", repairs),
    ).toBeUndefined();
  });

  it("repete a auditoria sem novas pendências após o reparo", () => {
    const inventory = {
      pdfs,
      moves: [["Velho", "Apostilas"]] as [string, string][],
    };
    const text = "[[Velho/Fluxo de Caixa.pdf#page=2|p. 2]]";
    const [finding] = auditNote("n.md", text, inventory);
    const fixed = applyRepairs(text, "n.md", [
      { reference: finding.reference, path: finding.proposal! },
    ])!;
    expect(auditNote("n.md", fixed, inventory)[0].diagnosis).toBe("ok");
  });
});

it("gera relatório localizável sem o leitor", () => {
  const findings = auditNote(
    "Pasta/Nota | 1.md",
    "ok [[Livros/Contabilidade.pdf]]\n[[Sumiu.pdf#page=3|p. 3]]",
    { pdfs },
  );
  const report = auditReport(findings, new Date("2026-12-21T00:00:00Z"));
  expect(report).toContain("2 link(s) em 1 nota(s). 1 pendência(s).");
  expect(report).toContain(
    "| Pasta/Nota \\| 1.md | 2:1 | `[[Sumiu.pdf#page=3\\|p. 3]]` | quebrada | 3 |",
  );
});
