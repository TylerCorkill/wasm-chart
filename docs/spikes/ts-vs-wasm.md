# TypeScript vs Rust/wasm for heavy chart work (WART-1)

A measurement for the record (D1), not a gate. Two kernels, the same algorithm in each language: 1M-value histogram binning and 1M-point line geometry. For wasm, the copy into wasm memory is measured separately.

**All numbers are provisional** (D17): measured on the implementer's Mac, not the owner's. The owner re-runs `pnpm bench:ts-vs-wasm` on their Mac and replaces them before M0 closes.

## Setup

- **Data**: mulberry32, seed `42`, one stream: 1,000,000 histogram values first (sum of 4 uniforms scaled to mean 100, sd 15), then the line (`x[i] = i`, `y` a random walk with step `uniform() − 0.5`). Generated once in TS as `Float64Array`s; both implementations get the same arrays.
- **Kernels**: `bench/ts-vs-wasm/src/kernels.ts` and `bench/ts-vs-wasm/crate/src/lib.rs`. Histogram: one min/max pass, 50 equal-width bins, half-open with the last bin closed, non-finite skipped. Line: extents, then x → [0, 1000] and y → [500, 0], written to an interleaved `Float32Array(2,000,000)`. No SIMD or target features.
- **Timing** (`performance.now()`): TS = compute only. wasm: `copy` = `alloc_f64` + `Float64Array.set` (both arrays for the line kernel), `compute` = the wasm call, `total` = copy + compute + reading the result (a `Uint32Array.slice()` for bins; for geometry, only a `Float32Array` view is created). `free_f64`/`free_result` run outside the timed region.
- **Runs**: per kernel, all TS runs, then all wasm runs; 3 warm-ups, then **20 measured runs**. Median (mean of the two middle values), min and max.
- **Correctness check** before timing, in every browser: bin counts identical, geometry max difference **0** (≤ 1e-3 required).
- **Build**: production `vite build` + `vite preview`, no COOP/COEP headers. wasm via WART-4's `buildWasm` (`wasm-opt -Os`), rustc 1.100.1, wasm-bindgen 0.2.130.

## Environment

- MacBook Pro (MacBookPro18,2), Apple M1 Max, 64 GB, macOS 27.2.1 (26B131), on mains power (AC, battery 100%).
- The page was driven with Playwright (Run button clicked by script, headed windows, tab in the foreground, one browser at a time, fresh page per browser).
- **Chrome**: Google Chrome 159.0.8154.58 (installed stable, Playwright `channel: 'chrome'`).
- **Firefox**: Playwright's Firefox build 159.0 (Gecko). Installed Firefox is 160.0.1, but Playwright can only drive its own Firefox build. The owner's re-run should use stock Firefox.
- **Safari**: not measured. Safari's WebDriver needs "Allow remote automation" (`safaridriver --enable`, admin password), which was not available. Playwright's WebKit 27.2 build was measured instead as the closest substitute, labelled below.

### Timer resolution (observed smallest step of `performance.now()`)

| browser | resolution |
|---|---|
| Chrome 159 | 0.100 ms |
| Firefox 159 (Playwright build) | 1 ms |
| WebKit 27.2 (Playwright) | 1 ms |

Without cross-origin isolation, Firefox and WebKit round to 1 ms, so their copy times (well under 1 ms) read as 0 or 1 and their medians are coarse. Chrome reports 0.1 ms steps.

## Results

### Chrome
provisional: MacBook Pro (MacBookPro18,2), Apple M1 Max, 64 GB

| kernel | measure | median ms | min ms | max ms |
|---|---|---:|---:|---:|
| histogram | TS compute | 3.90 | 3.80 | 5.10 |
| histogram | wasm copy | 0.30 | 0.10 | 0.40 |
| histogram | wasm compute | 2.60 | 2.50 | 2.70 |
| histogram | wasm total | 2.90 | 2.70 | 3.00 |
| line geometry | TS compute | 5.10 | 5.00 | 5.80 |
| line geometry | wasm copy | 0.40 | 0.30 | 0.50 |
| line geometry | wasm compute | 4.70 | 4.60 | 4.80 |
| line geometry | wasm total | 5.10 | 4.90 | 5.20 |

<details><summary>Raw JSON</summary>

```json
{
  "userAgent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36",
  "seed": 42,
  "n": 1000000,
  "warmup": 3,
  "runs": 20,
  "timerResolutionMs": 0.09999990463256836,
  "correctness": {
    "binsIdentical": true,
    "geometryMaxDiff": 0
  },
  "results": {
    "histogram": {
      "tsCompute": {
        "median": 3.899999976158142,
        "min": 3.799999952316284,
        "max": 5.100000023841858
      },
      "wasmCopy": {
        "median": 0.2999999523162842,
        "min": 0.10000002384185791,
        "max": 0.40000009536743164
      },
      "wasmCompute": {
        "median": 2.600000023841858,
        "min": 2.5,
        "max": 2.700000047683716
      },
      "wasmTotal": {
        "median": 2.899999976158142,
        "min": 2.6999999284744263,
        "max": 3
      }
    },
    "lineGeometry": {
      "tsCompute": {
        "median": 5.100000023841858,
        "min": 5,
        "max": 5.799999952316284
      },
      "wasmCopy": {
        "median": 0.3999999761581421,
        "min": 0.2999999523162842,
        "max": 0.5
      },
      "wasmCompute": {
        "median": 4.699999988079071,
        "min": 4.600000023841858,
        "max": 4.800000071525574
      },
      "wasmTotal": {
        "median": 5.099999904632568,
        "min": 4.899999976158142,
        "max": 5.200000047683716
      }
    }
  }
}
```

