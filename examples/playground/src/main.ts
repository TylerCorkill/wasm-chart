// Playground: one chart, rendered by @wasmchart/canvas or @wasmchart/gpu (WART-9). The default
// spec is the `line-3x20` fixture (WART-30): three random walks from the shared generator.
import { Gen, walk } from '../../../tests/fixtures/gen';

type Renderer = 'canvas' | 'gpu' | 'gpu-webgl2';
type Backend = 'auto' | 'webgpu' | 'webgl2';
type CreateChart = (el: HTMLElement, spec: object) => unknown;
type Curve = 'linear' | 'step' | 'monotone';

const RENDERERS: readonly Renderer[] = ['canvas', 'gpu', 'gpu-webgl2'];
const BACKENDS: readonly Backend[] = ['auto', 'webgpu', 'webgl2'];

const container = document.getElementById('chart')!;
const specInput = document.getElementById('spec') as HTMLTextAreaElement;
const specError = document.getElementById('spec-error')!;
const status = document.getElementById('status')!;
const curveSelect = document.getElementById('curve') as HTMLSelectElement;
const radios = [...document.querySelectorAll<HTMLInputElement>('#renderer input[name="renderer"]')];

const params = new URLSearchParams(location.search);
const askedRenderer = params.get('renderer');
let renderer: Renderer = RENDERERS.includes(askedRenderer as Renderer) ? (askedRenderer as Renderer) : 'canvas';
const gpuBackendParam = params.get('gpuBackend');
const gpuBackendOverride = BACKENDS.includes(gpuBackendParam as Backend) ? (gpuBackendParam as Backend) : undefined;

/** `line-3x20`: x 0..19, y = walk(20) three times on one seed-42 generator. */
function line3x20(): object {
  const gen = new Gen(42);
  const x = Array.from({ length: 20 }, (_, i) => i);
  const series = ['a', 'b', 'c'].map((id) => ({ id, data: { x, y: Array.from(walk(gen, 20)) } }));
  return { type: 'line', x: { field: 'x' }, y: { field: 'y' }, series };
}

/** "3 series with markers": `line-3x20` with `markers: true`, series named for the legend. */
function line3x20Markers(): object {
  const spec = line3x20() as { series: object[] };
  return { ...spec, markers: true, series: spec.series.map((s, i) => ({ ...s, name: `Series ${i + 1}` })) };
}

/** `histogram`: `normal1000`, default settings (WART-34). */
function histogramNormal1000(): object {
  const gen = new Gen(42);
  return { type: 'histogram', data: { values: Array.from({ length: 1000 }, () => gen.normal()) } };
}

const EXAMPLES: Record<string, () => object> = { line: line3x20, histogram: histogramNormal1000 };
const exampleSelect = document.getElementById('example') as HTMLSelectElement;
const askedExample = params.get('example') ?? '';
const example = Object.hasOwn(EXAMPLES, askedExample) ? askedExample : 'line';

let lastValidSpec: object = EXAMPLES[example]!();
let observer: MutationObserver | undefined;
/** The one init({ gpu }) call of this page load, and the gpu package's createChart. */
let gpuReady: Promise<CreateChart> | undefined;

function writeUrl(next: Renderer): string {
  const q = new URLSearchParams({ renderer: next });
  if (example !== 'line') q.set('example', example);
  if (gpuBackendParam !== null) q.set('gpuBackend', gpuBackendParam);
  return `${location.pathname}?${q}`;
}

function gpuBackend(): Backend {
  return gpuBackendOverride ?? (renderer === 'gpu-webgl2' ? 'webgl2' : 'auto');
}

function loadGpu(): Promise<CreateChart> {
  gpuReady ??= import('@wasmchart/gpu').then(async (gpu) => {
    await gpu.init({ gpu: { backend: gpuBackend() } });
    gpu.register(gpu.line, gpu.histogram);
    return gpu.createChart;
  });
  return gpuReady;
}

function setStatus(pkg: 'canvas' | 'gpu', backend: string): void {
  status.textContent = `package: ${pkg} · backend: ${backend}`;
}

