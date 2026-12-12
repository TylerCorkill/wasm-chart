#!/usr/bin/env node
// Performance (WART-32 line, WART-35 binning; D17, X5): drives the perf page (`examples/perf`)
// and records the medians of every case: the 10 line rows and the 6 `bin-1m` rows. There is no
// flag to pick a group; each group has its own doc and key family.
//
//   node scripts/perf.mjs --ci   Playwright Chromium with the WebGPU flags of the `chromium-webgpu`
//                                project. Merges `{ "<key>": medianMs }` into
//                                `.budgets/measurements.json` (X5). Speed on CI's software GPU is a
//                                regression guard only (WART-52 reads the file).
//   node scripts/perf.mjs --mac [--browsers=chrome,firefox,safari]
//                                Drives the installed stable Chrome, Firefox and Safari with
//                                selenium-webdriver and rewrites the table between the
//                                `perf:table` markers of `docs/perf/line.md` (line, Chrome medians
//                                < 16 ms) and `docs/perf/binning.md` (bin-1m, Chrome medians
//                                < 50 ms); the notes around the tables are kept.
//
// Needs `pnpm build:wasm:test` first (the page runs the `fixtures` test wasm, X15).
//
// Mac prerequisites: Chrome and Firefox are driven through chromedriver and geckodriver, which
// selenium-webdriver's Selenium Manager downloads on first use. Safari needs its driver switched
// on once with `safaridriver --enable` (asks for your password) and, in Safari, Settings >
// Developer > "Allow Remote Automation". A browser or driver that is missing gives "not run"
// rows; the script exits 0 as long as Chrome ran.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PERF_DIR = join(root, 'examples', 'perf');
const MEASUREMENTS = join(root, '.budgets', 'measurements.json');
const LINE_DOC = join(root, 'docs', 'perf', 'line.md');
const BIN_DOC = join(root, 'docs', 'perf', 'binning.md');
const TEST_WASM = join(root, 'packages', 'conformance', 'wasm', 'canvas.test.wasm');
const TABLE_START = '<!-- perf:table:start -->';
const TABLE_END = '<!-- perf:table:end -->';
const BUDGET_MS = 16;
const BIN_BUDGET_MS = 50;
/** Wall-clock cap for one page (all its runs). */
const ROW_TIMEOUT_MS = 10 * 60 * 1000;

/** The 10 line rows: `case` and `package`/`backend` are the page's query. */
export const LINE_ROWS = [];
for (const dpr of [1, 2]) {
  LINE_ROWS.push({ case: 'line-10k-first', package: 'canvas', backend: null, dpr });
  LINE_ROWS.push({ case: 'line-10k-first', package: 'gpu', backend: 'webgpu', dpr });
  LINE_ROWS.push({ case: 'line-10k-first', package: 'gpu', backend: 'webgl2', dpr });
  LINE_ROWS.push({ case: 'line-1m-redraw', package: 'gpu', backend: 'webgpu', dpr });
  LINE_ROWS.push({ case: 'line-1m-redraw', package: 'gpu', backend: 'webgl2', dpr });
}

/** The 6 binning rows: 1M values, one page load per method. */
export const BIN_METHODS = ['default', 'count-30', 'sturges', 'scott', 'thresholds', 'width'];
export const BIN_ROWS = BIN_METHODS.map((method) => ({ case: 'bin-1m', method }));

export const ROWS = [...LINE_ROWS, ...BIN_ROWS];

/** The X5 key of a row, for example `line-first-draw-10k:gpu-webgpu:dpr2` or `bin-1m:scott`. */
export function rowKey(row) {
  if (row.case === 'bin-1m') return `bin-1m:${row.method}`;
  const what = row.case === 'line-10k-first' ? 'line-first-draw-10k' : 'line-redraw-1m';
  const renderer = row.package === 'canvas' ? 'canvas' : `gpu-${row.backend}`;
  return `${what}:${renderer}:dpr${row.dpr}`;
}

function rowQuery(row, extra = {}) {
  if (row.case === 'bin-1m') return new URLSearchParams({ case: row.case, method: row.method, ...extra }).toString();
  const q = new URLSearchParams({ case: row.case, package: row.package, dpr: String(row.dpr) });
  if (row.backend) q.set('backend', row.backend);
  for (const [k, v] of Object.entries(extra)) q.set(k, String(v));
  return q.toString();
}

