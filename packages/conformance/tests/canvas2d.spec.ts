import { expect, test, type Page } from '@playwright/test';

// Canvas2D renderer (WART-22), package `canvas` only, through `fixture_render_canvas2d` of
// canvas.test.wasm on the X15 fixture page. Run `pnpm build:wasm:test` first.
const PAGE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';
const AXIS = '#8c959f';
const GRID = '#e6e8eb';
const WHITE = [255, 255, 255, 255];

interface Pt {
  x: number;
  y: number;
}
interface Mark {
  kind: string;
  a?: Pt;
  b?: Pt;
  at?: Pt;
  radius?: number;
  stroke?: { color: { r: number; g: number; b: number; a: number }; width: number } | null;
  style?: { fill: { r: number; g: number; b: number; a: number }; stroke: unknown };
}
interface Scene {
  marks: Mark[];
}

const hex = (c: { r: number; g: number; b: number }) =>
  `#${[c.r, c.g, c.b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
const hexToRgba = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(255);

async function open(page: Page): Promise<void> {
  await page.goto(PAGE);
  await page.waitForFunction(() => 'fixturePage' in window);
  await page.evaluate(async () => {
    const glue = await import(/* @vite-ignore */ '/packages/conformance/wasm/canvas.test.js');
    await glue.default({ module_or_path: '/packages/conformance/wasm/canvas.test.wasm' });
    (window as unknown as { glue: typeof glue }).glue = glue;
  });
}

async function fixture(page: Page, name: string): Promise<{ json: string; scene: Scene }> {
  const json = await page.evaluate(async (name) => (await fetch(`/tests/fixtures/${name}.scene.json`)).text(), name);
  return { json, scene: JSON.parse(json) as Scene };
}

/** Creates a canvas of `w` x `h` CSS px and renders `json` onto it at the page's DPR. */
async function render(page: Page, json: string, w = 640, h = 400): Promise<void> {
  await page.evaluate(
    ({ json, w, h }) => {
      const canvas = document.createElement('canvas');
      canvas.id = 'c';
      canvas.style.width = `${w}px`;
      canvas.style.height = `${h}px`;
      document.body.append(canvas);
      const glue = (window as unknown as { glue: { fixture_render_canvas2d: (...a: unknown[]) => void } }).glue;
      glue.fixture_render_canvas2d(canvas, json, w, h, window.devicePixelRatio);
    },
    { json, w, h },
  );
}

async function column(page: Page, x: number): Promise<number[][]> {
  return page.evaluate((x) => {
    const c = document.getElementById('c') as HTMLCanvasElement;
    const d = c.getContext('2d')!.getImageData(x, 0, 1, c.height).data;
    const out: number[][] = [];
    for (let i = 0; i < d.length; i += 4) out.push([d[i], d[i + 1], d[i + 2], d[i + 3]]);
    return out;
  }, x);
}

type Line = { a: Pt; b: Pt; color: string };
function lines(scene: Scene, color: string): Line[] {
  return scene.marks
    .filter((m) => m.kind === 'line' && m.stroke && hex(m.stroke.color) === color)
    .map((m) => ({ a: m.a!, b: m.b!, color }));
}

/** First device row of a snapped line of CSS width 1 at CSS `y`, and its device height. */
function band(y: number, dpr: number): { top: number; rows: number } {
  const rows = Math.max(1, Math.round(dpr));
  const d = y * dpr;
  const top = rows % 2 === 1 ? Math.floor(d) - (rows - 1) / 2 : Math.round(d) - rows / 2;
  return { top, rows };
}

for (const dpr of [1, 1.5, 2, 3]) {
  test.describe(`DPR ${dpr}`, () => {
    test.use({ deviceScaleFactor: dpr });

    test(`empty-axes: axis and gridline are crisp`, async ({ page }) => {
      await open(page);
      const { json, scene } = await fixture(page, 'empty-axes');
      await render(page, json);

      const axes = lines(scene, AXIS);
      const horizontal = axes.filter((l) => l.a.y === l.b.y && l.a.x !== l.b.x);
      const axis = horizontal.reduce((best, l) => (l.a.y > best.a.y ? l : best));
      const grid = lines(scene, GRID)
        .filter((l) => l.a.y === l.b.y)
        .sort((p, q) => p.a.y - q.a.y);
      const middle = grid[Math.floor(grid.length / 2)];
      const ticks = axes.filter((l) => l.a.x === l.b.x && Math.min(l.a.y, l.b.y) === axis.a.y).sort((p, q) => p.a.x - q.a.x);
      const sampleX = (ticks[0].a.x + ticks[1].a.x) / 2;
      const col = await column(page, Math.floor(sampleX * dpr));

      for (const [line, color] of [
        [axis, AXIS],
        [middle, GRID],
      ] as const) {
        const { top, rows } = band(line.a.y, dpr);
        // The band's topmost device row has the exact colour.
        expect(col[top], `${color} top row`).toEqual(hexToRgba(color));
        // It covers exactly `rows` device rows, and the rows around it are the background.
        for (let r = top; r < top + rows; r++) expect(col[r], `${color} row ${r}`).toEqual(hexToRgba(color));
        expect(col[top - 1], `above ${color}`).toEqual(WHITE);
        expect(col[top + rows], `below ${color}`).toEqual(WHITE);
      }
      expect(band(axis.a.y, dpr).rows).toBe(Math.round(dpr));
    });
  });
}

test.describe('marks and robustness', () => {
  test.use({ deviceScaleFactor: 1 });

  test('all-marks renders and the opaque Point has its fill at the centre', async ({ page }) => {
    await open(page);
    const { json, scene } = await fixture(page, 'all-marks');
    await render(page, json);
    const point = scene.marks.find(
      (m) => m.kind === 'point' && m.style && m.style.stroke === null && m.style.fill.a === 255,
    )!;
    expect(point).toBeTruthy();
    const f = point.style!.fill;
    const px = await page.evaluate(
      ({ x, y }) => {
        const c = document.getElementById('c') as HTMLCanvasElement;
        return [...c.getContext('2d')!.getImageData(x, y, 1, 1).data];
      },
      { x: Math.round(point.at!.x), y: Math.round(point.at!.y) },
    );
    expect(px).toEqual([f.r, f.g, f.b, f.a]);
  });

  test('size 0x0 and NaN width do not throw', async ({ page }) => {
    await open(page);
    const { json } = await fixture(page, 'empty-axes');
    const result = await page.evaluate((json) => {
      const glue = (window as unknown as { glue: { fixture_render_canvas2d: (...a: unknown[]) => void } }).glue;
      const sizes: [number, number][] = [
        [0, 0],
        [Number.NaN, 400],
      ];
      return sizes.map(([w, h]) => {
        const canvas = document.createElement('canvas');
        glue.fixture_render_canvas2d(canvas, json, w, h, 1);
        return [canvas.width, canvas.height];
      });
    }, json);
    expect(result).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });

  test('invalid scene JSON is an error', async ({ page }) => {
    await open(page);
    const err = await page.evaluate(() => {
      const glue = (window as unknown as { glue: { fixture_render_canvas2d: (...a: unknown[]) => void } }).glue;
      try {
        glue.fixture_render_canvas2d(document.createElement('canvas'), '', 10, 10, 1);
        return null;
      } catch (e) {
        return String(e);
      }
    });
    expect(err).not.toBeNull();
  });

  test('a Path of 1,000,000 points renders', async ({ page }, testInfo) => {
    test.setTimeout(120_000);
    await open(page);
    const result = await page.evaluate(async () => {
      const { Gen } = await import(/* @vite-ignore */ '/tests/fixtures/gen.ts');
      const g = new Gen(42);
      const n = 1_000_000;
      const k = (2 * Math.PI * 20) / 640;
      const pts: { x: number; y: number }[] = new Array(n);
      for (let i = 0; i < n; i++) {
        const x = (i / (n - 1)) * 640;
        pts[i] = { x, y: 200 + 150 * Math.sin(x * k) + g.normal() };
      }
      const json = JSON.stringify({
        size: { w: 640, h: 400 },
        background: { r: 255, g: 255, b: 255, a: 255 },
        marks: [
          {
            kind: 'path',
            pts,
            curve: 'linear',
            stroke: { color: { r: 0, g: 114, b: 178, a: 255 }, width: 1, dash: null, join: 'round', cap: 'butt', snap: false },
          },
        ],
      });
      const canvas = document.createElement('canvas');
      document.body.append(canvas);
      const glue = (window as unknown as { glue: { fixture_render_canvas2d: (...a: unknown[]) => void } }).glue;
      const t0 = performance.now();
      glue.fixture_render_canvas2d(canvas, json, 640, 400, 1);
      return { ms: performance.now() - t0, w: canvas.width, h: canvas.height };
    });
    testInfo.annotations.push({ type: '1M-point render', description: `${Math.round(result.ms)} ms (parse + draw)` });
    expect([result.w, result.h]).toEqual([640, 400]);
  });
});
