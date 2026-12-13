import { fileURLToPath } from 'node:url';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';
import wasmchart from '@wasmchart/vite-plugin';

// SMOKE_CHARTS picks the chart file behind `./charts`; SMOKE_TRIM turns the plugin on or off.
const charts = process.env.SMOKE_CHARTS === 'line' ? 'charts-line.ts' : 'charts-both.ts';

export default defineConfig({
  resolve: { alias: { './charts': fileURLToPath(new URL(`./src/${charts}`, import.meta.url)) } },
  plugins: [sveltekit({ adapter: adapter() }), wasmchart({ enabled: process.env.SMOKE_TRIM !== 'off' })],
});
