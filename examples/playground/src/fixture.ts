// The `?fixture=<name>` route (WART-22), for manual viewing of a committed scene fixture.
// It imports the test glue directly (X15 style, not through `init({ wasm })`), so it needs
// `pnpm build:wasm:test` first.
import { labelsFromScene } from '../../../packages/api/src/labels/fromScene';
import { LabelLayer } from '../../../packages/api/src/labels/layer';

declare const __REPO_ROOT__: string;

interface FixtureGlue {
  default(opts: { module_or_path: string }): Promise<unknown>;
  fixture_render_canvas2d(canvas: HTMLCanvasElement, sceneJson: string, w: number, h: number, dpr: number): void;
}

interface GpuFixtureGlue {
  default(opts: { module_or_path: string }): Promise<unknown>;
  set_gpu_backend_pref(pref: string): void;
  fixture_render_gpu(canvas: HTMLCanvasElement, sceneJson: string, w: number, h: number, dpr: number): Promise<void>;
}

function show(container: HTMLElement, text: string): void {
  const p = document.createElement('p');
  p.textContent = text;
  container.replaceChildren(p);
}

/** Replaces the chart area with a 640x400 canvas showing `tests/fixtures/<name>.scene.json`, with its text marks as DOM labels over it. */
export async function runFixture(
  container: HTMLElement,
  name: string,
  renderer: string | null,
  gpuBackend: string = 'auto',
): Promise<void> {
  const gpu = renderer === 'gpu' || renderer === 'gpu-webgl2';
  if (!/^[\w-]+$/.test(name)) {
    show(container, `unknown fixture: ${name}`);
    return;
  }
  const fs = `/@fs${__REPO_ROOT__}`;
  const pkg = gpu ? 'gpu' : 'canvas';
  let glue: FixtureGlue & GpuFixtureGlue;
  try {
    glue = (await import(/* @vite-ignore */ `${fs}/packages/conformance/wasm/${pkg}.test.js`)) as FixtureGlue &
      GpuFixtureGlue;
    await glue.default({ module_or_path: `${fs}/packages/conformance/wasm/${pkg}.test.wasm` });
  } catch {
    show(container, 'fixture build missing: run pnpm build:wasm:test');
    return;
  }
  try {
    const res = await fetch(`${fs}/tests/fixtures/${name}.scene.json`);
    if (!res.ok) throw new Error(`unknown fixture: ${name}`);
    const json = await res.text();
    // The dev server answers a missing file with the page, so a non-JSON body is an unknown name.
    if (!json.trimStart().startsWith('{')) throw new Error(`unknown fixture: ${name}`);
    const canvas = document.createElement('canvas');
    canvas.id = 'fixture-canvas';
    canvas.style.width = '640px';
    canvas.style.height = '400px';
    // The wrapper is the label layer's host (WART-23): labels sit over the canvas.
    const wrapper = document.createElement('div');
    wrapper.id = 'fixture-host';
    wrapper.style.cssText = 'position: relative; width: 640px; height: 400px';
    wrapper.append(canvas);
    container.replaceChildren(wrapper);
    new LabelLayer(wrapper).update(labelsFromScene(JSON.parse(json)));
    if (gpu) {
      // The backend follows the playground's WebGL2 option; it is read once, for this canvas.
      glue.set_gpu_backend_pref(gpuBackend);
      await glue.fixture_render_gpu(canvas, json, 640, 400, window.devicePixelRatio);
    } else {
      glue.fixture_render_canvas2d(canvas, json, 640, 400, window.devicePixelRatio);
    }
  } catch (err) {
    show(container, err instanceof Error ? err.message : String(err));
  }
}
