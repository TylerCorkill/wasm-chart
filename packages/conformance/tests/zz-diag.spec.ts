import { test } from '@playwright/test';

// Temporary diagnostics (WART-24): can this runner show a plain WebGPU canvas?
test('diag: plain WebGPU clear is visible', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'chromium-webgpu');
  await page.goto('http://localhost:4174/');
  await page.waitForFunction(() => 'fixturePage' in window);
  const info = await page.evaluate(async () => {
    const gpu = (navigator as any).gpu;
    const adapter = await gpu.requestAdapter();
    const device = await adapter.requestDevice();
    const canvas = document.createElement('canvas');
    canvas.id = 'dg';
    canvas.width = 64;
    canvas.height = 64;
    canvas.style.width = '64px';
    canvas.style.height = '64px';
    document.body.append(canvas);
    const ctx = canvas.getContext('webgpu') as any;
    const format = gpu.getPreferredCanvasFormat();
    ctx.configure({ device, format, alphaMode: 'premultiplied' });
    const enc = device.createCommandEncoder();
    const pass = enc.beginRenderPass({
      colorAttachments: [
        { view: ctx.getCurrentTexture().createView(), clearValue: { r: 1, g: 0, b: 0, a: 1 }, loadOp: 'clear', storeOp: 'store' },
      ],
    });
    pass.end();
    device.queue.submit([enc.finish()]);
    const read = document.createElement('canvas');
    read.width = 64;
    read.height = 64;
    const c2 = read.getContext('2d')!;
    c2.drawImage(canvas, 0, 0);
    const same = [...c2.getImageData(10, 10, 1, 1).data];
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    c2.clearRect(0, 0, 64, 64);
    c2.drawImage(canvas, 0, 0);
    const later = [...c2.getImageData(10, 10, 1, 1).data];
    return { format, same, later, info: adapter.info.description + '/' + adapter.info.architecture };
  });
  console.log('[diag] js', JSON.stringify(info));
  const png = await page.locator('#dg').screenshot();
  const px = await page.evaluate(async (b64) => {
    const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
    const img = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
    const c = new OffscreenCanvas(img.width, img.height);
    const x = c.getContext('2d')!;
    x.drawImage(img, 0, 0);
    return [...x.getImageData(10, 10, 1, 1).data];
  }, png.toString('base64'));
  console.log('[diag] screenshot', JSON.stringify(px));
});