/** Replaces the chart with a new one from the selected package. */
async function render(spec: object): Promise<void> {
  const pkg = renderer === 'canvas' ? 'canvas' : 'gpu';
  let createChart: CreateChart;
  if (pkg === 'gpu') {
    setStatus('gpu', 'pending');
    try {
      createChart = await loadGpu();
    } catch (err) {
      gpuReady = undefined;
      specError.textContent = err instanceof Error ? err.message : String(err);
      return;
    }
  } else {
    const canvasPkg = await import('@wasmchart/canvas');
    canvasPkg.register(canvasPkg.line, canvasPkg.histogram);
    createChart = canvasPkg.createChart;
  }
  if (pkg !== (renderer === 'canvas' ? 'canvas' : 'gpu')) return; // switched again meanwhile

  observer?.disconnect();
  observer = undefined;
  // No `destroy` before WART-36: a fresh div and a new createChart replace the old chart.
  const host = document.createElement('div');
  host.style.cssText = 'width: 100%; height: 100%';
  container.replaceChildren(host);
  try {
    createChart(host, spec);
  } catch (err) {
    specError.textContent = err instanceof Error ? err.message : String(err);
    setStatus(pkg, pkg === 'canvas' ? 'canvas2d' : 'pending');
    return;
  }
  if (pkg === 'canvas') {
    setStatus('canvas', 'canvas2d');
    return;
  }
  setStatus('gpu', 'pending');
  const canvas = container.querySelector('canvas');
  if (!canvas) return;
  const watch = new MutationObserver(() => {
    const backend = canvas.dataset.wasmchartBackend;
    if (backend) setStatus('gpu', backend);
  });
  watch.observe(canvas, { attributes: true, attributeFilter: ['data-wasmchart-backend'] });
  observer = watch;
}

function selectRenderer(next: Renderer): void {
  if (next === renderer) return;
  // The GPU backend is chosen once per page, so entering or leaving forced WebGL2 reloads.
  if (next === 'gpu-webgl2' || renderer === 'gpu-webgl2') {
    location.replace(writeUrl(next));
    return;
  }
  renderer = next;
  history.replaceState(null, '', writeUrl(renderer));
  if (renderer !== 'canvas') setStatus('gpu', 'pending');
  void render(lastValidSpec);
}

function syncCurveSelect(spec: object): void {
  const curve = (spec as { curve?: unknown }).curve;
  curveSelect.value = curve === 'step' || curve === 'monotone' ? curve : 'linear';
}

exampleSelect.value = example;
exampleSelect.addEventListener('change', () => {
  // Reload with the chosen example: the URL carries it, like the renderer.
  const q = new URLSearchParams(location.search);
  q.set('example', exampleSelect.value);
  location.search = q.toString();
});

curveSelect.addEventListener('change', () => {
  const spec = { ...lastValidSpec, curve: curveSelect.value as Curve };
  lastValidSpec = spec;
  specInput.value = JSON.stringify(spec);
  specError.textContent = '';
  void render(spec);
});

document.getElementById('markers-example')?.addEventListener('click', () => {
  const spec = line3x20Markers();
  lastValidSpec = spec;
  specInput.value = JSON.stringify(spec);
  specError.textContent = '';
  syncCurveSelect(spec);
  void render(spec);
});

let debounce: ReturnType<typeof setTimeout> | undefined;
specInput.addEventListener('input', () => {
  clearTimeout(debounce);
  debounce = setTimeout(() => {
    let spec: unknown;
    try {
      spec = JSON.parse(specInput.value);
    } catch (err) {
      specError.textContent = err instanceof Error ? err.message : String(err);
      return;
    }
    if (typeof spec !== 'object' || spec === null) {
      specError.textContent = 'The spec must be a JSON object.';
      return;
    }
    specError.textContent = '';
    lastValidSpec = spec;
    syncCurveSelect(spec);
    void render(spec);
  }, 300);
});

const fixtureName = params.get('fixture');
if (fixtureName !== null) {
  // Fixture mode (WART-22): the fixture canvas replaces the chart; no init, no createChart,
  // no URL rewrite. Edit the URL to change the renderer.
  void import('./fixture').then((m) => m.runFixture(container, fixtureName, askedRenderer, gpuBackend()));
} else {
  for (const radio of radios) {
    radio.checked = radio.value === renderer;
    radio.addEventListener('change', () => {
      if (radio.checked) selectRenderer(radio.value as Renderer);
    });
  }
  history.replaceState(null, '', writeUrl(renderer));
  specInput.value = JSON.stringify(lastValidSpec);
  syncCurveSelect(lastValidSpec);
  void render(lastValidSpec);
}
