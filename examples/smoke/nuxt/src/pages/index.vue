<script setup lang="ts">
import { isSupported } from '@wasmchart/canvas';
import '@wasmchart/canvas/element';
import { onMounted, ref } from 'vue';
import { histogramSpec, lineSpec } from '../spec';
import { hasHist } from './charts';

// The server renders the elements and the proof of the server import; the specs are set after hydration.
const serverImport = typeof isSupported;
type Chart = HTMLElement & { spec: unknown };
const line = ref<Chart | null>(null);
const hist = ref<Chart | null>(null);

onMounted(() => {
  line.value!.spec = lineSpec;
  if (hist.value) hist.value.spec = histogramSpec;
});
</script>

<template>
  <main :data-server-import="serverImport">
    <wasm-chart id="line" ref="line" style="display: block; width: 600px; height: 300px" />
    <wasm-chart v-if="hasHist" id="hist" ref="hist" style="display: block; width: 600px; height: 300px" />
  </main>
</template>
