/**
 * Auditoria e reparo de referências a PDFs no cofre.
 *
 * Liga a análise pura de `references.ts` às notas do cofre. O acesso às
 * notas passa pela interface `NoteSource`, e não diretamente pela API do
 * Obsidian. Isso permite testar o fluxo com notas em memória e, no futuro,
 * repetir a auditoria fora do aplicativo.
 *
 * Premissas e decisões:
 * - A auditoria só lê. Nada é gravado sem uma lista de reparos confirmada
 *   pelo usuário.
 * - Cada nota é gravada em uma única operação atômica (`process`). Se o
 *   texto mudou desde a prévia, a nota fica intacta e volta como
 *   desatualizada, para que a comparação seja refeita.
 * - Notas sem `.pdf` no texto são descartadas antes da análise, o que mantém
 *   a auditoria rápida em cofres grandes.
 */
import {
  applyRepairs,
  auditNote,
  intendedPath,
  linkMatches,
  type Finding,
  type PdfInventory,
  type Repair,
} from "./references";

/** Acesso mínimo às notas Markdown do cofre. */
export interface NoteSource {
  /** Caminhos das notas Markdown, relativos ao cofre. */
  notes(): string[];
  read(path: string): Promise<string>;
  /**
   * Lê e grava a nota em uma única operação. `update` devolve o novo texto
   * ou o mesmo texto para não alterar nada.
   */
  process(path: string, update: (text: string) => string): Promise<unknown>;
}

/** Audita as notas indicadas ou, sem lista, todas as notas do cofre. */
export async function auditVault(
  source: NoteSource,
  inventory: PdfInventory,
  only?: Iterable<string>,
) {
  const findings: Finding[] = [];
  for (const note of only ? [...only] : source.notes()) {
    let text: string;
    try {
      text = await source.read(note);
    } catch {
      continue; // A nota foi apagada ou ainda não sincronizou.
    }
    if (!/\.pdf/i.test(text)) continue;
    findings.push(...auditNote(note, text, inventory));
  }
  return findings;
}

/** Reparo escolhido na prévia, ligado à ocorrência que o originou. */
export interface Choice {
  finding: Finding;
  /** Novo caminho do PDF, relativo ao cofre. */
  path: string;
}

export interface ApplyResult {
  /** Quantidade de links reescritos. */
  applied: number;
  /** Notas que mudaram desde a prévia e não foram gravadas. */
  stale: string[];
  /** Notas cuja gravação falhou, com a mensagem de erro. */
  failed: { note: string; error: string }[];
}

/**
 * Grava os reparos confirmados, agrupados por nota. Escolher o próprio
 * destino atual de um link não altera nada.
 */
export async function applyChoices(
  source: NoteSource,
  choices: readonly Choice[],
): Promise<ApplyResult> {
  const byNote = new Map<string, Repair[]>();
  for (const { finding, path } of choices) {
    const { reference, note } = finding;
    if (intendedPath(reference.target, note) === path) continue;
    const list = byNote.get(note) ?? [];
    list.push({ reference, path });
    byNote.set(note, list);
  }
  const result: ApplyResult = { applied: 0, stale: [], failed: [] };
  for (const [note, repairs] of byNote) {
    let stale = false;
    try {
      await source.process(note, (text) => {
        const repaired = applyRepairs(text, note, repairs);
        stale = repaired === undefined;
        return repaired ?? text;
      });
    } catch (error) {
      result.failed.push({ note, error: String(error) });
      continue;
    }
    if (stale) result.stale.push(note);
    else result.applied += repairs.length;
  }
  return result;
}

/**
 * Pendências que ainda apontam para um caminho movido. Usado depois que o
 * Obsidian move um PDF ou uma pasta e atualiza os links por conta própria:
 * se nada restar, o InkLayer não toca nas notas.
 *
 * Um link conta como pendente se ainda indica o caminho antigo, inclusive
 * pelo nome abreviado, ou se a auditoria propõe o novo caminho como destino.
 */
export async function pendingAfterMove(
  source: NoteSource,
  inventory: PdfInventory,
  oldPath: string,
  newPath: string,
  only?: Iterable<string>,
) {
  const findings = await auditVault(source, inventory, only);
  const under = (path: string, root: string) =>
    path === root || path.startsWith(root + "/");
  return findings.filter((finding) => {
    if (finding.diagnosis === "ok") return false;
    const path = intendedPath(finding.reference.target, finding.note);
    return (
      under(path, oldPath) ||
      linkMatches(oldPath, path) ||
      finding.candidates.some((candidate) => under(candidate, newPath))
    );
  });
}
