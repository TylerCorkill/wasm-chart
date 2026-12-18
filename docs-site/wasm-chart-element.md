# `<wasm-chart>`

`<wasm-chart>` is a chart as a tag, for plain HTML and every framework ([Frameworks](/frameworks)). Importing `@wasmchart/canvas/element` defines it (or call [`defineElement`](/package-api#defineelement)); register the chart types you use with `register`. Size it with CSS (`display: block` and a width and height); the chart fills it.

<<< @/examples/element-basic.ts

<LiveExample name="element-basic" />

## `WasmChartElement`

| Property | |
| --- | --- |
| `spec` | The chart spec, or `null`. Set it as a **JS property**, never as an attribute. Setting it replaces the whole spec: keys you leave out return to their defaults (`chart.update` keeps merge semantics instead). Setting `null` destroys the chart. Throws a `ChartSpecError` when the engine rejects the spec. See [spec semantics](/element-spec-semantics). |
| `data` | Data per series id (a histogram's id is `'data'`), applied with `chart.setData`. It survives a replaced spec unless the new spec carries its own data for that series. `null` forgets it. |
| `chart` | The current [chart handle](/handle-api); `null` until the element is connected with a spec. Use it for `update`, `on`, `toSVG` and the rest. |

The element does not set an `aria-label` on itself; the chart's canvas is labelled (see [Accessibility](/accessibility)).

## `WasmChartEventMap`

The events the element fires. `detail` is the same object a `chart.on` handler gets.

| Event | `detail` |
| --- | --- |
| `chart-hover` | [`ChartPointerEvent`](/handle-api#chartpointerevent) |
| `chart-click` | `ChartPointerEvent` |
| `chart-leave` | [`ChartLeaveEvent`](/handle-api#chartleaveevent) |

<<< @/examples/element-events.ts

<LiveExample name="element-events" />

## From a CDN

`@wasmchart/canvas/auto` registers every chart type and defines the element, so a plain HTML page needs one script tag. The package is not published yet (the `0.1.0` below works after the first publish); until then use the workspace build, as the live examples on this site do.

```html
<script type="module" src="https://cdn.jsdelivr.net/npm/@wasmchart/canvas@0.1.0/auto.js"></script>

<wasm-chart id="chart" style="display:block;width:600px;height:300px"></wasm-chart>
<script type="module">
  document.getElementById('chart').spec = {
    type: 'line',
    x: { field: 'x' },
    y: { field: 'y' },
    series: [{ id: 'a', data: { x: [0, 1, 2, 3], y: [3, 1, 4, 1] } }],
  };
</script>
```

The `auto` entry registers every chart, so it cannot be [trimmed](/trimming): import `@wasmchart/canvas/element` and register only the charts you use when size matters. Do not load the `auto` or `element` entry of both packages on one page: the second one finds the tag taken and logs warning W060. Define the other under another name with `defineElement('wasm-chart-gpu')`.
