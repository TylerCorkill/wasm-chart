# Accessibility

Every chart's `<canvas>` gets `role="img"` and an `aria-label` (P21). The label is chosen in this order:

1. the spec's `ariaLabel`, trimmed, if it is not empty;
2. else the spec's `title`, trimmed, if it is not empty;
3. else a name generated from the chart type: `"Line chart"` or `"Histogram"`.

It is set when the chart is created and worked out again after every successful `update`, `setData` and type change. Empty, whitespace-only and non-string values are skipped.

<<< @/examples/accessibility-name.ts

<LiveExample name="accessibility-name" />

- Only the canvas is labelled. An `aria-label` on a `<wasm-chart>` host element is ignored.
- The `title` is also drawn as text, so a screen reader may read it twice: once as the canvas name, once as the title. That is accepted.
- Data tables, long descriptions and keyboard navigation of points are not provided in 0.1. If your chart carries information a reader needs, put it in the page text too.