// ---------------------------------------------------------------------------------------------
// The page: build it and serve it with `vite preview`.

async function servePerfPage() {
  if (!existsSync(TEST_WASM)) {
    throw new Error(`${TEST_WASM} is missing: run \`pnpm build:wasm:test\` first`);
  }
  const { build, preview } = await import('vite');
  await build({ root: PERF_DIR, logLevel: 'warn' });
  const server = await preview({ root: PERF_DIR, logLevel: 'warn', preview: { port: 4175, strictPort: false, open: false } });
  const url = server.resolvedUrls?.local?.[0];
  if (!url) throw new Error('vite preview did not report a URL');
  return { url: url.replace(/\/$/, ''), close: () => server.close() };
}

// ---------------------------------------------------------------------------------------------
// --ci

/** Same flags as the `chromium-webgpu` project of playwright.config.ts (software WebGPU). */
const CI_CHROMIUM_ARGS = [
  '--enable-unsafe-webgpu',
  '--enable-features=Vulkan',
  '--use-angle=swiftshader',
  '--use-webgpu-adapter=swiftshader',
];

const isWebGpuMissing = (message) => /WebGPU/i.test(message ?? '');

/** Merges `values` into the flat measurements file. */
export function mergeMeasurements(existing, values) {
  const out = { ...existing, ...values };
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}

async function runCi(rows, write) {
  const { chromium } = await import('@playwright/test');
  const page = await servePerfPage();
  const browser = await chromium.launch({ channel: 'chromium', args: CI_CHROMIUM_ARGS });
  const values = {};
  try {
    for (const row of rows) {
      const key = rowKey(row);
      if (row.case === 'bin-1m') console.log(`${key} ...`);
      const tab = await browser.newPage();
      // A wasm panic or a lost GPU device ends the page's run for good: stop waiting at once.
      let pageError = null;
      const failed = new Promise((resolve) =>
        tab.on('pageerror', (e) => {
          pageError ??= e.message;
          console.error(`[${key}] page error: ${e.message}`);
          resolve();
        }),
      );
      // CI's software GPU needs minutes for 23 runs of 1M points: 1 warm-up and 5 runs there.
      const few = row.case === 'line-1m-redraw' ? { warmup: 1, runs: 5 } : {};
      await tab.goto(`${page.url}/?${rowQuery(row, few)}`);
      const done = tab.waitForFunction(() => window.__perfResults || window.__perfError, null, { timeout: ROW_TIMEOUT_MS });
      done.catch(() => {}); // rejects when the tab closes first
      await Promise.race([done, failed]);
      const { results, error: pageReported } = await tab.evaluate(() => ({ results: window.__perfResults ?? null, error: window.__perfError ?? null }));
      const error = pageReported ?? pageError;
      await tab.close();
      if (results?.unavailable || (error && row.case !== 'bin-1m' && row.backend === 'webgpu')) {
        // The software WebGPU lane is non-gating (T1): omit its keys with a warning.
        console.log(`::warning::${key} omitted: ${results?.unavailable ?? error}`);
        continue;
      }
      if (error || !results) throw new Error(`${key}: ${error ?? 'no results'}`);
      if (!(results.median > 0)) throw new Error(`${key}: median ${results.median} is not a positive number`);
      values[key] = results.median;
      console.log(`${key}  median ${results.median.toFixed(2)} ms  p90 ${results.p90.toFixed(2)}  (${results.runs.length} runs)`);
    }
  } finally {
    await browser.close();
    await page.close();
  }
  if (!write) return;
  const existing = existsSync(MEASUREMENTS) ? JSON.parse(readFileSync(MEASUREMENTS, 'utf8')) : {};
  mkdirSync(dirname(MEASUREMENTS), { recursive: true });
  writeFileSync(MEASUREMENTS, `${JSON.stringify(mergeMeasurements(existing, values), null, 2)}\n`);
  console.log(`wrote ${Object.keys(values).length} keys to ${MEASUREMENTS}`);
}

// ---------------------------------------------------------------------------------------------
// --mac

const BROWSERS = {
  chrome: { name: 'Chrome', browserName: 'chrome' },
  firefox: { name: 'Firefox', browserName: 'firefox' },
  safari: { name: 'Safari', browserName: 'safari' },
};

