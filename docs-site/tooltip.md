# Tooltip

Hovering a chart shows a tooltip, on by default (P20):

- **Line chart:** for each series at the pointer's x, a swatch in the series colour, the series name, and its y value; the x value, formatted like the x axis, is on top.
- **Histogram:** the bin as `[a, b)` (`[a, b]` for the last bin) and its y value.

The tooltip is plain DOM with the class `wasmchart-tooltip`, added to the chart's container, and it is hidden when the pointer leaves. A container with `position: static` gets an inline `position: relative`, so the tooltip is placed against it.

## Style it

Three CSS custom properties theme it: `--wasmchart-tooltip-bg`, `--wasmchart-tooltip-fg` and `--wasmchart-tooltip-border`. Set them on the container or any ancestor (a stylesheet rule works as well as `style`). Without them the tooltip follows the chart's `theme`.

<<< @/examples/tooltip-style.ts

<LiveExample name="tooltip-style" />

## Turn it off

`tooltip: false` on the spec turns the tooltip off. [Hover and click events](/handle-api#on) still fire, so you can show your own.

<<< @/examples/tooltip-off.ts

<LiveExample name="tooltip-off" />
