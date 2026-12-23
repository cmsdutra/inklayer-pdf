import { PenPresence } from "./pen-routing";

/**
 * Presença da caneta sobre o caderno (experimental).
 *
 * A folha já recebe a caneta diretamente, por isso o `PenRouter` do leitor de
 * PDF não é necessário. Este módulo só observa os eventos, sem cancelá-los,
 * para informar se um toque deve ser tratado como palma.
 */
export function trackPen(
  viewport: HTMLElement,
  /** Chamado antes de a folha receber o contato da caneta. */
  onContact: (event: PointerEvent) => void,
  presence = new PenPresence(),
) {
  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  const isPen = (e: PointerEvent) => e.pointerType === "pen";
  viewport.addEventListener(
    "pointerdown",
    (e) => {
      if (!isPen(e)) return;
      presence.down();
      onContact(e);
    },
    options,
  );
  viewport.addEventListener(
    "pointermove",
    (e) => {
      if (isPen(e) && !e.buttons) presence.near();
    },
    options,
  );
  viewport.addEventListener(
    "pointerleave",
    (e) => {
      // `pointerleave` dos elementos internos também passa pela captura.
      if (e.target === viewport && isPen(e)) presence.away();
    },
    options,
  );
  // No documento: a caneta pode levantar fora da folha, e um contato que não
  // termina bloquearia o dedo para sempre.
  for (const type of ["pointerup", "pointercancel"] as const)
    viewport.ownerDocument.addEventListener(
      type,
      (e) => {
        if (isPen(e)) presence.up();
      },
      options,
    );
  return {
    /** Um toque que começa agora deve ser tratado como palma? */
    palm: () => presence.close(),
    dispose: () => listeners.abort(),
  };
}