async function startDriver(id) {
  const { Builder } = await import('selenium-webdriver');
  const driver = await new Builder().forBrowser(BROWSERS[id].browserName).build();
  await driver.manage().setTimeouts({ script: 60_000, pageLoad: ROW_TIMEOUT_MS });
  return driver;
}

/** Loads one row's page in `driver` and returns `{ results, error }`. */
async function runRowInDriver(driver, baseUrl, row) {
  await driver.get(`${baseUrl}/?${rowQuery(row)}`);
  const deadline = Date.now() + ROW_TIMEOUT_MS;
  for (;;) {
    const done = await driver.executeScript('return JSON.stringify({ results: window.__perfResults ?? null, error: window.__perfError ?? null })');
    const parsed = JSON.parse(done);
    if (parsed.results || parsed.error) return parsed;
    if (Date.now() > deadline) return { results: null, error: 'timed out' };
    await new Promise((r) => setTimeout(r, 500));
  }
}

/** One browser's 10 cells: `{ row, status: 'ok'|'n/a'|'not run'|'error', results?, note? }`. */
async function measureBrowser(id, baseUrl, rows) {
  let driver;
  try {
    driver = await startDriver(id);
  } catch (e) {
    const note = String(e instanceof Error ? e.message : e).split('\n')[0];
    console.warn(`${BROWSERS[id].name}: not run (${note})`);
    return { id, version: null, cells: rows.map((row) => ({ row, status: 'not run', note })) };
  }
  const caps = await driver.getCapabilities();
  const version = caps.get('browserVersion') ?? null;
  const cells = [];
  try {
    for (const row of rows) {
      const key = rowKey(row);
      const { results, error } = await runRowInDriver(driver, baseUrl, row);
      if (results?.unavailable || (error && row.case !== 'bin-1m' && row.backend === 'webgpu' && isWebGpuMissing(error))) {
        cells.push({ row, status: 'n/a', note: results?.unavailable ?? error });
      } else if (results?.runs) {
        cells.push({ row, status: 'ok', results });
        console.log(`${BROWSERS[id].name} ${key}  median ${results.median.toFixed(2)} ms`);
      } else {
        cells.push({ row, status: 'error', note: error ?? 'no results' });
        console.warn(`${BROWSERS[id].name} ${key}: ${error}`);
      }
    }
  } finally {
    await driver.quit().catch(() => {});
  }
  return { id, version, cells };
}

const sh = (cmd, args) => execFileSync(cmd, args, { encoding: 'utf8' }).trim();

function machineInfo() {
  return {
    model: sh('sysctl', ['-n', 'hw.model']),
    chip: sh('sysctl', ['-n', 'machdep.cpu.brand_string']),
    memoryGb: Math.round(Number(sh('sysctl', ['-n', 'hw.memsize'])) / 2 ** 30),
    macos: sh('sw_vers', ['-productVersion']),
    date: new Date().toISOString().slice(0, 10),
  };
}

const fmt = (n) => n.toFixed(2);

/** The generated Markdown between the table markers: machine details, then one table. */
export function renderTable(machine, browsers) {
  const lines = [];
  lines.push(
    `Machine: ${machine.model} (${machine.chip}, ${machine.memoryGb} GB), macOS ${machine.macos}, run on ${machine.date}.`,
    '',
    `Browsers: ${browsers.map((b) => `${BROWSERS[b.id].name} ${b.version ?? '(not run)'}`).join(', ')}.`,
    '',
    `Budget: every Chrome median < ${BUDGET_MS} ms (D17). Firefox and Safari are recorded, not required.`,
    '',
    '| Browser | Case | Renderer | DPR | Median ms | p90 ms | Min ms | Max ms | Chrome budget |',
    '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | --- |',
  );
  for (const b of browsers) {
    for (const cell of b.cells) {
      const { row } = cell;
      const renderer = row.package === 'canvas' ? 'canvas2d' : `gpu ${row.backend}`;
      const what = row.case === 'line-10k-first' ? 'first draw, 10k points' : 'redraw, 1M points';
      const head = `| ${BROWSERS[b.id].name} | ${what} | ${renderer} | ${row.dpr} |`;
      if (cell.status === 'ok') {
        const r = cell.results;
        const verdict = b.id === 'chrome' ? (r.median < BUDGET_MS ? 'met' : 'MISSED') : '';
        lines.push(`${head} ${fmt(r.median)} | ${fmt(r.p90)} | ${fmt(r.min)} | ${fmt(r.max)} | ${verdict} |`);
      } else {
        lines.push(`${head} ${cell.status} | | | | |`);
      }
    }
  }
  return lines.join('\n');
}

