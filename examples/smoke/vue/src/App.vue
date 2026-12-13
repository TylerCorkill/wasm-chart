<script setup lang="ts">
import { ref, shallowRef } from 'vue';
import { hasHist } from './charts';
import { histogramSpec, lineSpec } from './spec';

// shallowRef: the chart compares data by identity, so the spec must not become a deep reactive proxy.
const spec = shallowRef(lineSpec);
const shown = ref(true);
const last = ref('-');
</script>

<template>
  <wasm-chart v-if="shown" id="line" :spec="spec" @chart-hover="(e: CustomEvent) => (last = String(e.detail.index))" />
  <wasm-chart v-if="hasHist" id="hist" :spec="histogramSpec" />
  <button id="update-title" @click="spec = { ...lineSpec, title: 'Updated' }">Update title</button>
  <button id="toggle" @click="shown = !shown">Toggle line</button>
  <output id="last-hover">{{ last }}</output>
</template>
