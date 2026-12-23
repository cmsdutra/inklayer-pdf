import { decode, encode } from "./sample";
import { createCanvas, loadImage, type Canvas } from "@napi-rs/canvas";
import { expect, it } from "vitest";
import { createEntry, inkOf, merge } from "../src/document";
import { composeCrop, drawStroke } from "../src/render";

// O canvas nativo de teste implementa as operações 2D usadas pelo navegador.
function context(canvas: Canvas) {
  return canvas.getContext("2d") as unknown as CanvasRenderingContext2D;
}

it("mantém o contraste, a posição e a opacidade por gesto ao reabrir e recortar em PNG", async () => {
  const marker = createEntry(
    {
      page: 1,
      color: "#ffde00",
      width: 0.025,
      opacity: 0.35,
      points: [
        [0.2, 0.5, 0.1],
        [0.7, 0.5, 0.9],
        [0.4, 0.5, 0.2],
      ],
    },
    "tablet",
  );
  const [restored] = inkOf(decode(encode(merge([marker]))).values());
  expect(restored).toEqual(marker);
  const page = createCanvas(800, 200);
  const base = context(page);
  base.fillStyle = "white";
  base.fillRect(0, 0, 800, 200);
  base.fillStyle = "black";
  base.fillRect(400, 90, 5, 20);
  const preview = createCanvas(800, 200);
  const screen = context(preview);
  screen.drawImage(page as unknown as HTMLCanvasElement, 0, 0);
  drawStroke(screen, restored, 800, 200);
  expect(screen.globalAlpha).toBe(1);

  const crop = createCanvas(500, 60);
  composeCrop(
    context(crop),
    page as unknown as HTMLCanvasElement,
    [restored],
    100,
    70,
  );
  const png = await loadImage(crop.toBuffer("image/png"));
  const result = createCanvas(500, 60).getContext("2d");
  result.drawImage(png, 0, 0);
  const pixel = (x: number, y = 30) =>
    Array.from(result.getImageData(x, y, 1, 1).data);
  expect(pixel(20)).toEqual([255, 255, 255, 255]);
  expect(pixel(100, 15)).toEqual(pixel(20));
  expect(pixel(100)[2]).toBeCloseTo(166, 0);
  expect(pixel(100)).toEqual(pixel(360));
  expect(pixel(302)[0]).toBeLessThan(100);
  expect(pixel(302)).toEqual(
    Array.from(screen.getImageData(402, 100, 1, 1).data),
  );
  expect(base.getImageData(200, 100, 1, 1).data[2]).toBe(255);
});