</details>

### Firefox
provisional: MacBook Pro (MacBookPro18,2), Apple M1 Max, 64 GB

Measured in Playwright's Firefox 159.0 build, not stock Firefox.

| kernel | measure | median ms | min ms | max ms |
|---|---|---:|---:|---:|
| histogram | TS compute | 6.00 | 5.00 | 7.00 |
| histogram | wasm copy | 0.00 | 0.00 | 1.00 |
| histogram | wasm compute | 5.00 | 4.00 | 6.00 |
| histogram | wasm total | 6.00 | 4.00 | 7.00 |
| line geometry | TS compute | 5.00 | 4.00 | 6.00 |
| line geometry | wasm copy | 0.00 | 0.00 | 1.00 |
| line geometry | wasm compute | 5.00 | 4.00 | 5.00 |
| line geometry | wasm total | 5.00 | 4.00 | 6.00 |

<details><summary>Raw JSON</summary>

```json
{
  "userAgent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:159.0) Gecko/20100101 Firefox/159.0",
  "seed": 42,
  "n": 1000000,
  "warmup": 3,
  "runs": 20,
  "timerResolutionMs": 1,
  "correctness": {
    "binsIdentical": true,
    "geometryMaxDiff": 0
  },
  "results": {
    "histogram": {
      "tsCompute": {
        "median": 6,
        "min": 5,
        "max": 7
      },
      "wasmCopy": {
        "median": 0,
        "min": 0,
        "max": 1
      },
      "wasmCompute": {
        "median": 5,
        "min": 4,
        "max": 6
      },
      "wasmTotal": {
        "median": 6,
        "min": 4,
        "max": 7
      }
    },
    "lineGeometry": {
      "tsCompute": {
        "median": 5,
        "min": 4,
        "max": 6
      },
      "wasmCopy": {
        "median": 0,
        "min": 0,
        "max": 1
      },
      "wasmCompute": {
        "median": 5,
        "min": 4,
        "max": 5
      },
      "wasmTotal": {
        "median": 5,
        "min": 4,
        "max": 6
      }
    }
  }
}
```

</details>

### Safari
provisional: MacBook Pro (MacBookPro18,2), Apple M1 Max, 64 GB

**Safari: not measured (provisional).** For reference, Playwright WebKit 27.2 (the engine behind Safari 27.2, not Safari itself):

| kernel | measure | median ms | min ms | max ms |
|---|---|---:|---:|---:|
| histogram | TS compute | 3.00 | 3.00 | 3.00 |
| histogram | wasm copy | 0.00 | 0.00 | 1.00 |
| histogram | wasm compute | 2.00 | 2.00 | 3.00 |
| histogram | wasm total | 2.50 | 2.00 | 3.00 |
| line geometry | TS compute | 7.00 | 6.00 | 7.00 |
| line geometry | wasm copy | 1.00 | 0.00 | 1.00 |
| line geometry | wasm compute | 4.00 | 4.00 | 5.00 |
| line geometry | wasm total | 5.00 | 4.00 | 5.00 |

<details><summary>Raw JSON</summary>

```json
{
  "userAgent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15",
  "seed": 42,
  "n": 1000000,
  "warmup": 3,
  "runs": 20,
  "timerResolutionMs": 1,
  "correctness": {
    "binsIdentical": true,
    "geometryMaxDiff": 0
  },
  "results": {
    "histogram": {
      "tsCompute": {
        "median": 3,
        "min": 3,
        "max": 3
      },
      "wasmCopy": {
        "median": 0,
        "min": 0,
        "max": 1
      },
      "wasmCompute": {
        "median": 2,
        "min": 2,
        "max": 3
      },
      "wasmTotal": {
        "median": 2.5,
        "min": 2,
        "max": 3
      }
    },
    "lineGeometry": {
      "tsCompute": {
        "median": 7,
        "min": 6,
        "max": 7
      },
      "wasmCopy": {
        "median": 1,
        "min": 0,
        "max": 1
      },
      "wasmCompute": {
        "median": 4,
        "min": 4,
        "max": 5
      },
      "wasmTotal": {
        "median": 5,
        "min": 4,
        "max": 5
      }
    }
  }
}
```

</details>

## Sizes

Output of `node bench/ts-vs-wasm/scripts/sizes.mjs` (gzip level 9):

```
piece                                                    raw     gzip
TS kernels (esbuild --bundle --minify --format=esm)     1082      603
bench.wasm (wasm-opt -Os)                              17915     8464
bench.js glue (same minify)                             2254      966
wasm side gzip sum (wasm + glue)                                 9430
```

## Observations

- Histogram, Chrome: wasm compute is 0.67× the TS time (median 2.6 vs 3.9 ms), and wasm total (with the 8 MB copy) is 0.74×. WebKit shows a similar ratio (0.83× total). In Firefox, wasm total equals TS at 1 ms resolution.
- Line geometry, Chrome: wasm compute is 0.92× TS, and with the 16 MB copy of two arrays the total equals TS (1.00×). WebKit: wasm total is 0.71× TS. Firefox: equal at 1 ms resolution.
- The copy into wasm memory costs 0.3 ms per 1M f64 in Chrome (0.4 ms for 2M). That is 10% of the wasm total for the histogram and 8% for the line. It does not dominate either kernel; compute does.
- Download size: the TS kernels are 603 B gzip, and the wasm side (module + glue) is about 9.4 KB gzip, mostly wasm-bindgen and std runtime rather than the kernels.

