# Caveats

## Content Security Policy {#csp}

The engine is WebAssembly. A page with a Content Security Policy needs `'wasm-unsafe-eval'` in `script-src`, or the browser refuses to compile the `.wasm` file and no chart is drawn:

```http
Content-Security-Policy: script-src 'self' 'wasm-unsafe-eval'
```

`'wasm-unsafe-eval'` allows WebAssembly only; it does not allow `eval` or `new Function`.

## Wasm memory {#wasm-memory}

A page has one wasm instance for its whole lifetime (D9). Every chart shares it. Destroying charts frees what they allocated inside it, but WebAssembly memory can grow and never shrinks, so the instance **keeps its peak size** until the page is closed, even after the last chart is destroyed. A page that draws one very large chart and then many small ones holds the large chart's memory. Plan for the peak, and pass typed arrays rather than arrays of numbers.

## Time zones {#time-zones}

Time scales use **local time** by default: ticks and labels are in the viewer's time zone. Set `utc: true` on the time axis, `x: { scale: 'time', utc: true }`, to tick and format in UTC. This is a chart option, not a data conversion: your `Date` values are the same instants either way.

## Server rendering and imports {#server-import}

Importing `@wasmchart/canvas` or `@wasmchart/gpu` (and their `element` and `auto` entries) on a server is safe to import on the server: nothing touches `window` or `document` until a chart is created. Charts themselves draw only in the browser; there is no server-side drawing in 0.1 (`toSVG` needs a chart in a browser). Create charts in browser-only code: `onMounted`, `useEffect`, `onMount`, or `ngAfterViewInit`. `isSupported()` returns `false` on a server. The [Next.js, Nuxt and SvelteKit snippets](/frameworks) do this, and CI builds and renders each of them on the server.
