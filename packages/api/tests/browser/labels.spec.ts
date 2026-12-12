import { expect, test } from '@playwright/test';

// The DOM label layer (WART-23) against the SVG snapshot of the same scene (WART-21), both drawn
// by the browser with its real fonts at the same page position. No wasm needed: the X15 fixture
// page only serves the repo files and the TS sources. `firefox` and `webkit` are non-gating
// until WART-51 (X13).
const PAGE = process.env.FIXTURE_PAGE ?? 'http://localhost:4174/';
const TOLERANCE = 1;

interface Pt {
  x: number;
  y: number;
}
interface Measured {
  text: string;
  h: 'start' | 'middle' | 'end';
  rotated: boolean;
  span: { left: number; right: number; cx: number; cy: number };
  svg: { left: number; right: number; cx: number; cy: number };
}

// The scene and its SVG snapshot: the empty axes (WART-23) and the 3-series line chart with a
// legend (WART-31).
const CASES = [
  { name: 'empty-axes', svg: '/tests/snapshots/empty-axes.snap.svg', scene: '/tests/fixtures/empty-axes.scene.json', rotated: true },
  { name: 'line-series-3', svg: '/tests/snapshots/line-series-3.snap.svg', scene: '/tests/snapshots/scene__line-series-3.snap.json', rotated: false },
];

for (const c of CASES) {
test(`${c.name}: label spans sit within 1 px of the SVG snapshot text`, async ({ page }) => {
  await page.goto(PAGE);
  await page.waitForFunction(() => 'fixturePage' in window);
  const rows = await page.evaluate(async ({ svg, scene: scenePath }) => {
    const [svgText, scene, layerMod, fromScene] = await Promise.all([
      fetch(svg).then((r) => r.text()),
      fetch(scenePath).then((r) => r.json()),
      import(/* @vite-ignore */ '/packages/api/src/labels/layer.ts'),
      import(/* @vite-ignore */ '/packages/api/src/labels/fromScene.ts'),
    ]);
    document.body.replaceChildren();
    // Two stacked hosts at the same page position: the SVG, and the host of the label layer.
    const svgHost = document.createElement('div');
    svgHost.style.cssText = 'position:absolute;left:20px;top:20px;width:640px;height:400px';
    svgHost.innerHTML = svgText;
    const labelHost = document.createElement('div');
    labelHost.style.cssText = 'position:absolute;left:20px;top:20px;width:640px;height:400px';
    document.body.append(svgHost, labelHost);
    await document.fonts.ready;

    const labels = fromScene.labelsFromScene(scene);
    new layerMod.LabelLayer(labelHost).update(labels);

    const spans = Array.from(labelHost.querySelectorAll('.wc-labels .wc-label'));
    const texts = Array.from(svgHost.querySelectorAll('svg text'));
    if (spans.length !== labels.length || texts.length !== labels.length) {
      throw new Error(`count mismatch: ${labels.length} labels, ${spans.length} spans, ${texts.length} svg texts`);
    }
    // The rect of the text's glyph run: Firefox pads the `<text>` element's own rect.
    const textRect = (el: Element): DOMRect => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return range.getBoundingClientRect();
    };
    const box = (r: DOMRect) => ({ left: r.left, right: r.right, cx: r.left + r.width / 2, cy: r.top + r.height / 2 });
    return labels.map((l: { text: string; anchor: { h: 'start' | 'middle' | 'end' }; rotateDeg: number }, i: number) => ({
      text: l.text,
      h: l.anchor.h,
      rotated: l.rotateDeg !== 0,
      span: box(spans[i]!.getBoundingClientRect()),
      svg: box(textRect(texts[i]!)),
    }));
  }, c);

  expect(rows.length).toBeGreaterThan(10);
  expect(rows.some((r: Measured) => r.rotated)).toBe(c.rotated);
  const errors: string[] = [];
  const anchorX = (b: Measured['span'], h: Measured['h']): number => (h === 'start' ? b.left : h === 'end' ? b.right : b.cx);
  for (const [i, r] of (rows as Measured[]).entries()) {
    // Rotated labels: only the bounding-box centres are compared.
    const a: Pt = r.rotated ? { x: r.span.cx, y: r.span.cy } : { x: anchorX(r.span, r.h), y: r.span.cy };
    const b: Pt = r.rotated ? { x: r.svg.cx, y: r.svg.cy } : { x: anchorX(r.svg, r.h), y: r.svg.cy };
    const dx = Math.abs(a.x - b.x);
    const dy = Math.abs(a.y - b.y);
    if (dx > TOLERANCE || dy > TOLERANCE) {
      errors.push(`#${i} ${JSON.stringify(r.text)} (${r.h}${r.rotated ? ', rotated' : ''}): dx ${dx.toFixed(2)}, dy ${dy.toFixed(2)}`);
    }
  }
  expect(errors, errors.join('\n')).toEqual([]);
});
}
