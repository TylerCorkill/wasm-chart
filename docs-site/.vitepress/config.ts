import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitepress';

const srcDir = join(dirname(fileURLToPath(import.meta.url)), '..');

// The docs site (WART-53, D19): served from GitHub Pages under /Wasm-chart/. Default theme, local
// search, no logo.
export default defineConfig({
  title: 'wasm-chart',
  description: 'Charts for the web, drawn by a Rust engine compiled to WebAssembly.',
  lang: 'en-US',
  base: '/Wasm-chart/',
  cleanUrls: true,
  // The generated spec reference lives outside the committed sources and is served at the root.
  rewrites: { 'generated/spec-reference.md': 'spec-reference.md' },
  srcExclude: ['node_modules/**', 'tests/**', 'scripts/**', 'examples/**'],
  head: [['link', { rel: 'icon', href: 'data:,' }]],
  markdown: {
    config(md) {
      // `<<< @/examples/<name>.ts` shows an example file without its `// @docs <symbol>` tags,
      // which are for the coverage script, not for readers. Everything else is VitePress's own `<<<`.
      md.block.ruler.before('snippet', 'docs_example', (state, startLine, _endLine, silent) => {
        const pos = state.bMarks[startLine]! + state.tShift[startLine]!;
        const match = /^<<< @\/examples\/([\w-]+\.ts)$/.exec(state.src.slice(pos, state.eMarks[startLine]).trim());
        if (match === null) return false;
        if (silent) return true;
        const source = readFileSync(join(srcDir, 'examples', match[1]!), 'utf8');
        state.line = startLine + 1;
        const token = state.push('fence', 'code', 0);
        token.info = 'ts';
        token.markup = '```';
        token.content = source.replace(/\r\n/g, '\n').replace(/^\/\/ @docs .*\n/gm, '');
        token.map = [startLine, startLine + 1];
        return true;
      });
    },
  },
  vite: {
    // The packages find their .wasm with `new URL('./canvas.wasm', import.meta.url)`: the dev
    // server must not pre-bundle them, or the URL would point into the cache.
    optimizeDeps: { exclude: ['@wasmchart/canvas', '@wasmchart/gpu'] },
  },
  themeConfig: {
    search: { provider: 'local' },
    nav: [
      { text: 'Getting started', link: '/getting-started' },
      { text: 'Handle API', link: '/handle-api' },
      { text: 'Spec reference', link: '/spec-reference' },
    ],
    sidebar: [
      {
        text: 'Guide',
        items: [
          { text: 'Getting started', link: '/getting-started' },
          { text: 'Line chart', link: '/line-chart' },
          { text: 'Histogram', link: '/histogram' },
          { text: 'Frameworks', link: '/frameworks' },
          { text: 'Trimming the wasm', link: '/trimming' },
          { text: 'Tooltip', link: '/tooltip' },
          { text: 'Accessibility', link: '/accessibility' },
          { text: 'Caveats', link: '/caveats' },
          { text: 'Browser support and license', link: '/support' },
        ],
      },
      {
        text: 'Reference',
        items: [
          { text: 'Spec reference', link: '/spec-reference' },
          { text: 'Handle API', link: '/handle-api' },
          { text: 'Package API', link: '/package-api' },
          { text: 'wasm-chart element', link: '/wasm-chart-element' },
          { text: 'Element spec semantics', link: '/element-spec-semantics' },
          { text: 'Warnings', link: '/warnings' },
        ],
      },
    ],
    outline: [2, 3],
  },
});
