<script lang="ts">
  import { hasHist } from './charts';
  import { histogramSpec, lineSpec } from './spec';

  let spec = lineSpec;
  let shown = true;
  let last = '-';
</script>

{#if shown}
  <wasm-chart id="line" {spec} on:chart-hover={(e) => (last = String(e.detail.index))} />
{/if}
{#if hasHist}
  <wasm-chart id="hist" spec={histogramSpec} />
{/if}
<button id="update-title" on:click={() => (spec = { ...lineSpec, title: 'Updated' })}>Update title</button>
<button id="toggle" on:click={() => (shown = !shown)}>Toggle line</button>
<output id="last-hover">{last}</output>
