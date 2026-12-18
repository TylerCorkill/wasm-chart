# Line chart

`type: 'line'`: one or more series over a shared x axis and y axis. Every field is listed in the [spec reference](/spec-reference#linespec); this page shows each feature at work. Register the chart type first: `register(line)`.

A series has an `id`, an optional `name` (used by the legend and the tooltip) and `data` with the columns that `x.field` and `y.field` name. Points are drawn in the order of the x column; unsorted x values are sorted for drawing, and the `index` in [events](/handle-api#on) still refers to your input row.

## Series

<<< @/examples/line-basic.ts

<LiveExample name="line-basic" />

## Curves

`curve` is `'linear'` (straight segments, the default), `'step'` or `'monotone'` (a smooth curve that does not overshoot the data).

<<< @/examples/line-curves.ts

<LiveExample name="line-curves" />

## Gaps

A `null`, `undefined` or `NaN` in a column is a missing value. The line breaks there, and a point left alone between two gaps is drawn as a dot.

<<< @/examples/line-gaps.ts

<LiveExample name="line-gaps" />

## Scales

`x.scale` and `y.scale` are `'linear'` (the default), `'log'` or `'time'` (x only). A log axis needs positive values: a value that is zero or negative is drawn as a gap and logs warning [W010](/warnings). `zero: true` includes zero in a linear domain.

<<< @/examples/line-log-scale.ts

<LiveExample name="line-log-scale" />

An x column of `Date` objects makes the axis a time axis; `scale: 'time'` states it. Ticks and labels use **local time** unless you set `utc: true` (see [Caveats](/caveats#time-zones)).

<<< @/examples/line-time-scale.ts

<LiveExample name="line-time-scale" />

## Legend and markers

The legend shows when there are two or more series; set `legend` to force it on or off. Series colours come from the theme palette; `color` overrides one (`#rgb`, `#rrggbb` or `#rrggbbaa`). `markers: true` draws a dot at every point, and a series can override it with its own `markers`.

<<< @/examples/line-legend-markers.ts

<LiveExample name="line-legend-markers" />

Hover tooltip: see [Tooltip](/tooltip). Chart names for screen readers: see [Accessibility](/accessibility).
