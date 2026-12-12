import { chromium, test } from '@playwright/test';

// Temporary diagnostics (WART-24): which Chromium flags make a plain WebGPU canvas visible on CI?
const VARIANTS: Record<string, { channel?: string; args: string[] }> = {
  A_current: {
    channel: 'chromium',
    args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'],
  },
  B_vulkan_swiftshader: {
    channel: 'chromium',
    args: [
      '--enable-unsafe-webgpu',
      '--enable-features=Vulkan',
      '--use-vulkan=swiftshader',
      '--disable-vulkan-surface',
      '--use-angle=swiftshader',
      '--use-webgpu-adapter=swiftshader',
    ],
  },
  C_angle_vulkan: {
    channel: 'chromium',
    args: [
      '--enable-unsafe-webgpu',
      '--enable-features=Vulkan,UseSkiaRenderer',
      '--use-angle=vulkan',
      '--use-vulkan=swiftshader',
      '--disable-vulkan-surface',
      '--use-webgpu-adapter=swiftshader',
    ],
  },
  D_headless_shell: {
    args: ['--enable-unsafe-webgpu', '--enable-features=Vulkan', '--use-angle=swiftshader', '--use-webgpu-adapter=swiftshader'],
  },
  E_no_gpu_compositing: {
    channel: 'chromium',
    args: [
      '--enable-unsafe-webgpu',
      '--enable-features=Vulkan',
      '--use-angle=swiftshader',
      '--use-webgpu-adapter=swiftshader',
      '--disable-gpu-compositing',
    ],
  },
  G_unsafe_swiftshader: {
    channel: 'chromium',
    args: [
      '--enable-unsafe-webgpu',
      '--enable-features=Vulkan',
      '--use-angle=swiftshader',
      '--use-webgpu-adapter=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
      '--enable-gpu-rasterization',
      '--enable-zero-copy',
    ],
  },
  H_angle_vulkan_features: {
    channel: 'chromium',
    args: [
      '--enable-unsafe-webgpu',
      '--enable-features=Vulkan,DefaultANGLEVulkan,VulkanFromANGLE',
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--use-webgpu-adapter=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
    ],
  },
  I_gl_egl: {
    channel: 'chromium',
    args: ['--enable-unsafe-webgpu', '--use-gl=egl', '--use-webgpu-adapter=swiftshader', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
  },
  F_ignore_blocklist: {
    channel: 'chromium',
    args: [
      '--enable-unsafe-webgpu',
      '--enable-features=Vulkan',
      '--use-angle=swiftshader',
      '--use-webgpu-adapter=swiftshader',
      '--ignore-gpu-blocklist',
      '--enable-gpu-rasterization',
    ],
  },
};

for (const [name, v] of Object.entries(VARIANTS)) {
  test.describe(name, () => {
    test(`diag ${name}`, async ({}, testInfo) => {
      test.skip(testInfo.project.name !== 'chromium-webgpu');
      const browser = await chromium.launch({ channel: v.channel, args: v.args });
      const page = await browser.newPage();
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
        return { format, same, info: `${adapter.info.description}/${adapter.info.architecture}` };
      });
      const png = await page.locator('#dg').screenshot();
      const px = await page.evaluate(async (b64) => {
        const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
        const img = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
        const c = new OffscreenCanvas(img.width, img.height);
        const x = c.getContext('2d')!;
        x.drawImage(img, 0, 0);
        return [...x.getImageData(10, 10, 1, 1).data];
      }, png.toString('base64'));
      console.log(`[diag] ${name} js=${JSON.stringify(info)} screenshot=${JSON.stringify(px)}`);
      await browser.close();
    });
  });
}
