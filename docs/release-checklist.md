# Release checklist (D20)

CI runs Playwright in Chromium, Firefox and WebKit and Rust's `wasm-bindgen-test` in Chrome and Firefox. It cannot run real Safari, iOS Safari, Edge or previous browser versions. Whoever prepares a release runs this list by hand before publishing and commits the filled results table below. No CI check reads it.

## Browsers

Run every step in each browser, current and previous version:

- [ ] Chrome (current) / [ ] Chrome (previous)
- [ ] Edge (current) / [ ] Edge (previous)
- [ ] Firefox (current) / [ ] Firefox (previous)
- [ ] Safari on macOS (current) / [ ] Safari on macOS (previous)
- [ ] iOS Safari (current) / [ ] iOS Safari (previous)

## Steps

1. Start the playground (`pnpm --filter wasmchart-playground dev`, then open http://localhost:5173/). With `@wasmchart/canvas` and `@wasmchart/gpu`, the line and the histogram draw. Note `chart.backend` for each package (`canvas2d`, `webgpu` or `webgl2`).
2. Hover a chart: the tooltip shows. Resize the window: the chart follows. Change the device pixel ratio (browser zoom, or move the window to another display): the chart stays sharp.
3. A `<wasm-chart>` page from the auto entry draws. Open the playground's element page (http://localhost:5173/element.html). If it is gone, serve this snippet next to the built `packages/canvas/dist/` (after `pnpm build`) and open it:

   ```html
   <script type="module" src="./dist/auto.js"></script>
   <wasm-chart id="c" style="display:block;width:480px;height:300px"></wasm-chart>
   <script type="module">
     await customElements.whenDefined('wasm-chart');
     document.getElementById('c').spec = {
       type: 'line',
       x: { field: 'x' },
       y: { field: 'y' },
       series: [{ id: 'a', data: { x: [0, 1, 2, 3], y: [1, 3, 2, 4] } }],
     };
   </script>
   ```

4. Record the browser, version, OS, device, date and result in the table below.

## Results

| Browser | Version | OS | Device | Date | Result |
| ------- | ------- | -- | ------ | ---- | ------ |
