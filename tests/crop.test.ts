import { createCanvas, type Canvas } from "@napi-rs/canvas";
import { describe, expect, it, vi } from "vitest";
import {
  cropFileName,
  cropMarkdown,
  cropPixels,
  cropRegion,
  minimumCropSide,
} from "../src/crop";
import { saveCrop } from "../src/crop-save";
import { composeCrop } from "../src/render";
import type { Stroke } from "../src/ink";

function context(canvas: Canvas) {
  return canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
}

describe("geometria do recorte", () => {
  it("aceita arrasto em qualquer direção e limita à página", () => {
    expect(cropRegion([0.6, 0.8], [0.2, 0.3])).toEqual([
      0.2,
      0.3,
      expect.closeTo(0.4),
      expect.closeTo(0.5),
    ]);
    expect(cropRegion([-0.2, 0.5], [1.4, 1.2])).toEqual([0, 0.5, 1, 0.5]);
  });

  it("arredonda para fora, limita ao bitmap e recusa áreas mínimas", () => {
    expect(cropPixels([0.101, 0.2, 0.3, 0.4], 1000, 500)).toEqual({
      left: 101,
      top: 100,
      width: 300,
      height: 200,
    });
    expect(cropPixels([0.9, 0.9, 0.5, 0.5], 1000, 500)).toEqual({
      left: 900,
      top: 450,
      width: 100,
      height: 50,
    });
    expect(cropPixels([0.5, 0.5, 0, 0.3], 1000, 500)).toBeUndefined();
    expect(
      cropPixels([0, 0, (minimumCropSide - 1) / 1000, 0.5], 1000, 500),
    ).toBeUndefined();
  });

  // A mesma área deve mostrar o mesmo traço em qualquer zoom.
  it.each([0.5, 1, 2.5])(
    "mantém o traço alinhado ao PDF no zoom de %s×",
    (zoom) => {
      const width = Math.round(600 * zoom);
      const height = Math.round(800 * zoom);
      const page = createCanvas(width, height);
      const base = context(page);
      base.fillStyle = "white";
      base.fillRect(0, 0, width, height);
      // Marca impressa no PDF em (0,5; 0,5) da página.
      base.fillStyle = "black";
      base.fillRect(
        width / 2 - 2 * zoom,
        height / 2 - 2 * zoom,
        4 * zoom,
        4 * zoom,
      );
      const stroke: Stroke = {
        page: 1,
        color: "#ff0000",
        width: 0.01,
        points: [
          [0.25, 0.5, 0.5],
          [0.45, 0.5, 0.5],
        ],
      };
      const region = cropRegion([0.2, 0.4], [0.6, 0.6]);
      const pixels = cropPixels(region, width, height)!;
      const crop = createCanvas(pixels.width, pixels.height);
      composeCrop(
        context(crop),
        page as unknown as HTMLCanvasElement,
        [stroke],
        pixels.left,
        pixels.top,
      );
      const ctx = crop.getContext("2d");
      const at = (x: number, y: number) =>
        Array.from(
          ctx.getImageData(
            Math.round(x * width - pixels.left),
            Math.round(y * height - pixels.top),
            1,
            1,
          ).data,
        );
      // A conversão erra menos de 0,5 px da posição esperada.
      expect(Math.abs(pixels.left - 0.2 * width)).toBeLessThan(0.5);
      expect(Math.abs(pixels.top - 0.4 * height)).toBeLessThan(0.5);
      expect(at(0.5, 0.5)).toEqual([0, 0, 0, 255]);
      expect(at(0.35, 0.5)).toEqual([255, 0, 0, 255]);
      expect(at(0.35, 0.45)).toEqual([255, 255, 255, 255]);
      expect(at(0.55, 0.5)).toEqual([255, 255, 255, 255]);
    },
  );
});

describe("arquivo e Markdown do recorte", () => {
  const date = new Date(2026, 11, 21, 9, 5, 7);

  it("gera nome seguro para links wiki", () => {
    expect(cropFileName("Apostilas/Fluxo de Caixa.pdf", 3, date)).toBe(
      "Fluxo de Caixa p3 20261221-090507.png",
    );
    expect(cropFileName("A/Cap. [1] #2 ^x|y.PDF", 12, date)).toBe(
      "Cap. -1- -2 -x-y p12 20261221-090507.png",
    );
  });

  it("incorpora a imagem e aponta para a página de origem", () => {
    expect(cropMarkdown("Anexos/F p3.png", "Apostilas/F.pdf", 3)).toBe(
      "![[Anexos/F p3.png]]\n\\- [[Apostilas/F.pdf#page=3|p. 3]]",
    );
  });

  it("grava nos anexos da nota de destino e copia o Markdown", async () => {
    const vault = {
      availablePath: vi.fn(async (name: string) => "Anexos/" + name),
      write: vi.fn(async (path: string) => path),
      copy: vi.fn(async () => {}),
    };
    const notify = vi.fn();
    const data = new ArrayBuffer(4);
    const path = await saveCrop(
      Promise.resolve(data),
      { pdfPath: "Apostilas/F.pdf", page: 3, notePath: "Revisão.md", date },
      vault,
      notify,
    );
    expect(path).toBe("Anexos/F p3 20261221-090507.png");
    expect(vault.availablePath).toHaveBeenCalledWith(
      "F p3 20261221-090507.png",
      "Revisão.md",
    );
    expect(vault.write).toHaveBeenCalledWith(path, data);
    expect(vault.copy).toHaveBeenCalledWith(
      "![[" + path + "]]\n\\- [[Apostilas/F.pdf#page=3|p. 3]]",
    );
    expect(notify).toHaveBeenCalledWith(expect.stringContaining("copiado"));
  });

  it("mantém o arquivo se a cópia falhar e não copia se a gravação falhar", async () => {
    const notify = vi.fn();
    const blocked = {
      availablePath: async (name: string) => name,
      write: async (path: string) => path,
      copy: async () => {
        throw Error("negado");
      },
    };
    const source = { pdfPath: "F.pdf", page: 1, date };
    expect(
      await saveCrop(
        Promise.resolve(new ArrayBuffer(1)),
        source,
        blocked,
        notify,
      ),
    ).toBe("F p1 20261221-090507.png");
    expect(notify).toHaveBeenLastCalledWith(
      expect.stringContaining("Cópia bloqueada: insira ![[F p1"),
    );
    const copy = vi.fn(async () => {});
    expect(
      await saveCrop(
        Promise.resolve(new ArrayBuffer(1)),
        source,
        {
          ...blocked,
          copy,
          write: async () => {
            throw Error("disco cheio");
          },
        },
        notify,
      ),
    ).toBeUndefined();
    expect(copy).not.toHaveBeenCalled();
    expect(notify).toHaveBeenLastCalledWith(
      expect.stringContaining("Falha ao salvar o recorte"),
    );
  });
});
