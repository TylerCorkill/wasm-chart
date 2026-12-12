// Pure helpers that turn a `Label` into CSS strings. No DOM access, so this module is safe to
// import on the server (D10).
import type { Label } from './layer';

/**
 * Constant vertical correction per `anchor.v`, in em, added to the translate-y of a label.
 * The span's box is the em box (`line-height: 1`), which is what WART-16's VAlign means;
 * browsers' SVG text boxes differ slightly from it, and the browser spec measures that.
 */
export const V_CORRECTION_EM: Record<Label['anchor']['v'], number> = { top: 0.12, middle: 0, bottom: 0 };

const H_PERCENT = { start: 0, middle: -50, end: -100 } as const;
const V_PERCENT = { top: 0, middle: -50, bottom: -100 } as const;

/** CSS `font` shorthand, same as `measure.ts` of WART-17: `{italic }{weight} {size}px {family}`. */
export function fontCss(font: Label['font']): string {
  return `${font.italic ? 'italic ' : ''}${font.weight} ${font.size}px ${font.family}`;
}

/** `rgba(r, g, b, a/255)` with the alpha channel unrounded. */
export function rgba(c: Label['color']): string {
  return `rgba(${c.r}, ${c.g}, ${c.b}, ${c.a / 255})`;
}

/** The `transform` of a label span: rotate (clockwise, about the anchor point) after the translate. */
export function anchorTransform(anchor: Label['anchor'], rotateDeg: number): string {
  const tx = H_PERCENT[anchor.h];
  const ty = V_PERCENT[anchor.v];
  const corr = V_CORRECTION_EM[anchor.v];
  const ty_ = corr === 0 ? `${ty}%` : `calc(${ty}% + ${corr}em)`;
  return `rotate(${rotateDeg}deg) translate(${tx}%, ${ty_})`;
}

const ROLE_CLASS: Record<Label['role'], string> = {
  title: 'title',
  axisTitle: 'axis-title',
  tickLabel: 'tick-label',
  legend: 'legend',
  other: 'other',
};

/** Class list of a label span: `wc-label wc-label--{kebab role}`. */
export function roleClass(role: Label['role']): string {
  return `wc-label wc-label--${ROLE_CLASS[role] ?? 'other'}`;
}
