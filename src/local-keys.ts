/**
 * Prefixo das chaves do armazenamento local (`localStorage`).
 *
 * O armazenamento local pertence ao aplicativo, não ao cofre: no computador,
 * cofres abertos no mesmo Obsidian enxergam as mesmas chaves. Incluir o nome
 * do cofre separa os diários de gravação, o identificador do aparelho e as
 * medições de cada um.
 *
 * O formato `inklayer-pdf:<cofre>:` precisa ser mantido: rascunhos pendentes e
 * medições já gravados são encontrados por ele.
 */
export function localPrefix(vault: string) {
  return "inklayer-pdf:" + vault + ":";
}

/** Cofre usado quando nenhum nome é informado, como nos testes. */
export const defaultVault = "cofre";