/** The binning table: one row per method and browser, plus the machine header. */
export function renderBinTable(machine, browsers) {
  const lines = [
    `Machine: ${machine.model} (${machine.chip}, ${machine.memoryGb} GB), macOS ${machine.macos}, run on ${machine.date}.`,
    '',
    `Budget: every Chrome median < ${BIN_BUDGET_MS} ms (D17). Firefox and Safari are recorded, not required.`,
    '',
    '| Browser | Method | Median ms | p90 ms | Min ms | Max ms | Chrome budget |',
    '| --- | --- | ---: | ---: | ---: | ---: | --- |',
  ];
  for (const b of browsers) {
    const name = `${BROWSERS[b.id].name} ${b.version ?? ''}`.trim();
    for (const cell of b.cells) {
      const head = `| ${name} | ${cell.row.method} |`;
      if (cell.status === 'ok') {
        const r = cell.results;
        const verdict = b.id === 'chrome' ? (r.median < BIN_BUDGET_MS ? 'met' : 'MISSED') : '';
        lines.push(`${head} ${fmt(r.median)} | ${fmt(r.p90)} | ${fmt(r.min)} | ${fmt(r.max)} | ${verdict} |`);
      } else {
        lines.push(`${head} ${cell.status} | | | | |`);
      }
    }
  }
  return lines.join('\n');
}

/** Replaces what is between the markers of `doc`; throws when a marker is missing. */
export function replaceTable(doc, table, name = 'the doc') {
  const a = doc.indexOf(TABLE_START);
  const b = doc.indexOf(TABLE_END);
  if (a < 0 || b < a) throw new Error(`${name} needs ${TABLE_START} and ${TABLE_END}`);
  return `${doc.slice(0, a + TABLE_START.length)}\n\n${table}\n\n${doc.slice(b)}`;
}

async function runMac(ids, rows, write) {
  const page = await servePerfPage();
  const browsers = [];
  try {
    for (const id of ids) browsers.push(await measureBrowser(id, page.url, rows));
  } finally {
    await page.close();
  }
  if (!write) return;
  const machine = machineInfo();
  const only = (group) => browsers.map((b) => ({ ...b, cells: b.cells.filter((c) => (c.row.case === 'bin-1m') === (group === 'bin')) }));
  const groups = [
    { name: 'line', doc: LINE_DOC, render: renderTable },
    { name: 'bin', doc: BIN_DOC, render: renderBinTable },
  ];
  for (const { name, doc, render } of groups) {
    const part = only(name);
    if (part.every((b) => b.cells.length === 0)) continue;
    writeFileSync(doc, replaceTable(readFileSync(doc, 'utf8'), render(machine, part), doc));
    console.log(`wrote the table in ${doc}`);
  }
  // Exit 0 when Chrome ran (D17); the budget is judged from the tables. For binning Chrome must
  // have run every case.
  const chrome = browsers.find((b) => b.id === 'chrome');
  const ran = (pred) => chrome?.cells.filter(pred) ?? [];
  const isBin = (c) => c.row.case === 'bin-1m';
  if (!chrome || chrome.cells.every((c) => c.status === 'not run') || ran(isBin).some((c) => c.status !== 'ok')) {
    console.error('Chrome did not run all cases');
    process.exitCode = 1;
  }
}

async function main() {
  const args = process.argv.slice(2);
  const only = args.find((a) => a.startsWith('--only='))?.slice('--only='.length);
  const rows = only ? ROWS.filter((r) => rowKey(r).includes(only)) : ROWS;
  if (rows.length === 0) throw new Error(`no row matches --only=${only}`);
  const write = !only;
  if (args.includes('--ci')) return runCi(rows, write);
  if (args.includes('--mac')) {
    const flag = args.find((a) => a.startsWith('--browsers='));
    const ids = flag ? flag.slice('--browsers='.length).split(',') : Object.keys(BROWSERS);
    for (const id of ids) if (!BROWSERS[id]) throw new Error(`unknown browser ${id}`);
    return runMac(ids, rows, write);
  }
  throw new Error('usage: node scripts/perf.mjs --ci | --mac [--browsers=chrome,firefox,safari]');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
