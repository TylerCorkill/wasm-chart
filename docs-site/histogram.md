# Histogram

`type: 'histogram'`: the distribution of one numeric column. `data` needs a numeric column named `values`; non-finite values are dropped with warning [W020](/warnings). Register the chart type first: `register(histogram)`. Every field is listed in the [spec reference](/spec-reference#histogramspec).

<<< @/examples/histogram-basic.ts

<LiveExample name="histogram-basic" />

## Bin methods

`bins` takes exactly one of four keys:

| Key | Meaning |
| --- | --- |
| `method` | A rule that picks the bin count: `'sturges'`, `'scott'` or `'freedman-diaconis'`. With no `bins` at all, the default is `'freedman-diaconis'` (it falls back to Sturges' rule when the interquartile range is 0). |
| `count` | A fixed number of equal-width bins. |
| `width` | A fixed bin width. |
| `thresholds` | The bin edges, ascending. Values outside the first and last edge are dropped with warning [W021](/warnings). |

A request for more than 1,000 bins is clamped to 1,000 with warning [W022](/warnings). Each button below sets a new spec on a `<wasm-chart>` element; the data array stays the same instance.

<<< @/examples/histogram-bins.ts

<LiveExample name="histogram-bins" />

## Count, density and percent

`y.normalize` scales the bars: `'count'` (the default) is the number of values per bin, `'density'` makes the bars' area 1, `'percent'` is the share of all values and puts a `%` on the y ticks.

<<< @/examples/histogram-normalize.ts

<LiveExample name="histogram-normalize" />

Empty bins have no bar. Hovering a bar reports its bin: see the [handle API](/handle-api#on).
