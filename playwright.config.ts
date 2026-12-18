import { defineConfig } from '@playwright/test';

// The single Playwright config for the repo (T1). Later tickets add specs and webServer
// entries, never projects. Run `pnpm build` before `pnpm test:browser`.
// The docs site specs run only in `.github/workflows/docs.yml` with DOCS_SITE=1 (WART-53), against
// the site built once with `pnpm --filter docs-site build`. In that mode they are the only specs and
// the preview server is the only server, so `ci.yml`'s browser jobs never need the built site.
const docsSite = process.env.DOCS_SITE === '1';

export default defineConfig({
  testDir: '.',
  testMatch: docsSite
    ? ['docs-site/tests/**/*.spec.ts']
    : ['tests/browser/**/*.spec.ts', 'packages/*/tests/**/*.spec.ts', 'examples/**/tests/**/*.spec.ts'],
  // The Turbopack spec of @wasmchart/cli runs a Next.js build; only the `cli-turbopack` CI job enables it (WART-47).
  testIgnore: ['**/node_modules/**', ...(process.env.WASMCHART_TURBOPACK === '1' ? [] : ['**/packages/cli/tests/turbopack.spec.ts'])],
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'retain-on-failure' },
  // Builds the plain fixtures of @wasmchart/esbuild-plugin into `dist-pw/` (WART-46). Needs `pnpm build`.
  globalSetup: docsSite ? [] : ['./packages/esbuild-plugin/tests/browser/global-setup.ts'],
  projects: [
    {
      name: 'chromium-webgpu',
      use: {
        browserName: 'chromium',
        channel: 'chromium',
        // Software WebGPU adapter (SwiftShader through Vulkan). Without an adapter this lane
        // is non-gating in CI (T1).
        launchOptions: {
          args: [
            '--enable-unsafe-webgpu',
            '--enable-features=Vulkan',
            '--use-angle=swiftshader',
            '--use-webgpu-adapter=swiftshader',
          ],
        },
      },
    },
    {
      name: 'chromium-webgl2',
      use: {
        browserName: 'chromium',
        channel: 'chromium',
        // WebGPU really unavailable, so the gpu package falls back to WebGL2.
        launchOptions: { args: ['--disable-features=WebGPU', '--use-angle=swiftshader'] },
      },
    },
    { name: 'firefox', use: { browserName: 'firefox' } },
    { name: 'webkit', use: { browserName: 'webkit' } },
  ],
  webServer: docsSite ? [
    {
      // The already-built docs site (WART-53); `pnpm --filter docs-site build` first.
      command: 'pnpm --filter docs-site preview',
      url: 'http://localhost:4179/wasm-chart/',
      reuseExistingServer: !process.env.CI,
    },
  ] : [
    {
      command: 'pnpm smoke:serve',
      url: 'http://localhost:4173',
      reuseExistingServer: !process.env.CI,
    },
    {
      command: 'pnpm --filter wasmchart-playground dev --port 5173 --strictPort',
      url: 'http://localhost:5173',
      reuseExistingServer: !process.env.CI,
    },
    {
      // The shared fixture page (X15). Run `pnpm build:wasm:test` first.
      command: 'pnpm --filter wasmchart-conformance dev --port 4174 --strictPort',
      url: 'http://localhost:4174',
      reuseExistingServer: !process.env.CI,
    },
    {
      // The extracted `pnpm pack` tarballs, served as a CDN would (WART-42). Run `pnpm build` first.
      command:
        'node packages/conformance/scripts/prepare-static.mjs && node packages/conformance/scripts/static-server.mjs --root .static',
      url: 'http://localhost:4180/',
      reuseExistingServer: !process.env.CI,
    },
    {
      // The trimmed webpack build of @wasmchart/webpack-plugin's line-only fixture (WART-45); builds it first when missing.
      command: 'node packages/webpack-plugin/tests/serve.mjs',
      url: 'http://localhost:4175/',
      reuseExistingServer: !process.env.CI,
      timeout: 300_000,
    },
    {
      // The `line-only` fixture of @wasmchart/vite-plugin, built (trimmed) and previewed (WART-44). Run `pnpm build` first.
      command:
        'pnpm --filter @wasmchart/vite-plugin-tests-vite-8 exec vite build --config ../fixtures/line-only/vite.config.ts --outDir ../../.out/line-only && pnpm --filter @wasmchart/vite-plugin-tests-vite-8 exec vite preview --config ../fixtures/line-only/vite.config.ts --outDir ../../.out/line-only --port 4176 --strictPort',
      url: 'http://localhost:4176/',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    ...(process.env.WASMCHART_TURBOPACK === '1'
      ? [
          {
            // The trimmed Turbopack build of @wasmchart/cli's fixture (WART-47). Run `pnpm build` first.
            command:
              'node packages/cli/tests/prepare-turbopack.mjs && pnpm --dir packages/cli/tests/.tmp/next-turbopack-line-only exec next start -p 3056',
            url: 'http://localhost:3056',
            reuseExistingServer: !process.env.CI,
            timeout: 300_000,
          },
        ]
      : []),
    {
      // The plain fixtures of @wasmchart/esbuild-plugin, built by its globalSetup (WART-46).
      command: 'node packages/conformance/scripts/static-server.mjs --root packages/esbuild-plugin/tests/fixtures',
      env: { WASMCHART_STATIC_PORT: '4177' },
      url: 'http://localhost:4177/line-only/index.html',
      reuseExistingServer: !process.env.CI,
    },
    ...(process.env.WASMCHART_ANGULAR === '1'
      ? [
          {
            // The Angular builds of @wasmchart/esbuild-plugin's fixtures; `pnpm --filter @wasmchart/esbuild-plugin test:angular` builds them first (WART-46).
            command: 'node packages/conformance/scripts/static-server.mjs --root packages/esbuild-plugin/tests/fixtures',
            env: { WASMCHART_STATIC_PORT: '4178' },
            url: 'http://localhost:4178/line-only/index.html',
            reuseExistingServer: !process.env.CI,
          },
        ]
      : []),
  ],
});
