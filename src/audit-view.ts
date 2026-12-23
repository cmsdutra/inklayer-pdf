/**
 * Prévia da auditoria de referências a PDFs.
 *
 * Desenha as pendências com o link atual e o proposto lado a lado. Cada
 * pendência tem uma lista de destinos. "Não alterar" é sempre a primeira
 * opção, e só propostas confiáveis e sem necessidade de revisão já vêm
 * escolhidas. O botão **Aplicar** entrega apenas as escolhas feitas.
 *
 * Premissas:
 * - Esta classe só desenha e coleta escolhas. Ela não lê nem grava notas;
 *   quem a usa decide o que fazer com `onApply`, `onCopy` e `onClose`.
 * - O elemento recebido pode ser o conteúdo de um `Modal` do Obsidian ou
 *   uma `div` comum nos testes.
 */
import { diagnosisLabel, repairLink, type Finding } from "./references";
import type { Choice } from "./audit";

/** Quantidade máxima de pendências desenhadas de uma vez. */
export const visibleFindings = 200;

export class AuditView {
  /** Escolha atual de cada pendência. Ausente significa "Não alterar". */
  private choices = new Map<Finding, string>();
  private findings: Finding[] = [];
  onApply?: (choices: Choice[]) => void;
  onCopy?: () => void;
  onClose?: () => void;

  constructor(private root: HTMLElement) {
    root.classList.add("inklayer-audit");
  }

  /** Escolhas confirmadas pelo usuário, na ordem das pendências. */
  selected(): Choice[] {
    return this.findings.flatMap((finding) => {
      const path = this.choices.get(finding);
      return path ? [{ finding, path }] : [];
    });
  }

  /** Mostra o resultado de uma auditoria, com um aviso opcional no topo. */
  show(findings: readonly Finding[], status?: string) {
    const pending = findings.filter((f) => f.diagnosis !== "ok");
    this.findings = pending;
    this.choices.clear();
    for (const f of pending)
      if (f.proposal && !f.review) this.choices.set(f, f.proposal);

    const root = this.root;
    root.replaceChildren();
    const title = document.createElement("h2");
    title.textContent = "Referências a PDFs";
    root.append(title);
    if (status) {
      const notice = document.createElement("p");
      notice.className = "inklayer-audit-status";
      notice.textContent = status;
      root.append(notice);
    }
    const notes = new Set(findings.map((f) => f.note)).size;
    const summary = document.createElement("p");
    summary.textContent =
      findings.length +
      " link(s) para PDF em " +
      notes +
      " nota(s). " +
      (pending.length
        ? pending.length + " pendência(s)."
        : "Nenhuma pendência encontrada.");
    root.append(summary);

    const list = document.createElement("div");
    list.className = "inklayer-audit-list";
    for (const finding of pending.slice(0, visibleFindings))
      list.append(this.item(finding));
    root.append(list);
    if (pending.length > visibleFindings) {
      const more = document.createElement("p");
      more.textContent =
        "Mostrando " +
        visibleFindings +
        " pendências. Copie o relatório para ver todas e repita após aplicar.";
      root.append(more);
    }

    const footer = document.createElement("div");
    footer.className = "inklayer-audit-actions";
    const apply = this.button("Aplicar escolhidos", () =>
      this.onApply?.(this.selected()),
    );
    apply.classList.add("mod-cta");
    apply.disabled = !pending.length;
    footer.append(
      apply,
      this.button("Copiar relatório", () => this.onCopy?.()),
      this.button("Fechar", () => this.onClose?.()),
    );
    root.append(footer);
  }

  private button(text: string, action: () => void) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = text;
    button.onclick = action;
    return button;
  }

  /** Uma pendência: local, diagnóstico, link atual, destino e prévia. */
  private item(finding: Finding) {
    const { reference, note } = finding;
    const box = document.createElement("div");
    box.className = "inklayer-audit-item";
    box.dataset.diagnosis = finding.diagnosis;

    const where = document.createElement("div");
    where.className = "inklayer-audit-where";
    where.textContent =
      note +
      " · linha " +
      reference.line +
      " · " +
      diagnosisLabel[finding.diagnosis] +
      (finding.review ? " · revisar trecho" : "");
    const message = document.createElement("p");
    message.textContent = finding.message;

    const current = this.code("Atual", reference.raw);
    const proposed = this.code("Proposto", "");
    const update = () => {
      const path = this.choices.get(finding);
      proposed.hidden = !path;
      proposed.querySelector("code")!.textContent = path
        ? repairLink(reference, path, note)
        : "";
    };
    box.append(where, message, current);

    if (finding.candidates.length) {
      const select = document.createElement("select");
      select.setAttribute("aria-label", "Destino do link");
      select.append(new Option("Não alterar", ""));
      for (const path of finding.candidates)
        select.append(
          new Option(
            path + (path === finding.proposal ? " (sugerido)" : ""),
            path,
          ),
        );
      select.value = this.choices.get(finding) ?? "";
      select.onchange = () => {
        if (select.value) this.choices.set(finding, select.value);
        else this.choices.delete(finding);
        update();
      };
      box.append(select, proposed);
    }
    update();
    return box;
  }

  private code(label: string, text: string) {
    const row = document.createElement("div");
    row.className = "inklayer-audit-link";
    const name = document.createElement("span");
    name.textContent = label;
    const code = document.createElement("code");
    code.textContent = text;
    row.append(name, code);
    return row;
  }
}
