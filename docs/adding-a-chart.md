# Adding a chart

The recipe from the architecture plan ("After the MVP · Recipe for each new chart"). Scales, axes, legend, layout, renderers, events and the trimming plugins need no changes unless the chart needs a new mark kind. Apps that do not register the new chart do not pay for it.

1. **Rust:** add `crates/wasmchart-core/src/charts/<name>.rs` implementing `ChartKind` (see `charts/line.rs`, `charts/dummy.rs`).
2. **Wasm export:** add `<name>_build(h: &mut Handle, spec: JsValue)` to `crates/wasmchart-wasm/src/charts.rs` and a `ChartSpec` variant in core. Nothing else in the wasm may refer to the chart's code (`pnpm check:exports`), so the build trimming can remove it. `<name>` is the chart's `type`.
3. **JS chart object:** add `packages/api/src/charts/<name>.ts` and export it from the API and from both packages (and from `PUBLIC_EXPORTS` in `scripts/check-dist.mjs`):

   ```ts
   import { defineChart } from '../define-chart';

   export const <name> = /*#__PURE__*/ defineChart('<name>', (wasm) => wasm.<name>_build, {
     a11yName: 'Accessible name',
     marker: 'wasmchart:chart:<name>',
   });
   ```

   - `defineChart` puts the marker on the chart object, but the **module must contain the literal** `'wasmchart:chart:<name>'` (X4). The build-time trimming finds used charts by scanning the app's bundles for that text, and a bundler does not fold a template such as `` `wasmchart:chart:${type}` ``. `defineChart` throws when `marker` is not `wasmchart:chart:<type>`.
   - The module must stay **side-effect free**: only the `defineChart` call with `/*#__PURE__*/`, no registration and no other top-level work. Then a chart nobody imports is tree-shaken together with its marker, and the trimming removes its `_build` export.
4. **Rebuild:** the TS types regenerate (`pnpm gen:types`, commit the result).
5. **Hover (optional):** implement `ChartKind::hit(spec, derived, ctx, pt)` to make the chart report `hover`/`click` and show the tooltip; return a `HitResult` (the line and histogram rules are in `charts/line.rs` and `charts/histogram.rs`). Charts without it have no events.
6. **Playground, snapshots and conformance:** add a playground example, SVG snapshots and conformance cases (`packages/conformance/cases/`); they run on both packages.
7. **Trimming check:** `packages/trim/tests/find-used-charts.test.ts` bundles the chart modules with `esbuild --minify`; add the new chart to it, and the size measurement (`packages/trim/README.md`) if the chart is large.

Details of the trimming: `packages/trim/README.md`.
