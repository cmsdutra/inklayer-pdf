import type { Destination } from "./destination";
import { History } from "./editor";
import type { OpeningSample, ZoomSample } from "./benchmark";
import { percentile } from "./ink";
import { defaultVault, localPrefix } from "./local-keys";

/** Chave das medições de um documento no armazenamento local. */
export function metricsKey(vault = defaultVault, id = "documento") {
  return localPrefix(vault) + id + ":metrics-v1";
}
// Cada documento mantém suas medições neste aparelho mesmo após fechar a aba.
// O armazenamento local evita misturar amostras do tablet e do computador.

function finite(value: unknown): value is number {
  return Number.isFinite(value);
}

export class Metrics {
  times: number[] = [];
  simultaneous = 0;
  cancels = 0;
  pressure = 0;
  buttons = 0;
  lastPointer = "—";
  lastCancel = "—";
  // Caneta em Ler: contatos, traços cancelados, contatos sem aviso
  // de aproximação, toques tratados como palma e, em milissegundos, o tempo
  // entre a aproximação e o contato.
  penContacts = 0;
  penCancels = 0;
  penUnannounced = 0;
  penPalms = 0;
  penLeads: number[] = [];
  // Amostras de desempenho. Ficam junto dos contadores para sobreviver à
  // troca de abas e à suspensão do aplicativo durante a sessão de medição.
  openings: OpeningSample[] = [];
  zooms: Record<string, ZoomSample> = {};
  heap = 0;

  constructor(private key = metricsKey()) {}
  static restore(key = metricsKey()) {
    const metrics = new Metrics(key);
    try {
      // Conteúdo de origem incerta: cada campo é conferido antes do uso.
      const saved = JSON.parse(localStorage.getItem(key) ?? "null") as Record<
        string,
        unknown
      > | null;
      if (!saved) return metrics;
      for (const name of [
        "simultaneous",
        "cancels",
        "pressure",
        "buttons",
        "penContacts",
        "penCancels",
        "penUnannounced",
        "penPalms",
      ] as const) {
        const value = saved[name];
        if (finite(value)) metrics[name] = value;
      }
      for (const name of ["lastPointer", "lastCancel"] as const) {
        const value = saved[name];
        if (typeof value === "string") metrics[name] = value;
      }
      if (Array.isArray(saved.times))
        metrics.times = saved.times.filter(finite).slice(-1000);
      if (Array.isArray(saved.penLeads))
        metrics.penLeads = saved.penLeads.filter(finite).slice(-200);
      if (finite(saved.heap)) metrics.heap = saved.heap;
      if (Array.isArray(saved.openings))
        metrics.openings = (saved.openings as OpeningSample[])
          .filter((o) => Number.isFinite(o?.viewer) && Number.isFinite(o?.ink))
          .slice(-100);
      if (saved.zooms && typeof saved.zooms === "object")
        for (const [key, z] of Object.entries(
          saved.zooms as Record<string, ZoomSample>,
        ))
          if (Number.isFinite(z?.pixels) && Number.isFinite(z?.surfaces))
            metrics.zooms[key] = { pixels: z.pixels, surfaces: z.surfaces };
    } catch {
      /* Uma leitura inválida não deve impedir a abertura do PDF. */
    }
    return metrics;
  }
  /** Conta um contato da caneta em Ler e o aviso prévio, se houve. */
  penContact(lead?: number) {
    this.penContacts++;
    if (lead === undefined) this.penUnannounced++;
    else this.penLeads.push(lead);
    if (this.penLeads.length > 200) this.penLeads.shift();
  }
  penSummary() {
    return (
      `caneta em Ler ${this.penContacts} (cancelados ${this.penCancels}, ` +
      `sem aviso ${this.penUnannounced}, palmas ${this.penPalms}, ` +
      `aviso mediana ${percentile(this.penLeads, 0.5)} ` +
      `p5 ${percentile(this.penLeads, 0.05)} ms)`
    );
  }
  /** Registra o pico de pixels do zoom atual sem crescer a cada rolagem. */
  surfaces(key: string, pixels: number, surfaces: number) {
    const previous = this.zooms[key];
    if (!previous || pixels > previous.pixels)
      this.zooms[key] = { pixels, surfaces };
  }
  /**
   * Começa uma nova rodada de medições de desempenho. Preserva os
   * diagnósticos de entrada da caneta, que são independentes.
   */
  resetPerformance() {
    this.times = [];
    this.openings = [];
    this.zooms = {};
    this.heap = 0;
    this.checkpoint();
  }
  checkpoint() {
    try {
      localStorage.setItem(this.key, JSON.stringify(this));
    } catch {
      /* Sem espaço local, manter os contadores em memória entre abas. */
    }
  }
}

export class DocumentState {
  destination?: Destination;
  metrics: Metrics;
  constructor(id?: string, vault = defaultVault) {
    this.metrics = Metrics.restore(metricsKey(vault, id));
  }
  history = new History();
  tool: "pen" | "highlighter" | "free" | "eraser" = "pen";
  markerColor = "#ffde00";
  get marking() {
    return this.tool === "highlighter" || this.tool === "free";
  }
  get activeColor() {
    return this.marking ? this.markerColor : this.color;
  }
  invisible = false;
  color = "#2255d5";
  width = 0.0015;
  writing = false;
  /** A caneta também escreve em Ler. */
  penRouting = false;
  /** A caneta pode escrever agora; o menu mostra as ferramentas de tinta. */
  get inking() {
    return this.writing || (this.penRouting && !this.invisible);
  }
  hidden = true;
  pending = 0;
  failed = 0;
}
