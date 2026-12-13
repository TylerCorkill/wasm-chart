import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import WasmchartPlugin from '@wasmchart/webpack-plugin';

const dir = dirname(fileURLToPath(import.meta.url));
// SMOKE_CHARTS picks the chart file behind `./charts`; SMOKE_TRIM turns the plugin on or off.
const charts = process.env.SMOKE_CHARTS === 'line' ? 'charts-line.ts' : 'charts-both.ts';

/** @type {import('next').NextConfig} */
const nextConfig = {
  webpack(config, { isServer }) {
    config.resolve.alias['./charts$'] = join(dir, 'src', 'app', charts);
    // The plugin skips the server compilers by itself (WART-45); `isServer` is only passed for clarity.
    void isServer;
    config.plugins.push(new WasmchartPlugin({ enabled: process.env.SMOKE_TRIM !== 'off' }));
    return config;
  },
};

export default nextConfig;
