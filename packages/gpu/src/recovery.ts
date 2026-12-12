// GPU device and context loss (WART-40): listens for `GPUDevice.lost` (WebGPU) and
// `webglcontextlost` / `webglcontextrestored` (WebGL2), rebuilds the page's shared GPU state in
// the engine, then redraws every live chart from the scene it already holds. The backend never
// changes (X9). Stages 2 to 7 do not run.
import { liveCharts, recoveryState, setRecoveryState, warnPage } from '@wasmchart/api';

/** The wasm exports recovery uses. */
export interface RecoveryGlue {
  gpu_shared_device(): GpuDeviceLike | null;
  gpu_shared_gl_canvas(): OffscreenCanvas | null;
  /** One attempt: a new adapter and device (or restored GL resources), same backend. */
  gpu_recover(): Promise<boolean>;
}

/** The part of `GPUDevice` used here. */
interface GpuDeviceLike {
  readonly lost: Promise<{ reason: string }>;
  destroy(): void;
}

/** Attempts per loss episode. */
const MAX_ATTEMPTS = 3;
const GIVE_UP = 'GPU lost and could not be recovered';

/** Set by `loseDevice()` just before `device.destroy()`; cleared when the lost handler runs. */
let simulatedLoss = false;
/** Attempts made in the current loss episode; reset by a successful rebuild. */
let attempts = 0;
/** A WebGPU recovery loop is running. */
let running = false;
let glue: RecoveryGlue | undefined;
const watchedDevices = new WeakSet<object>();
/** Devices whose `lost` promise has resolved (so destroying them again fires nothing). */
const lostDevices = new WeakSet<object>();
const watchedCanvases = new WeakSet<object>();

/** Starts listening on the page's current device or GL canvas; call after every handle is made. */
export function watch(g: RecoveryGlue): void {
  glue = g;
  if (recoveryState() === 'gaveUp') return;
  const device = g.gpu_shared_device();
  if (device !== null && !watchedDevices.has(device)) {
    watchedDevices.add(device);
    void device.lost.then((info) => onDeviceLost(device, info.reason));
  }
  const canvas = g.gpu_shared_gl_canvas();
  if (canvas !== null && !watchedCanvases.has(canvas)) {
    watchedCanvases.add(canvas);
    canvas.addEventListener('webglcontextlost', (e) => {
      // Without this the browser never restores the context.
      e.preventDefault();
      if (recoveryState() === 'ok') setRecoveryState('lost');
    });
    canvas.addEventListener('webglcontextrestored', () => void onContextRestored());
  }
}

/** Whether the page has given up on the GPU for good (a chart made now stays blank). */
export function gaveUp(): boolean {
  return recoveryState() === 'gaveUp';
}

function onDeviceLost(device: GpuDeviceLike, reason: string): void {
  lostDevices.add(device);
  const simulated = simulatedLoss;
  simulatedLoss = false;
  if (recoveryState() === 'gaveUp') return;
  // A device the browser destroyed on its own is not recovered (the CI runner's software WebGPU
  // does it 13 to 300 ms after the first draw); a new chart gets a new device instead.
  if (reason === 'destroyed' && !simulated) return;
  // An older device, or one whose loss is already being recovered.
  if (device !== glue?.gpu_shared_device()) return;
  beginEpisode();
}

function beginEpisode(): void {
  setRecoveryState('lost');
  if (running) return;
  running = true;
  void episode();
}

/** Up to 3 back-to-back attempts, then a permanent give-up. */
async function episode(): Promise<void> {
  const g = glue!;
  while (attempts < MAX_ATTEMPTS) {
    attempts++;
    let ok = false;
    try {
      ok = await g.gpu_recover();
    } catch (err) {
      console.error('wasmchart:', err);
    }
    if (ok) {
      attempts = 0;
      running = false;
      watch(g);
      finish();
      return;
    }
  }
  running = false;
  giveUp();
}

/** WebGL2: each restored event with a rebuild is one attempt. */
async function onContextRestored(): Promise<void> {
  const g = glue;
  if (g === undefined || recoveryState() !== 'lost') return;
  let ok = false;
  try {
    ok = await g.gpu_recover();
  } catch (err) {
    console.error('wasmchart:', err);
  }
  if (ok) {
    attempts = 0;
    finish();
  } else if (++attempts >= MAX_ATTEMPTS) {
    giveUp();
  }
}

let changeWaiters: (() => void)[] = [];

/** Resolves when the page leaves the lost state (recovered or given up). */
export function whenRecoveryChanges(): Promise<void> {
  return new Promise((resolve) => changeWaiters.push(resolve));
}

function changed(): void {
  const waiting = changeWaiters;
  changeWaiters = [];
  for (const resolve of waiting) resolve();
}

/** The new device works: every live chart moves to it and draws its built scene once. */
function finish(): void {
  setRecoveryState('ok');
  changed();
  for (const chart of liveCharts()) {
    try {
      chart.recover();
    } catch (err) {
      console.error('wasmchart:', err);
    }
  }
}

function giveUp(): void {
  setRecoveryState('gaveUp');
  changed();
  warnPage('W050', GIVE_UP);
}

/**
 * Test hook (X7): simulates a loss of the page's GPU. WebGPU destroys the shared device,
 * WebGL2 loses the shared context and restores it after one task. The page counts as recovering
 * at once, so `whenRendered()` called right after waits for the recovery draw.
 */
export function loseDevice(): void {
  const g = glue;
  if (g === undefined || recoveryState() === 'gaveUp') return;
  const device = g.gpu_shared_device();
  if (device !== null) {
    if (lostDevices.has(device)) {
      // Already destroyed (and left alone); destroying it again fires nothing.
      beginEpisode();
      return;
    }
    simulatedLoss = true;
    setRecoveryState('lost');
    device.destroy();
    return;
  }
  const ext = g.gpu_shared_gl_canvas()?.getContext('webgl2')?.getExtension('WEBGL_lose_context');
  if (ext === null || ext === undefined) {
    console.error('wasmchart: loseDevice needs the WEBGL_lose_context extension');
    return;
  }
  setRecoveryState('lost');
  ext.loseContext();
  setTimeout(() => ext.restoreContext(), 0);
}
