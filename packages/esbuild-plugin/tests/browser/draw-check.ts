import { expect, type Page } from '@playwright/test';

/**
 * Waits (up to 10 s) until the first `canvas` of the page, shadow roots included, shows a chart:
 * a pixel near the plot centre differs from the pixel at (2, 2). Released builds have no X7 hook, so
 * this reads the pixels of an element screenshot: the PNG is decoded in the page with
 * `createImageBitmap` and drawn to a scratch canvas, so it works for any canvas context type.
 *
 * "Near the plot centre" is the 41 x 41 pixel square around the centre of the canvas: the exact centre
 * pixel of a chart can be empty background.
 */
export async function expectDrawn(page: Page): Promise<void> {
  await expect
    .poll(
      async () => {
        const canvas = page.locator('canvas').first();
        if ((await canvas.count()) === 0) return 'no-canvas';
        const png = await canvas.screenshot();
        return page.evaluate(async (base64) => {
          const bytes = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
          const scratch = document.createElement('canvas');
          scratch.width = bitmap.width;
          scratch.height = bitmap.height;
          const ctx = scratch.getContext('2d')!;
          ctx.drawImage(bitmap, 0, 0);
          const corner = ctx.getImageData(2, 2, 1, 1).data;
          const cx = Math.floor(bitmap.width / 2);
          const cy = Math.floor(bitmap.height / 2);
          const half = Math.min(20, cx, cy);
          const area = ctx.getImageData(cx - half, cy - half, 2 * half + 1, 2 * half + 1).data;
          for (let i = 0; i < area.length; i += 4) {
            if (area[i] !== corner[0] || area[i + 1] !== corner[1] || area[i + 2] !== corner[2] || area[i + 3] !== corner[3]) return 'drawn';
          }
          return 'blank';
        }, png.toString('base64'));
      },
      { intervals: [100], timeout: 10_000, message: 'a pixel near the plot centre differs from the pixel at (2,2)' },
    )
    .toBe('drawn');
}

/** The `<pkg>-<hash>.wasm` URLs a page requests and gets with status 200, in the order they come back. */
export function watchWasm(page: Page): string[] {
  const urls: string[] = [];
  page.on('response', (res) => {
    const { pathname } = new URL(res.url());
    if (pathname.endsWith('.wasm') && res.status() === 200) urls.push(pathname);
  });
  return urls;
}
