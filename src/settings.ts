/**
 * Configurações do InkLayer PDF, gravadas pelo Obsidian em
 * `data.json` na pasta do plugin.
 *
 * Este módulo não conhece o DOM nem a API do Obsidian: só define os valores
 * padrão e valida o que vier do disco. Um `data.json` editado à mão, criado
 * por uma versão futura ou corrompido pela sincronização nunca deve impedir a
 * abertura do plugin; cada campo inválido volta ao padrão isoladamente.
 */

/** Uma cor da paleta do menu: nome legível e código `#rrggbb` minúsculo. */
export interface Swatch {
  name: string;
  color: string;
}

/**
 * Modelos da exportação para Markdown. Aceitam `{{text}}`,
 * `{{page}}`, `{{link}}`, `{{color}}` e `{{note}}`; ver `fill` em
 * `export.ts`. Ficam aqui, e não na exportação, para as configurações não
 * dependerem do módulo de exportação.
 */
export interface ExportTemplates {
  /** Grifo com texto do PDF. */
  highlight: string;
  /** Grifo sem texto, como o marca-texto livre em página escaneada. */
  bare: string;
  /** Post-it, vinculado ou independente. */
  comment: string;
}

export const defaultTemplates: Readonly<ExportTemplates> = {
  highlight:
    "> [!quote] Trecho Destacado ({{color}})\n> {{text}}\n> \\- {{link}}",
  bare: "- Grifo {{color}} sem texto: {{link}}",
  comment: "> [!note] Comentário:\n> {{note}}\n> \\- {{link}}",
};

export interface InkSettings {
  /** Pasta do cofre onde ficam os arquivos `<uuid>.ink.json`. */
  folder: string;
  /** Cores oferecidas no menu de ferramentas, na ordem exibida. */
  palette: Swatch[];
  /**
   * Espera, em milissegundos, entre o último traço e a gravação no cofre.
   * Os traços ficam no diário local nesse intervalo e não se perdem.
   */
  saveDelay: number;
  /**
   * Experimental: no PDF em Ler e nos cadernos, a caneta
   * escreve e o dedo navega. O cadeado bloqueia a navegação.
   */
  autoSwitch: boolean;
  /** Modelos da exportação para Markdown. */
  templates: ExportTemplates;
}

/** Limites aceitos para cada campo numérico. */
export const limits = {
  saveDelay: { min: 500, max: 10_000 },
  palette: { min: 1, max: 10 },
  name: 40,
  template: 2000,
} as const;

export const defaultFolder = ".__lib/ink";

export const defaultPalette: readonly Swatch[] = [
  { name: "Azul", color: "#2255d5" },
  { name: "Vermelho", color: "#cd3535" },
  { name: "Verde", color: "#00805e" },
  { name: "Preto", color: "#20212a" },
  { name: "Amarelo", color: "#ffde00" },
];

/** Cópia nova dos valores padrão, para ninguém alterar a constante. */
export function defaultSettings(): InkSettings {
  return {
    folder: defaultFolder,
    palette: defaultPalette.map((swatch) => ({ ...swatch })),
    saveDelay: 1500,
    autoSwitch: false,
    templates: { ...defaultTemplates },
  };
}

/**
 * Normaliza o caminho da pasta de tinta. Retorna `undefined` quando ele não
 * pode ser usado com segurança:
 * - vazio, absoluto fora do cofre (`..`) ou com segmentos `.`;
 * - dentro da pasta de configuração do Obsidian (`configDir`), que alguns
 *   transportes não sincronizam e que o próprio Obsidian reescreve;
 * - com caracteres proibidos no Windows ou no Android.
 */
export function normalizeFolder(raw: unknown, configDir = ".obsidian") {
  if (typeof raw !== "string") return;
  const parts = raw
    .trim()
    .replace(/\\/g, "/")
    .split("/")
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) return;
  if (parts.some((part) => part === "." || part === "..")) return;
  if (parts.some((part) => /[:*?"<>|\p{Cc}]/u.test(part))) return;
  if (parts[0] === configDir) return;
  return parts.join("/");
}

/** Aceita `#rgb` ou `#rrggbb` e devolve sempre `#rrggbb` minúsculo. */
export function normalizeColor(raw: unknown) {
  if (typeof raw !== "string") return;
  const value = raw.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(value)) return value;
  if (/^#[0-9a-f]{3}$/.test(value))
    return "#" + [...value.slice(1)].map((digit) => digit + digit).join("");
}

/**
 * Valida a paleta. Ignora entradas inválidas e cores repetidas, porque o
 * painel de anotações e a exportação identificam o grifo pelo código da cor.
 * Sem nenhuma cor válida, volta à paleta padrão.
 */
export function normalizePalette(raw: unknown): Swatch[] {
  const result: Swatch[] = [];
  if (Array.isArray(raw))
    for (const item of raw as (Partial<Record<string, unknown>> | null)[]) {
      const color = normalizeColor(item?.color);
      if (!color || result.some((swatch) => swatch.color === color)) continue;
      const name =
        typeof item?.name === "string" && item.name.trim()
          ? item.name.trim().slice(0, limits.name)
          : color;
      result.push({ name, color });
      if (result.length === limits.palette.max) break;
    }
  return result.length
    ? result
    : defaultPalette.map((swatch) => ({ ...swatch }));
}

/**
 * Valida os modelos. Um modelo vazio, só com espaços ou longo demais volta ao
 * padrão, para a exportação nunca gerar blocos em branco por engano. As
 * quebras de linha do Windows viram `\n`.
 */
export function normalizeTemplates(raw: unknown): ExportTemplates {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<
    string,
    unknown
  >;
  const pick = (key: keyof ExportTemplates) => {
    const value = data[key];
    if (typeof value !== "string" || !value.trim())
      return defaultTemplates[key];
    if (value.length > limits.template) return defaultTemplates[key];
    return value.replace(/\r\n?/g, "\n");
  };
  return {
    highlight: pick("highlight"),
    bare: pick("bare"),
    comment: pick("comment"),
  };
}

function bounded(raw: unknown, range: { min: number; max: number }) {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return;
  return Math.min(range.max, Math.max(range.min, Math.round(raw)));
}

/** Lê o conteúdo de `data.json`, completando o que faltar com o padrão. */
export function normalizeSettings(
  raw: unknown,
  configDir = ".obsidian",
): InkSettings {
  const base = defaultSettings();
  if (!raw || typeof raw !== "object") return base;
  const data = raw as Record<string, unknown>;
  return {
    folder: normalizeFolder(data.folder, configDir) ?? base.folder,
    palette:
      data.palette === undefined
        ? base.palette
        : normalizePalette(data.palette),
    saveDelay: bounded(data.saveDelay, limits.saveDelay) ?? base.saveDelay,
    autoSwitch:
      typeof data.autoSwitch === "boolean" ? data.autoSwitch : base.autoSwitch,
    templates: normalizeTemplates(data.templates),
  };
}
