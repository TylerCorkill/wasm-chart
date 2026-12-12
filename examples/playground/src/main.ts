// Playground: one chart, rendered by @wasmchart/canvas or @wasmchart/gpu (WART-9).
type Renderer = 'canvas' | 'gpu' | 'gpu-webgl2';
type Backend = 'auto' | 'webgpu' | 'webgl2';
type CreateChart = (el: HTMLElement, spec: object) => unknown;

const RENDERERS: readonly Renderer[] = ['canvas', 'gpu', 'gpu-webgl2'];
const BACKENDS: readonly Backend[] = ['auto', 'webgpu', 'webgl2'];

const container = document.getElementById('chart')!;
const specInput = document.getElementById('spec') as HTMLTextAreaElement;
const specError = document.getElementById('spec-error')!;
const status = document.getElementById('status')!;
const radios = [...document.querySelectorAll<HTMLInputElement>('#renderer input[name="renderer"]')];

const params = new URLSearchParams(location.search);
const askedRenderer = params.get('renderer');
let renderer: Renderer = RENDERERS.includes(askedRenderer as Renderer) ? (askedRenderer as Renderer) : 'canvas';
const gpuBackendParam = params.get('gpuBackend');
const gpuBackendOverride = BACKENDS.includes(gpuBackendParam as Backend) ? (gpuBackendParam as Backend) : undefined;

let lastValidSpec: object = {};
let observer: MutationObserver | undefined;
/** The one init({ gpu }) call of this page load, and the gpu package's createChart. */
let gpuReady: Promise<CreateChart> | undefined;

function writeUrl(next: Renderer): string {
  const q = new URLSearchParams({ renderer: next });
  if (gpuBackendParam !== null) q.set('gpuBackend', gpuBackendParam);
  return `${location.pathname}?${q}`;
}

function gpuBackend(): Backend {
  return gpuBackendOverride ?? (renderer === 'gpu-webgl2' ? 'webgl2' : 'auto');
}

function loadGpu(): Promise<CreateChart> {
  gpuReady ??= import('@wasmchart/gpu').then(async (gpu) => {
    await gpu.init({ gpu: { backend: gpuBackend() } });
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
    createChart = (await import('@wasmchart/canvas')).createChart;
  }
  if (pkg !== (renderer === 'canvas' ? 'canvas' : 'gpu')) return; // switched again meanwhile

  observer?.disconnect();
  observer = undefined;
  container.replaceChildren();
  try {
    createChart(container, spec);
  } catch (err) {
    // Until WART-30 registers a chart, every spec ends here: show the ChartSpecError.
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
  void render(lastValidSpec);
}
