#!/usr/bin/env node
// Measures the per-chart CPU cost of the WebGL2 route (WART-26): render + transferToImageBitmap +
// transferFromImageBitmap for 30 charts of 640x400 at DPR 2, in Playwright's bundled Chromium,
// Firefox and WebKit (WebKit stands in for Safari). Prints a table for docs/perf/webgl2-transfer.md;
// rows are pasted in by hand (D17, no budget).
//
// Method: opens many.html?count=30&backend=webgl2 (WebGL2 forced in every browser), runs one untimed
// warm-up frame, then 30 timed frames (`window.__many.frame()` renders all 30 charts one after
// another through `fixture_render_gpu`), reading `window.__many.timings()` after each: 900
// samples. Reported: the median and p95 of the 900 individual per-chart times. Times are CPU-side
// `performance.now()` around the synchronous render call, with no GPU wait.
//
// Needs `pnpm build:wasm:test`. Reuses a server already listening on port 4174, else starts the
// fixture page server and stops it when done. Exits non-zero when a browser cannot run it.
import { spawn } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { connect } from 'node:net';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, firefox, webkit } from '@playwright/test';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = 4174;
const PAGE_URL = `http://localhost:${PORT}/packages/conformance/page/many.html?count=30&backend=webgl2`;
const FRAMES = 30;
const BROWSERS = [
  { name: 'Playwright Chromium', type: chromium },
  { name: 'Playwright Firefox', type: firefox },
  { name: 'Playwright WebKit (proxy for Safari)', type: webkit },
];

if (!existsSync(resolve(root, 'packages/conformance/wasm/gpu.test.wasm'))) {
  console.error('packages/conformance/wasm/gpu.test.wasm is missing: run `pnpm build:wasm:test` first.');
  process.exit(1);
}

const listening = () =>
  new Promise((done) => {
    const socket = connect(PORT, 'localhost');
    socket.once('connect', () => (socket.destroy(), done(true)));
    socket.once('error', () => done(false));
  });

async function startServer() {
  if (await listening()) {
    console.error(`reusing the server on port ${PORT}`);
    return null;
  }
  // The same command as the `webServer` entry of playwright.config.ts.
  const child = spawn('pnpm', ['--filter', 'wasmchart-conformance', 'dev', '--port', String(PORT), '--strictPort'], {
    cwd: root,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  for (let i = 0; i < 120; i++) {
    if (await listening()) return child;
    if (child.exitCode !== null) throw new Error(`the fixture server exited with code ${child.exitCode}`);
    await new Promise((r) => setTimeout(r, 500));
  }
  child.kill();
  throw new Error('the fixture server did not start');
}

const quantile = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)];

async function measure({ type }) {
  const browser = await type.launch({ headless: true });
  try {
    const context = await browser.newContext({ deviceScaleFactor: 2, viewport: { width: 700, height: 500 } });
    const page = await context.newPage();
    await page.goto(PAGE_URL);
    await page.waitForFunction(() => '__manyReady' in window);
    await page.evaluate(() => window.__manyReady);
    const backend = await page.evaluate(() => document.body.dataset.backend);
    if (backend !== 'webgl2') throw new Error(`resolved to ${backend}, not webgl2`);
    await page.evaluate(() => window.__many.frame()); // warm-up, untimed
    const samples = [];
    for (let i = 0; i < FRAMES; i++) {
      samples.push(
        ...(await page.evaluate(async () => {
          await window.__many.frame();
          return window.__many.timings();
        })),
      );
    }
    samples.sort((a, b) => a - b);
    return { version: browser.version(), backend, n: samples.length, median: quantile(samples, 0.5), p95: quantile(samples, 0.95) };
  } finally {
    await browser.close();
  }
}

const sh = (cmd, args) => {
  try {
    return execFileSync(cmd, args, { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown';
  }
};
const server = await startServer();
let failed = false;
const rows = [];
try {
  for (const b of BROWSERS) {
    try {
      const r = await measure(b);
      rows.push(`| ${b.name} | ${r.version} | ${r.backend} | ${r.median.toFixed(2)} | ${r.p95.toFixed(2)} |`);
    } catch (e) {
      failed = true;
      rows.push(`| ${b.name} | failed: ${String(e.message ?? e).split('\n')[0]} | - | - | - |`);
    }
  }
} finally {
  server?.kill();
}

const mac = sh('sysctl', ['-n', 'hw.model']);
const chip = sh('sysctl', ['-n', 'machdep.cpu.brand_string']);
const os = `${sh('sw_vers', ['-productName'])} ${sh('sw_vers', ['-productVersion'])}`;
console.log(`Machine: ${mac} (${chip}), ${os}, ${new Date().toISOString().slice(0, 10)}`);
console.log(`30 charts of 640x400 at DPR 2, ${FRAMES} timed frames after 1 warm-up (${FRAMES * 30} samples)\n`);
console.log('| browser | version | backend | median ms | p95 ms |');
console.log('| --- | --- | --- | ---: | ---: |');
for (const row of rows) console.log(row);
process.exit(failed ? 1 : 0);
