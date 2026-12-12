---
id: WART-16
title: Add Scene, Mark types and hit-test index
status: ready
groomed: 2026-12-11, 3 rounds
tracker: https://linear.app/theboiler/issue/WART-16
depends-on: [WART-2, WART-3]
---

## Why
The Scene is the contract between the core and every renderer (SVG, Canvas2D, WebGPU, WebGL2) and the DOM label layer; hover and click query it on the CPU instead of reading back from the GPU. Every other M1 ticket builds on these types, and the renderer tickets draw a committed scene fixture from this ticket, so the types and their JSON form must be fixed precisely now. Solved when the types, the JSON fixture and a hit index answering nearest/inside queries on 100k marks in under 1 ms exist.

## Scope
**In scope**
- `crates/wasmchart-core/src/scene/{mod.rs, geom.rs, mark.rs, snap.rs, index.rs}`.
- serde `Serialize`/`Deserialize` on all scene types.
- Hand-written fixture `tests/fixtures/empty-axes.scene.json` (committed), used by WART-21, WART-22, WART-24 and WART-27.
- The shared deterministic generator (X11): `crates/wasmchart-core/tests/common/gen.rs` and `tests/fixtures/gen.ts` (mulberry32, seed 42; Box–Muller for normals), with a golden file `tests/fixtures/gen-golden.json` (first 1,000 uniforms and 1,000 normals for seed 42) checked by a Rust test and by a Vitest test `scripts/gen.test.mjs`. Created here because this is the first ticket that needs random data; later tickets reuse it.
- Criterion bench `crates/wasmchart-core/benches/hit_test.rs` (`criterion` dev-dependency) and the script `scripts/perf/hit-test.sh` that runs it and prints the means.

**Out of scope**
- Curves other than linear: `Curve::Step` and `Curve::Monotone` and their flattening are added in WART-30.
- Nearest-x across series for line hover, tooltip, events (WART-38).
- Renderers (WART-21, WART-22, WART-24), `TextMeasure` (WART-17).
- Emitting Point marks for markers/isolated points (WART-30/31); this ticket only defines and indexes them.
- Generating the empty-chart scene from layout and guides (WART-19); the fixture here is hand-written.

## Behaviour
**Coordinate space**: CSS pixels, `f32`, origin at the top-left of the chart, y down. Renderers multiply by DPR; the scene never contains device pixels.

