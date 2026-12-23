// @vitest-environment jsdom
import { it, expect, vi } from "vitest";
import {
  hoverHold,
  palmGrace,
  PenPresence,
  PenRouter,
} from "../src/pen-routing";

/** Presença com relógio manual. */
function presence() {
  let now = 0;
  return {
    pen: new PenPresence(() => now),
    advance: (ms: number) => void (now += ms),
  };
}

it("trata como palma o toque durante o contato, inclusive em traço longo", () => {
  const { pen, advance } = presence();
  expect(pen.close()).toBe(false);
  pen.down();
  advance(60_000);
  expect(pen.close()).toBe(true);
  pen.up();
  advance(palmGrace);
  expect(pen.close()).toBe(true);
  advance(1);
  expect(pen.close()).toBe(false);
});

it("limita a espera por uma caneta parada no ar sem aviso de saída", () => {
  const { pen, advance } = presence();
  pen.near();
  advance(hoverHold);
  expect(pen.close()).toBe(true);
  advance(1);
  expect(pen.close()).toBe(false);
});

it("mede o aviso prévio e distingue o contato sem aproximação", () => {
  const { pen, advance } = presence();
  expect(pen.down()).toBeUndefined();
  pen.up();
  advance(5000);
  pen.near();
  advance(30);
  pen.near();
  advance(10);
  // O Android avisa a saída do hover imediatamente antes do contato.
  pen.away();
  expect(pen.down()).toBe(40);
  pen.up();
  // Uma aproximação abandonada não conta para o contato seguinte.
  pen.near();
  pen.away();
  advance(palmGrace + 1);
  expect(pen.down()).toBeUndefined();
});

it("libera a palma mesmo se a página sair do DOM antes do fim do toque", () => {
  const root = document.createElement("div");
  document.body.appendChild(root);
  const { pen, advance } = presence();
  const host = {
    available: () => true,
    onPage: () => true,
    start: vi.fn(),
    follow: vi.fn(),
    palm: vi.fn(),
  };
  const router = new PenRouter(root, host, pen);
  const send = (target: EventTarget, type: string, pointerType: string) =>
    target.dispatchEvent(
      Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true }), {
        pointerType,
        pointerId: pointerType === "pen" ? 1 : 2,
      }),
    );
  const touch = () =>
    root.dispatchEvent(
      new Event("touchstart", { bubbles: true, cancelable: true }),
    );
  send(root, "pointermove", "pen");
  send(root, "pointerdown", "touch");
  expect(host.palm).toHaveBeenCalledTimes(1);
  expect(touch()).toBe(false);
  send(document, "pointercancel", "touch");
  expect(touch()).toBe(true);
  // Sem a caneta por perto, o dedo não é interceptado.
  advance(hoverHold + 1);
  send(root, "pointerdown", "touch");
  expect(host.palm).toHaveBeenCalledTimes(1);
  expect(touch()).toBe(true);
  router.destroy();
  send(root, "pointerdown", "pen");
  expect(host.start).not.toHaveBeenCalled();
  root.remove();
});
