// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { LabelLayer, type Label } from '../../src/labels/layer';
import { labelsFromScene } from '../../src/labels/fromScene';
import { anchorTransform, fontCss, rgba, roleClass } from '../../src/labels/styles';

const label = (text: string, over: Partial<Label> = {}): Label => ({
  at: { x: 10, y: 20 },
  text,
  font: { family: 'serif', size: 12, weight: 400, italic: false },
  anchor: { h: 'middle', v: 'top' },
  color: { r: 1, g: 2, b: 3, a: 255 },
  rotateDeg: 0,
  role: 'tickLabel',
  ...over,
});

function setup() {
  const host = document.createElement('div');
  document.body.append(host);
  const layer = new LabelLayer(host);
  const container = host.querySelector('.wc-labels') as HTMLElement;
  const spans = () => Array.from(container.querySelectorAll<HTMLElement>('.wc-label'));
  return { host, layer, container, spans };
}

describe('LabelLayer', () => {
  it('creates the container and makes a static host relative', () => {
    const { host, container } = setup();
    expect(host.style.position).toBe('relative');
    expect(container.style.position).toBe('absolute');
    expect(container.style.pointerEvents).toBe('none');
    expect(container.style.overflow).toBe('hidden');
  });

  it('keeps a positioned host as it is', () => {
    const host = document.createElement('div');
    host.style.position = 'absolute';
    document.body.append(host);
    new LabelLayer(host);
    expect(host.style.position).toBe('absolute');
  });

  it('3 labels then 2 removes one span and reuses two', () => {
    const { layer, spans } = setup();
    layer.update([label('a'), label('b'), label('c')]);
    const before = spans();
    expect(before).toHaveLength(3);
    layer.update([label('a'), label('b2')]);
    const after = spans();
    expect(after).toHaveLength(2);
    expect(after[0]).toBe(before[0]);
    expect(after[1]).toBe(before[1]);
    expect(after[1]!.textContent).toBe('b2');
    expect(before[2]!.isConnected).toBe(false);
  });

  it('writes styles, classes and text', () => {
    const { layer, spans } = setup();
    layer.update([label('hi', { role: 'axisTitle', rotateDeg: -90, anchor: { h: 'end', v: 'bottom' } })]);
    const s = spans()[0]!;
    expect(s.className).toBe('wc-label wc-label--axis-title');
    expect(s.style.left).toBe('10px');
    expect(s.style.top).toBe('20px');
    expect(s.style.whiteSpace).toBe('pre');
    expect(s.style.lineHeight).toBe('1');
    expect(s.style.transform).toContain('rotate(-90deg)');
    expect(s.textContent).toBe('hi');
  });

  it('only writes the changed group', () => {
    const { layer, spans } = setup();
    layer.update([label('a')]);
    const s = spans()[0]!;
    s.style.color = 'red';
    layer.update([label('a', { at: { x: 5, y: 6 } })]);
    expect(s.style.left).toBe('5px');
    expect(s.style.color).toBe('red');
  });

  it('handles 0 labels and an empty-text span', () => {
    const { layer, spans, container } = setup();
    layer.update([]);
    expect(container.children).toHaveLength(0);
    layer.update([label('')]);
    expect(spans()).toHaveLength(1);
    expect(spans()[0]!.textContent).toBe('');
  });

  it('hides invalid labels and shows them again when valid', () => {
    const { layer, spans } = setup();
    layer.update([label('a', { at: { x: NaN, y: 1 } })]);
    expect(spans()[0]!.style.display).toBe('none');
    layer.update([label('b', { rotateDeg: Infinity })]);
    expect(spans()[0]!.style.display).toBe('none');
    layer.update([label('c', { font: { family: 'serif', size: 0, weight: 400, italic: false } })]);
    expect(spans()[0]!.style.display).toBe('none');
    layer.update([label('d')]);
    expect(spans()[0]!.style.display).toBe('');
  });

  it('sets text through textContent only', () => {
    const { layer, spans } = setup();
    layer.update([label('<b>x</b>')]);
    expect(spans()[0]!.children).toHaveLength(0);
    expect(spans()[0]!.textContent).toBe('<b>x</b>');
  });

  it('destroy is idempotent and update afterwards is a no-op', () => {
    const { layer, host } = setup();
    layer.update([label('a')]);
    layer.destroy();
    layer.destroy();
    expect(host.querySelector('.wc-labels')).toBeNull();
    layer.update([label('a')]);
    expect(host.querySelector('.wc-labels')).toBeNull();
  });
});

describe('styles', () => {
  it('formats font, colour, class and transform', () => {
    expect(fontCss({ family: 'a, b', size: 12.5, weight: 600, italic: true })).toBe('italic 600 12.5px a, b');
    expect(fontCss({ family: 'a', size: 12, weight: 400, italic: false })).toBe('400 12px a');
    expect(rgba({ r: 1, g: 2, b: 3, a: 51 })).toBe('rgba(1, 2, 3, 0.2)');
    expect(anchorTransform({ h: 'start', v: 'middle' }, 5)).toContain('rotate(5deg) translate(0%, ');
    expect(roleClass('tickLabel')).toBe('wc-label wc-label--tick-label');
    expect(roleClass('other')).toBe('wc-label wc-label--other');
  });
});

describe('labelsFromScene', () => {
  it('keeps text marks in order and drops kind', () => {
    const a = { kind: 'text', ...label('a') };
    const b = { kind: 'text', ...label('b') };
    const out = labelsFromScene({ marks: [a, { kind: 'line' }, b, { kind: 'rect' }] });
    expect(out.map((l) => l.text)).toEqual(['a', 'b']);
    expect('kind' in out[0]!).toBe(false);
  });
});
