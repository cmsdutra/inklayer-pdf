import { defaultPalette, type Swatch } from "./settings";

/**
 * Paleta ativa do menu de ferramentas.
 *
 * Fica aqui, e não no menu, porque o painel de anotações e a
 * exportação também precisam dar nome às cores dos grifos. A
 * paleta vem das configurações: o plugin chama `setPalette` ao carregar e a
 * cada alteração. Uma cor fora da paleta, vinda de outro aparelho ou removida pelo usuário,
 * continua aparecendo pelo código hexadecimal.
 */
let active: readonly Swatch[] = defaultPalette;

/** Cores oferecidas hoje no menu, na ordem configurada. */
export function palette(): readonly Swatch[] {
  return active;
}

/** Troca a paleta ativa. Os menus abertos depois da troca já a usam. */
export function setPalette(swatches: readonly Swatch[]) {
  active = swatches.length ? swatches : defaultPalette;
}

/** Nome legível de uma cor, sem diferenciar maiúsculas no código. */
export function colorName(color: string) {
  const hex = color.toLowerCase();
  return (
    active.find((swatch) => swatch.color === hex)?.name ??
    defaultPalette.find((swatch) => swatch.color === hex)?.name ??
    hex
  );
}
