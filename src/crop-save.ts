import { cropFileName, cropMarkdown } from "./crop";

/**
 * Gravação do recorte de área, separada da interface.
 *
 * O PNG vai para a pasta de anexos configurada no Obsidian, resolvida em
 * relação à nota de destino quando houver uma (a imagem fica perto de onde
 * será colada) ou ao próprio PDF. O PDF e o `.ink.json` não são alterados.
 * Depois de gravar, o Markdown com a imagem e o link da página vai para a
 * área de transferência. Se a cópia for bloqueada, o arquivo continua salvo
 * e o aviso informa o caminho para inserir manualmente.
 */
export interface CropVault {
  /** Caminho livre na pasta de anexos, como `getAvailablePathForAttachment`. */
  availablePath(name: string, sourcePath: string): Promise<string>;
  /** Cria o arquivo binário e devolve o caminho final. */
  write(path: string, data: ArrayBuffer): Promise<string>;
  copy(text: string): Promise<void>;
}

/** Codifica o canvas em PNG e libera a memória do bitmap em seguida. */
export function canvasToPng(canvas: HTMLCanvasElement) {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    canvas.toBlob((blob) => {
      canvas.width = canvas.height = 0;
      if (!blob) return reject(Error("O navegador não gerou o PNG."));
      blob.arrayBuffer().then(resolve, reject);
    }, "image/png");
  });
}

/**
 * Salva o PNG e copia o Markdown. Retorna o caminho gravado, ou `undefined`
 * se a gravação falhar; nesse caso nada é copiado.
 */
export async function saveCrop(
  png: Promise<ArrayBuffer>,
  source: { pdfPath: string; page: number; notePath?: string; date: Date },
  vault: CropVault,
  notify: (message: string) => void,
) {
  let path: string;
  try {
    const name = cropFileName(source.pdfPath, source.page, source.date);
    const target = await vault.availablePath(
      name,
      source.notePath ?? source.pdfPath,
    );
    path = await vault.write(target, await png);
  } catch (error) {
    notify("Falha ao salvar o recorte. " + String(error));
    return;
  }
  try {
    await vault.copy(cropMarkdown(path, source.pdfPath, source.page));
    notify("Recorte salvo em " + path + " e copiado. Cole na nota.");
  } catch {
    notify(
      "Recorte salvo em " +
        path +
        ". Cópia bloqueada: insira ![[" +
        path +
        "]] na nota.",
    );
  }
  return path;
}
