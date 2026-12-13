# `<wasm-chart>` spec semantics

How the element treats the `spec` and `data` properties (A5). Pass typed arrays and let the element work out the least it has to redo.

1. **Setting `spec` replaces it.** Keys you leave out return to their defaults. (`chart.update(partial)` merges instead.)
2. **An equal spec is a no-op.** Setting a spec that is structurally equal to the current one does nothing. Otherwise the element re-enters the drawing pipeline only from the earliest stage a change affects: with unchanged data it skips reading and transforming the data; if only layout keys changed it starts at layout.
3. **Typed arrays are compared by identity.** The element never deep-compares or copies the arrays in a spec. Keep the **same typed-array instance** while the data is unchanged, pass a **new one** for new data, and **never mutate an array in place**: the element cannot see a change made to an array it already holds.
4. **`el.data` survives a spec replacement.** Data set through `el.data` stays until the new spec carries its own data for that series.

The same rules explain the framework notes in [Frameworks](/frameworks): hold the spec in a shallow reactive container, so the framework does not wrap your arrays in proxies.

<<< @/examples/element-spec.ts

<LiveExample name="element-spec" />
