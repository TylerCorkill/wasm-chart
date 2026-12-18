# Getting started

Install `@wasmchart/canvas` with `npm install @wasmchart/canvas`. It draws with Canvas2D, works in every supported browser, and is the package these docs lead with. Charts are drawn by a Rust engine compiled to WebAssembly; the package ships the `.wasm` file next to its JavaScript.

## Draw a chart

Register the chart types you use, then call `createChart` with an element and a spec. The element needs a definite size; the chart fills it and follows it when it changes.

<<< @/examples/line-basic.ts

<LiveExample name="line-basic" />

A spec is a plain object: `type` picks the chart, the rest is described in the [spec reference](/spec-reference). Data goes in as columns (arrays or typed arrays) or as an array of row objects. `createChart` returns a [chart handle](/handle-api) at once; the engine loads in the background and the chart is drawn when it is ready.

## The element

The same chart as a tag, for plain HTML and every framework. Importing `@wasmchart/canvas/element` defines `<wasm-chart>`; set `spec` as a JS property.

<<< @/examples/element-basic.ts

<LiveExample name="element-basic" />

From a CDN, one script tag registers every chart and defines the element (the package must be published first, see [the element page](/wasm-chart-element#from-a-cdn)). More in [`<wasm-chart>`](/wasm-chart-element) and [Frameworks](/frameworks).

## When to use `@wasmchart/gpu`

`@wasmchart/gpu` has the same API and draws with WebGPU where the browser has it, and WebGL2 otherwise. Reach for it when a chart has a very large amount of data, hundreds of thousands of points and more, where drawing on the GPU is much faster. It is a larger download (about 1 MB of wasm gzipped, against about 135 KB for canvas), so keep `@wasmchart/canvas` for everything else. Switching is one line, the import:

<<< @/examples/large-data-gpu.ts

<LiveExample name="large-data-gpu" />

Use one package for a given page: each carries its own wasm engine, so loading both loads two. See [`init`](/package-api#init) for the `gpu` options and [Caveats](/caveats) for how wasm memory behaves.

## Where next

- [Line chart](/line-chart) and [Histogram](/histogram): every option, with live examples.
- [Handle API](/handle-api): `update`, `setData`, `resize`, `on`, `toSVG`, `destroy`, `backend`.
- [Package API](/package-api): `register`, `init`, `isSupported`, `defineElement` and the rest.
- [Caveats](/caveats): CSP, wasm memory, time zones and the server.
