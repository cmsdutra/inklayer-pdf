// PDF sintético com texto selecionável e alvos fixos. Usar apenas ASCII
// mantém as posições da tabela xref iguais aos deslocamentos em bytes.
export function fixture() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  const kids = [];
  for (let page = 1; page <= 6; page++) {
    const id = objects.length + 1;
    kids.push(id + " 0 R");
    const lines = ["0.75 G 1 w", "60 90 480 600 re S"];
    for (let y = 150; y < 690; y += 60)
      lines.push("60 " + y + " m 540 " + y + " l S");
    for (const x of [60, 540])
      for (const y of [90, 690])
        lines.push([x - 6, y - 6, 12, 12, "re f"].join(" "));
    lines.push(
      "BT /F1 20 Tf 60 750 Td (InkLayer PDF   /   Exemplo   /   " +
        page +
        ") Tj ET",
      "BT /F1 13 Tf 60 716 Td (Selecione este texto e circule os quatro alvos.) Tj ET",
    );
    const stream = lines.join("\n") + "\n";
    objects.push(
      "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F1 3 0 R >> >> /Contents " +
        (id + 1) +
        " 0 R >>",
      "<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream",
    );
  }
  objects[1] =
    "<< /Type /Pages /Count " +
    kids.length +
    " /Kids [" +
    kids.join(" ") +
    "] >>";
  let body = "%PDF-1.4\n";
  let table = "xref\n0 " + (objects.length + 1) + "\n0000000000 65535 f \n";
  objects.forEach((obj, i) => {
    table += String(body.length).padStart(10, "0") + " 00000 n \n";
    body += i + 1 + " 0 obj\n" + obj + "\nendobj\n";
  });
  return Buffer.from(
    body +
      table +
      "trailer\n<< /Root 1 0 R /Size " +
      (objects.length + 1) +
      " >>\nstartxref\n" +
      body.length +
      "\n%%EOF\n",
  );
}
