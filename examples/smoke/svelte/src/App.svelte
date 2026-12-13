<script lang="ts">
  import { hasHist } from './charts';
  import { histogramSpec, lineSpec } from './spec';

  // $state.raw: the chart compares data by identity, so the spec must not become a deep proxy.
  let spec = $state.raw(lineSpec);
  let shown = $state(true);
  let last = $state('-');
</script>

{#if shown}
  <wasm-chart id="line" {spec} onchart-hover={(e: CustomEvent) => (last = String(e.detail.index))}></wasm-chart>
{/if}
{#if hasHist}
  <wasm-chart id="hist" spec={histogramSpec}></wasm-chart>
{/if}
<button id="update-title" onclick={() => (spec = { ...lineSpec, title: 'Updated' })}>Update title</button>
<button id="toggle" onclick={() => (shown = !shown)}>Toggle line</button>
<output id="last-hover">{last}</output>
