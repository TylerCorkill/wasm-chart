// SMOKE_CHARTS picks the chart file behind `./charts`. Trimming is `smoke-trim.mjs` (`wasmchart trim .next`).
const charts = process.env.SMOKE_CHARTS === 'line' ? 'charts-line.ts' : 'charts-both.ts';

/** @type {import('next').NextConfig} */
const nextConfig = {
  turbopack: {
    resolveAlias: { './charts': `./src/app/${charts}` },
  },
};

export default nextConfig;
