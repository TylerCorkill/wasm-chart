<script lang="ts">
  import { isSupported } from '@wasmchart/canvas';
  import '@wasmchart/canvas/element';
  import { onMount } from 'svelte';
  import { histogramSpec, lineSpec } from '../spec';
  import { hasHist } from './charts';

  // The server renders the elements and the proof of the server import; the specs are set after hydration.
  const serverImport = typeof isSupported;
  let line: (HTMLElement & { spec: unknown }) | undefined;
  let hist: (HTMLElement & { spec: unknown }) | undefined;

  onMount(() => {
    line!.spec = lineSpec;
    if (hist) hist.spec = histogramSpec;
  });
</script>

<main data-server-import={serverImport}>
  <wasm-chart id="line" bind:this={line} style="display: block; width: 600px; height: 300px"></wasm-chart>
  {#if hasHist}
    <wasm-chart id="hist" bind:this={hist} style="display: block; width: 600px; height: 300px"></wasm-chart>
  {/if}
</main>
