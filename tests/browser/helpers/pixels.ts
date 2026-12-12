import type { Page } from '@playwright/test';

export type Rgba = [r: number, g: number, b: number, a: number];

/** One backing-store pixel of the 2d canvas matching `selector`, read with `getImageData`. */
export async function readPixel(page: Page, selector: string, x: number, y: number): Promise<Rgba> {
  return page.evaluate(
    ({ selector, x, y }) => {
      const canvas = document.querySelector<HTMLCanvasElement>(selector);
      if (!canvas) throw new Error(`no canvas matches ${selector}`);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error(`${selector} has no 2d context`);
      const d = ctx.getImageData(x, y, 1, 1).data;
      return [d[0], d[1], d[2], d[3]] as [number, number, number, number];
    },
    { selector, x, y },
  );
}

/** The pixel at `floor(w/2), floor(h/2)` of the canvas's backing store. */
export async function centrePixel(page: Page, selector: string): Promise<Rgba> {
  const { w, h } = await page.evaluate((selector) => {
    const canvas = document.querySelector<HTMLCanvasElement>(selector);
    if (!canvas) throw new Error(`no canvas matches ${selector}`);
    return { w: canvas.width, h: canvas.height };
  }, selector);
  return readPixel(page, selector, Math.floor(w / 2), Math.floor(h / 2));
}

/**
 * The centre pixel of a Playwright element screenshot of `selector`. For canvases without a
 * readable 2d context (WebGPU, or `bitmaprenderer` on the WebGL2 route).
 */
export async function screenshotCentrePixel(page: Page, selector: string): Promise<Rgba> {
  const png = await page.locator(selector).screenshot();
  return page.evaluate(async (b64) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
    const img = await createImageBitmap(blob);
    const c = new OffscreenCanvas(img.width, img.height);
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(Math.floor(img.width / 2), Math.floor(img.height / 2), 1, 1).data;
    return [d[0], d[1], d[2], d[3]] as [number, number, number, number];
  }, png.toString('base64'));
}
