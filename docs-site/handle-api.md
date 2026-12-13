# Handle API

`createChart(el, spec)` returns a chart handle: the `Chart` object below. Every method is safe to call right after `createChart`, before the engine has loaded; work is queued and drawn on the next animation frame (several calls in a frame are drawn once).

## `Chart`

```ts
interface Chart<S extends ChartSpec = ChartSpec> {
  update(partial: DeepPartial<S>): void;
  setData(seriesId: string, columns: DataInput): void;
  resize(): void;
  on(event: 'hover' | 'click', fn: (e: ChartPointerEvent) => void): () => void;
  on(event: 'leave', fn: (e: ChartLeaveEvent) => void): () => void;
  toSVG(): string;
  destroy(): void;
  readonly backend: Backend | null;
}
```

## `update`

`chart.update(partial)` merges a partial spec into the current one and redraws. Objects are merged key by key; arrays (such as `series`) and typed arrays are replaced whole. A partial that changes `type` is the whole new spec: nothing is merged from the old one. An invalid partial throws a [`ChartSpecError`](/package-api#chartspecerror) and leaves the chart as it was.

<<< @/examples/chart-update.ts

<LiveExample name="chart-update" />

## `setData`

`chart.setData(seriesId, columns)` replaces the data of one series, without touching the rest of the spec. A histogram's id is `'data'`. An unknown id throws a `ChartSpecError`. Pass a new array for new data; never change an array in place, because the chart compares arrays by identity.

<<< @/examples/chart-set-data.ts

<LiveExample name="chart-set-data" />

## `resize`

The chart follows its container (a shared `ResizeObserver`) and the device pixel ratio by itself. `chart.resize()` measures again and redraws synchronously, for the case where no resize is reported. The container needs a definite size and no padding or border; a container with zero width or height is left alone. Throws after `destroy()`.

<<< @/examples/chart-resize.ts

<LiveExample name="chart-resize" />

## `on`

`chart.on(event, handler)` listens for `'hover'`, `'click'` or `'leave'` and returns a function that removes the handler. Hover fires at most once per animation frame. Handlers work before the engine has loaded and survive rebuilds. With `tooltip: false` the events still fire.

<<< @/examples/chart-on.ts

<LiveExample name="chart-on" />

### `ChartPointerEvent`

Passed to `hover` and `click` handlers. It extends [`ChartItem`](#chartitem) with the primary item: for a line chart the series whose vertex is nearest to the pointer's y, among the items at the pointer's x.

| Field | |
| --- | --- |
| `type` | `'hover'` or `'click'`. |
| `items` | Every item at the pointer's x, in series order, the primary one included. |
| `pointer` | `{ x, y }`: the pointer in CSS px relative to the canvas. |
| `nativeEvent` | The `PointerEvent`. |
| `series`, `index`, `datum`, `point` | Those of the primary item (see below). |

### `ChartItem`

| Field | |
| --- | --- |
| `series` | The series id for a line chart; `null` for a histogram. |
| `index` | The row of the input data (not the sorted position), or a histogram's bin index. |
| `datum` | A [`LineDatum`](#linedatum) or a [`HistogramBin`](#histogrambin). |
| `point` | `{ x, y }`: where the item is drawn, in CSS px relative to the canvas. |

### `LineDatum`

`{ x: number | Date, y: number }`; `x` is a `Date` when the x axis is a time axis.

### `HistogramBin`

`{ x0, x1, count, value }`: the lower edge (included), the upper edge (excluded, included for the last bin), the number of values in the bin and its y value after normalisation.

### `ChartLeaveEvent`

Passed to `leave` handlers: `{ type: 'leave', nativeEvent }`. `nativeEvent` is `null` when the chart raised the event itself, for example when it was destroyed while hovered.

## `toSVG`

`chart.toSVG()` returns the chart as an SVG document string at its current CSS size, as last changed even if the next redraw is pending. Both packages give the same text for the same chart. It throws before the chart is built (until the engine has loaded) and after `destroy()`. Server-side SVG is not part of 0.1: `toSVG` runs in the browser, on a chart.

<<< @/examples/chart-to-svg.ts

<LiveExample name="chart-to-svg" />

## `destroy`

`chart.destroy()` stops the chart's listeners, cancels a pending redraw, releases its wasm and GPU memory and removes the `<canvas>` it added, never the container. Safe to call twice. The engine's own memory is kept for later charts: see [Caveats](/caveats#wasm-memory).

<<< @/examples/chart-destroy.ts

<LiveExample name="chart-destroy" />

## `backend`

`chart.backend` is the renderer in use: `'canvas2d'` for `@wasmchart/canvas`, `'webgpu'` or `'webgl2'` for `@wasmchart/gpu`; `null` until the engine has loaded.

<<< @/examples/chart-backend.ts

<LiveExample name="chart-backend" />
