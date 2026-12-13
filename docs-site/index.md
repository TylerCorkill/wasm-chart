---
layout: home
hero:
  name: wasm-chart
  text: Charts for the web, drawn by Rust
  tagline: A Rust engine compiled to WebAssembly, behind a small TypeScript API. Line charts and histograms, from a script tag or any framework.
  actions:
    - theme: brand
      text: Getting started
      link: /getting-started
    - theme: alt
      text: Spec reference
      link: /spec-reference
features:
  - title: "@wasmchart/canvas"
    details: Canvas2D rendering, a small wasm file, works in every supported browser. The package these docs lead with.
  - title: "@wasmchart/gpu"
    details: The same API on WebGPU, with a WebGL2 fallback, for charts with very large data.
  - title: Everywhere
    details: A <wasm-chart> element for plain HTML, React, Vue, Svelte and Angular, safe to import on the server in Next.js, Nuxt and SvelteKit.
---
