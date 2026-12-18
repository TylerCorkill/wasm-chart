# Browser support and license

## Browsers {#browser-support}

The last two stable versions of Chrome, Edge, Firefox and Safari, including Safari on iOS (D5). A browser needs WebAssembly, WebGL2, custom elements, `ResizeObserver` and `OffscreenCanvas`. `@wasmchart/gpu` uses WebGPU where the browser has it and never requires it. [`isSupported()`](/package-api#issupported) tells you at run time whether charts can be drawn.

Node 24 or later is needed for the [build plugins](/trimming).

## License {#license}

`MIT OR Apache-2.0`: use either license. The texts are `LICENSE-MIT` and `LICENSE-APACHE` at the repository root and in every published package.
