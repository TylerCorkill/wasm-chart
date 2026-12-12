// Browser text measuring for `JsTextMeasure` (WART-17). Imported by wasm-bindgen as a snippet,
// so it ships inside the glue of both the release and the test builds.

let ctx;

/**
 * Width in CSS px of `text` set in `fontCss` (a CSS `font` shorthand).
 * The 2D context is created on the first call, never at import (D10).
 * @param {string} fontCss
 * @param {string} text
 * @returns {number}
 */
export function measureTextWidth(fontCss, text) {
  if (ctx === undefined) {
    if (typeof OffscreenCanvas !== 'function') {
      throw new Error('wasmchart: text measuring needs OffscreenCanvas, which this browser does not provide');
    }
    const c = new OffscreenCanvas(1, 1).getContext('2d');
    if (c === null) {
      throw new Error('wasmchart: text measuring needs a 2D canvas context, which this browser did not provide');
    }
    ctx = c;
  }
  ctx.font = fontCss;
  return ctx.measureText(text).width;
}