```rust
pub struct Pt { pub x: f32, pub y: f32 }
pub struct Size { pub w: f32, pub h: f32 }
pub struct Rect { pub x: f32, pub y: f32, pub w: f32, pub h: f32 } // Rect::new normalises negative w/h
pub struct Color { pub r: u8, pub g: u8, pub b: u8, pub a: u8 }   // straight (not premultiplied) sRGB
pub struct Fill { pub color: Color }
pub enum Join { Miter, Round, Bevel }   pub const MITER_LIMIT: f32 = 4.0;
pub enum Cap { Butt, Round, Square }
pub struct Dash { pub pattern: Vec<f32>, pub offset: f32 } // Dash::new: 2 or 4 entries, all > 0, else Err
pub struct Stroke { pub color: Color, pub width: f32, pub dash: Option<Dash>,
                    pub join: Join, pub cap: Cap, pub snap: bool }
pub struct PointStyle { pub fill: Color, pub stroke: Option<Stroke> } // stroke drawn centred on the circle edge
pub struct Font { pub family: String, pub size: f32, pub weight: u16, pub italic: bool } // size in CSS px
pub enum HAlign { Start, Middle, End }   pub enum VAlign { Top, Middle, Bottom } // em box = font.size
pub struct Anchor { pub h: HAlign, pub v: VAlign }
pub enum TextRole { Title, AxisTitle, TickLabel, Legend, Other }
pub enum Curve { Linear }
pub struct HitRef { pub series: u32, pub index: u32 }

#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Mark {
    Rect  { rect: Rect, fill: Fill, hit: Option<HitRef> },
    Path  { pts: Vec<Pt>, curve: Curve, stroke: Stroke, hit: Option<HitRef> },
    Line  { a: Pt, b: Pt, stroke: Stroke },
    Point { at: Pt, radius: f32, style: PointStyle, hit: Option<HitRef> }, // a circle; never tessellated into a Path
    Text  { at: Pt, text: String, font: Font, anchor: Anchor, color: Color,
            rotate_deg: f32, role: TextRole },   // rotation about `at`, clockwise positive
}
#[serde(rename_all = "camelCase")]
pub struct Scene { pub size: Size, pub background: Color, pub marks: Vec<Mark> }
```
(Fields added to the plan's sketch: `color`, `rotate_deg`, `role` on Text; `join`/`cap`/`snap` on Stroke; `Point` per A1.)

- **JSON form** (X17): keys camelCase everywhere, including fields inside `Mark` variants (Text uses `rotateDeg`); serde with the attributes above; `serde` (derive) and `serde_json` are runtime dependencies of `wasmchart-core`; enums as camelCase strings (`"miter"`, `"tickLabel"`); colours as `{ "r":…, "g":…, "b":…, "a":… }`; `Option::None` serialised as `null` and accepted when absent. `Scene::to_json()` / `Scene::from_json(&str) -> Result<Scene, serde_json::Error>`.
- **Draw order** = order in `marks`. Text marks are never drawn by raster renderers (DOM label layer, WART-23); the SVG renderer draws them.
- **Invariants**: Path `pts` all finite; gaps in a line are separate Path marks. A Path with < 2 points draws nothing. A Point with `radius ≤ 0` draws nothing. Marks with non-finite coordinates are skipped by renderers and by the index (`debug_assert!` in `Scene::push`).
- **Path flattening**: `pub fn flatten(pts: &[Pt], curve: Curve) -> Cow<[Pt]>` (identity for `Linear`). All renderers draw paths through it and draw only polylines. WART-30 extends `Curve` and `flatten` with step and monotone (d3 `curveMonotoneX`, 16 segments per interval, pixel space); there is no `CubicTo` and renderers are never changed for curves (X6).
- **Pixel snapping** (`snap.rs`), used by every renderer for horizontal or vertical `Line` marks with `stroke.snap == true`:
  `pub fn snap_line(a: Pt, b: Pt, width: f32, dpr: f32) -> (Pt, Pt, f32)`: device width `dw = max(1, round(width·dpr))`; the perpendicular coordinate `c·dpr` becomes `floor(c·dpr) + 0.5` if `dw` is odd, else `round(c·dpr)`; returned in CSS px (÷ dpr) with width `dw / dpr`. Diagonal lines are returned unchanged.
- **Hit-test index** (`index.rs`): a static packed R-tree (Flatbush algorithm: Hilbert sort, node size 16), written in-crate with no new runtime dependency.
  ```rust
  pub struct HitIndex { .. }
  pub struct Hit { pub hit: HitRef, pub at: Pt, pub dist: f32 }
  impl HitIndex {
      pub fn build(scene: &Scene) -> HitIndex;
      pub fn nearest(&self, p: Pt, max_dist: f32) -> Option<Hit>; // path vertices and points
      pub fn inside(&self, p: Pt) -> Option<Hit>;                // rects and point discs; topmost (last drawn) wins
  }
  ```
  Indexed items: each vertex of a Path with `hit: Some(HitRef { series, index: base })` becomes `HitRef { series, index: base + i }`; each Rect or Point with `hit: Some(..)` is one item. For `nearest`, a Point's distance is to its centre; for `inside`, a Point counts when `|p − at| ≤ radius`. Marks with `hit: None` are not indexed. `nearest` ties go to the lower mark order, then the lower index. Rect edges are inclusive. Empty scene → both queries return None.
- **Fixture** `tests/fixtures/empty-axes.scene.json`: 640×400, background `#ffffff`; horizontal y gridlines at 5 ticks (`#e6e8eb`, 1 px, snap), x and y axis lines and tick marks (`#8c959f`, 1 px, snap), tick-label Text marks (`#59636e`, 12px/400, font family from P7), axis titles `x` and `y` (12px/500, `#1f2328`; y rotated −90°), title `Empty chart` (14px/600, `#1f2328`, left-aligned over the plot), no Rect/Path/Point marks. Positions are hand-chosen to look like WART-18/19's layout; WART-19 later replaces them with generated values. Also add `tests/fixtures/all-marks.scene.json` with at least one of each mark kind, each Join, Cap, a dash with offset, a Point with and without stroke, alpha < 255, rotated text and text containing `<&>`.

**Implementation details (round 1)**
- **Generator** (X11): f64 throughout. `next_u32()` is mulberry32; uniform = `next_u32() as f64 / 4294967296.0`; normal = Box–Muller, cos output only, `u1 = max(u, 1e-300)`, drawing from the same continuing stream. The golden file holds `{ "uniforms": [1000 values], "normals": [1000 values] }` (uniforms first, then normals from the continuing stream) at shortest round-trip precision. The bench shares it with `#[path = "../tests/common/gen.rs"] mod gen;`. `scripts/gen.test.mjs` imports `tests/fixtures/gen.ts` directly (Vitest transforms TS).
- **Paths**: `tests/fixtures/` is at the repo root; Rust reaches it with `concat!(env!("CARGO_MANIFEST_DIR"), "/../../tests/fixtures/…")`. Fixtures are committed pretty-printed.
- **`Hit` semantics**: for `nearest`, `at` is the vertex or Point centre and `dist` the Euclidean distance. For `inside`, `at` is the Rect or Point centre; `dist` is 0 for Rects and the centre distance for Points.
- **`nearest` comparisons**: inclusive (`dist <= max_dist`), squared distance in f32, ties by exact float equality, Rects never compete. NaN or negative `max_dist`, or a NaN query point, → `None`.
- **Stored vs drawn geometry**: the index ignores Point stroke width; it normalises Rects with negative w/h at build time (JSON bypasses `Rect::new`). `from_json` does not validate dashes. `Dash::new` returns `Result<Dash, String>`. A Point with radius ≤ 0 or a Path with < 2 points is still indexed when it has `hit: Some`; Line and Text are never indexed.
- **API**: `Scene::new(size, background)` and `Scene::push(&mut self, mark)` exist; `from_json` accepts anything serde accepts (non-finite marks are skipped later, not rejected). Every field except `Option`s is required in JSON; `Option`s use `#[serde(default)]`. All types derive `Debug, Clone, PartialEq, Serialize, Deserialize`; small types also `Copy`.
- **`snap_line`**: "horizontal" means exactly `a.y == b.y` (vertical `a.x == b.x`), no epsilon; only the perpendicular coordinate snaps; the test table is derived from the formula.
- **Fixture layout** (`empty-axes.scene.json`): plot margins 48 left / 16 top / 16 right / 40 bottom; y ticks 0, 25, 50, 75, 100; x ticks 0–100 step 20; 5 px tick marks; y labels `End`/`Middle`, x labels `Middle`/`Top`; title `Start`/`Bottom` at the plot's left edge.
- **Brute-force check**: 10k marks = 100 paths × 40 vertices, 3,000 points, 3,000 rects in 2000×1000; 1,000 uniform query points; `max_dist` 20; all from the generator.
- **Bench and perf note**: `hit-test.sh` only prints and exits 0 on a successful run; `docs/perf/hit-test.md` has a table `date | machine | query | mean`. If a mean is ≥ 1 ms, optimise within the Flatbush design (node size, pruning); if it still misses, mark the ticket blocked per D12.
- **Dependencies**: `serde` (derive) and `serde_json` in `[dependencies]`, `criterion` in `[dev-dependencies]`, pinned exactly per C4.

**Round 2 details**
- **Generated mixes** (bench and brute-force): from one continuing seed-42 stream, marks first, then queries. Path vertices are a random walk (normal step, σ = 5) from a uniform start; Rects uniform in 2000×1000 with w, h uniform in [5, 100] (none negative); Point radii uniform in [1, 10]. Brute-force: 1,000 uniform query points drawn after the marks. Bench: 1,000 uniform query points; reports criterion's mean point estimate per query call, in µs.
- **Test files**: the brute-force check is `crates/wasmchart-core/tests/scene_index.rs`; the generator golden Rust test is `crates/wasmchart-core/tests/gen_golden.rs`. CI runs plain `cargo test -p wasmchart-core`.
- **Perf doc row**: `hit-test.sh` only prints; the row in `docs/perf/hit-test.md` is added by hand with an ISO date and the chip name (`sysctl -n machdep.cpu.brand_string`).
- **Non-finite input in the index**: a non-finite Path vertex skips only that vertex (indices stay `base + i`); a Rect with any non-finite field, or a Point with non-finite `at` or radius, is skipped whole.
- **Fixture coordinates** (`empty-axes.scene.json`): plot rect (48, 16)–(624, 360) at 640×400; y position = 16 + 344·(1 − v/100), x position = 48 + 576·v/100; tick marks 5 px pointing outward; tick labels 8 px from the axis, plain integers (`"0"`, `"25"`, …); x title centred under the plot at y = 396; y title at x = 12, centred vertically on the plot, rotated −90°; title at (48, 12), anchors `Start`/`Bottom`.
- **mulberry32**: the canonical variant (`a = (a + 0x6D2B79F5) | 0; t = imul(a ^ a >>> 15, 1 | a); t = (t + imul(t ^ t >>> 7, 61 | t)) ^ t; return (t ^ t >>> 14) >>> 0`), state initialised to 42. The golden file is generated by `gen.ts` and checked by both languages.
- `Curve` serialises as `"linear"`; `Scene`/`Mark` `PartialEq` uses f32 equality, so JSON round-trips compare equal. `inside` considers only Rects and Point discs; the topmost (highest mark order) wins regardless of type; the Rect `at` is its centre. `scripts/gen.test.mjs` runs under WART-3's Vitest config (a minimal config is added only if it is not picked up). The speed criterion is checked manually (script + doc), not in CI.

## API
Internal Rust API in `wasmchart-core`. The JSON shape is relied on by the fixtures, WART-21–27 and the DOM label layer; changing it later means updating those.

## Acceptance criteria
- [ ] `cargo test -p wasmchart-core` passes (unit tests plus the integration tests `tests/scene_index.rs` and `tests/gen_golden.rs`), covering: Rect normalisation; `Dash::new` rejects 1, 3, 5 entries and non-positive values; `snap_line` table for widths 1, 2, 3 at DPR 1, 1.5, 2, 3; JSON round-trip of every mark kind; both fixture files parse with `Scene::from_json` and re-serialise to equal `Scene`s; index on empty scene; ties; inclusive rect edges; topmost wins in `inside`; Point inside/outside its radius; brute-force cross-check of `nearest` and `inside` on 10k marks (paths, rects, points) × 1,000 queries, all from the X11 generator (seed 42).
- [ ] `gen.rs` and `gen.ts` both reproduce `tests/fixtures/gen-golden.json` (Rust test and `scripts/gen.test.mjs`): uniforms exactly, normals within 1e-12 absolute.
- [ ] Speed (D17): `scripts/perf/hit-test.sh` runs the criterion bench on 100,000 indexed marks (10 paths × 4,000 vertices, 30,000 points, 30,000 rects; positions from the X11 generator, seed 42, in 2000×1000) and prints mean per query for `nearest` (max_dist 20) and `inside`. On a Mac the mean of each is under **1 ms**; numbers, machine and date are committed in `docs/perf/hit-test.md` (implementer's Mac noted in the PR until the owner re-runs it).

## Testing
Native `cargo test`; Vitest for the generator golden check. The criterion bench runs only through the script, not in CI and not as a `cargo test` assertion (X5): this speed number is a note in `docs/perf/`, not a budget in `budgets.json`.

## Definition of done
- [ ] Acceptance criteria pass in CI
- [ ] Rustdoc on every public type stating units (CSS px) and the coordinate space
- [ ] One `minor` changeset naming `@wasmchart/canvas` and `@wasmchart/gpu` (X12)
- [ ] PR opened from the Linear branch (`gitBranchName`) and squash-merged once all required checks are green (D16)

## Decisions
- Q: Rust core with no web deps? → A: Yes. (repo: docs/decisions.md D1)
- Q: Point marks? → A: `Mark::Point { at, radius, style, hit }` is added here and the hit index covers points; each renderer draws it natively, never as a tessellated Path. (repo: docs/decisions.md A1)
- Q: Scene fixture? → A: Scene is serde-serialisable and this ticket commits a hand-written `tests/fixtures/empty-axes.scene.json`, which WART-22/24/27 render. (repo: docs/decisions.md A2)
- Q: Fixture colours, fonts and sizes? → A: From the light preset: background `#ffffff`, text `#1f2328`, muted `#59636e`, axis `#8c959f`, grid `#e6e8eb`; system-ui font stack; ticks 12px/400, axis labels 12px/500, title 14px/600; y gridlines only; title left-aligned over the plot. (repo: docs/decisions.md P7/P5/P3)
- Q: How are speed criteria checked? → A: Measured on a Mac by a committed script, numbers committed in `docs/perf/` (D17). No wall-clock assertion in `cargo test`, and no CI guard: budgets and CI baselines live only in `budgets.json` (WART-52), which has no hit-test key. (repo: docs/decisions.md D17/X5)
- Q: Curves? → A: Flattened to polylines in the core; WART-30 extends `flatten`; no `CubicTo`. (repo: docs/decisions.md X6)
- Q: Random test data? → A: The shared mulberry32 generator, seed 42, in Rust and TS with identical output; created here. (repo: docs/decisions.md X11)
- Q: Does hover read back from the GPU? → A: No; the CPU index answers it. (repo: docs/architecture-plan.html, "GPU rendering")
- Q: Coordinate space? → A: CSS px, top-left origin, y down; DPR applied only in renderers. (author)
- Q: Spatial index? → A: In-crate static packed R-tree (Flatbush), no dependency. (author)
- Q: Miter limit? → A: 4.0, identical in SVG, Canvas2D and GPU. (author)
- Q: Zoom/pan? → A: Not in the MVP, so the index is static per scene. (repo: docs/decisions.md D14)
- Q: Merging? → A: Squash-merge on green from the Linear branch. (repo: docs/decisions.md D16)
- Q: Is depends-on complete? → A: It lists every ticket whose deliverable this one uses. (repo: docs/decisions.md T2)
- Q: Generator numerics and golden comparison (B1)? → A: f64 throughout; uniforms compared exactly, normals within 1e-12 absolute. (author)
- Q: Dependencies (B5)? → A: serde, serde_json (runtime) and criterion (dev), pinned per C4. (repo: docs/decisions.md X17 / author)
- Q: JSON key case for variant fields? → A: camelCase everywhere including variant fields (`rotateDeg`). (repo: docs/decisions.md X17)
- Q: Where is `tests/fixtures/` (C1)? → A: Repo root. (author)
- Q: `Hit` semantics, `nearest` comparisons, stored vs drawn geometry, API, snapping, fixture layout, brute-force mix, bench script, perf miss (B2–B4, C2–C10)? → A: As in *Implementation details (round 1)*. (repo: docs/decisions.md X14, junior default)
- Q: Mark/query mixes, test files, perf row, non-finite index input, fixture coordinates, mulberry32 variant (round 2 C1–C6)? → A: As in *Round 2 details*. (repo: docs/decisions.md X14, junior default)
- Q: Changeset? → A: One `minor` changeset naming both packages. (repo: docs/decisions.md X12)

## If something unforeseen comes up
Choose the simplest option that meets the acceptance criteria and explain it in the PR description. Stop only if an acceptance criterion cannot be met at all; then leave the ticket blocked with a written note and move on. (docs/decisions.md D12)

## Notes
- Flatbush: https://github.com/mourner/flatbush
- Marker radius (3 px, P14) is chosen by WART-31, not here.
- The `empty-axes` fixture's tick labels are plain integers; WART-19 later replaces the fixture with a generated scene.

## Grooming log

### Round 1
- B1 generator/golden → f64, exact uniforms, 1e-12 normals (author)
- B2–B4 → junior guesses (junior default)
- B5 dependencies → allowed, pinned per C4 (author, X17)
- C1 fixtures path → repo root (author)
- C2–C10 → junior guesses (junior default)
- X17 applied: variant fields camelCase

### Round 2
- C1–C6 → junior guesses (junior default)
- Global: changeset (X12); acceptance command plain `cargo test -p wasmchart-core`
- Coordinator: cross-ticket effect recorded in Notes

### Round 3: READY
