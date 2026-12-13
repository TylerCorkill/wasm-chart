# smoke app: html-cdn

Plain HTML with two `<wasm-chart>` elements and one script tag, `/npm/@wasmchart/canvas/auto.js`, served from the unpacked tarball in jsDelivr's layout. No bundler, no install; always draws both charts untrimmed.

```sh
pnpm build                                      # from the repo root, once
node scripts/smoke/run.mjs html-cdn --pkg canvas
```

`--pkg canvas|gpu`; `--charts` and `--trim` are accepted and ignored. See `examples/smoke/README.md`.
