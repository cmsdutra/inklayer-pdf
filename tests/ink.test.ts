import { describe, it, expect } from "vitest";

import {
  lineWidth,
  resolution,
  sample,
  validStroke,
  percentile,
} from "../src/ink";

describe("geometria da tinta", () => {
  it.each([0.5, 1, 2.5])("normaliza o zoom %s", (zoom) => {
    const width = 600 * zoom,
      height = 800 * zoom;
    expect(
      sample(
        {
          clientX: width / 2 + 10,
          clientY: height / 4 + 20,
          pressure: 0.4,
        } as PointerEvent,
        { left: 10, top: 20, width, height } as DOMRect,
      ),
    ).toEqual([0.5, 0.25, 0.4]);
    expect(
      resolution(width, height, 3).reduce((a, b) => a * b),
    ).toBeLessThanOrEqual(2_000_000);
  });
  it("rejeita dados fora da página", () => {
    expect(validStroke({ page: 0, points: [[0, 0, 1]] })).toBe(false);
    expect(validStroke({ page: 1, points: [[0, 2, 1]] })).toBe(false);
  });
  it("calcula o percentil sem alterar as amostras", () => {
    const values = [20, 10, 15];
    expect(percentile(values, 0.95)).toBe("20.0");
    expect(percentile(values, 0.5)).toBe("15.0");
    expect(values[0]).toBe(20);
  });
});
it("distingue as pressões típicas de uma caneta ativa", () => {
  expect(lineWidth(1200, 0.43)).toBeGreaterThan(lineWidth(1200, 0.1));
  expect(lineWidth(1200, 0.43)).toBeCloseTo(2 * lineWidth(600, 0.43));
});
