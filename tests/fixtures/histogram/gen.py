"""Generates the numpy reference fixtures for the histogram binning transform (WART-33).

Regenerate only when a decision changes (the fixtures are committed; CI does not run Python):

    cd tests/fixtures/histogram
    python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt && .venv/bin/python gen.py

Values come from a Python port of the X11 generator (mulberry32, seed 42, Box-Muller), checked
against tests/fixtures/gen-golden.json. Counts and edges come from numpy.histogram; where the
transform's rules differ from numpy's string rules (the Freedman-Diaconis -> Sturges fallback, the
width anchor, the 1000-bin clamp) the edges are built here with the same formulas as
crates/wasmchart-core/src/transform/bin.rs and passed to numpy explicitly.
"""

import json
import math
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
GOLDEN = HERE.parent / "gen-golden.json"
M = 0xFFFFFFFF
MAX_BINS = 1000
NUMPY_RULE = {"sturges": "sturges", "scott": "scott", "freedman-diaconis": "fd"}


class Gen:
    """mulberry32 with uniform() and Box-Muller normal(), as tests/fixtures/gen.ts."""

    def __init__(self, seed=42):
        self.state = seed & M

    def next_u32(self):
        self.state = (self.state + 0x6D2B79F5) & M
        a = self.state
        t = ((a ^ (a >> 15)) * (1 | a)) & M
        t = ((t + (((t ^ (t >> 7)) * (61 | t)) & M)) & M) ^ t
        return (t ^ (t >> 14)) & M

    def uniform(self):
        return self.next_u32() / 4294967296.0

    def normal(self):
        u1 = max(self.uniform(), 1e-300)
        u2 = self.uniform()
        return math.sqrt(-2.0 * math.log(u1)) * math.cos(2.0 * math.pi * u2)


def uniforms(n):
    g = Gen(42)
    return [g.uniform() for _ in range(n)]


def normals(n):
    """As the golden file draws them: 1000 uniforms first, then normals from the same stream."""
    g = Gen(42)
    for _ in range(1000):
        g.uniform()
    return [g.normal() for _ in range(n)]


def check_golden():
    golden = json.loads(GOLDEN.read_text())
    assert uniforms(1000) == golden["uniforms"], "uniforms differ from the golden file"
    for i, (a, b) in enumerate(zip(normals(1000), golden["normals"])):
        assert abs(a - b) <= 1e-12, f"normal {i}: {a} vs {b}"


def datasets():
    norm = normals(10000)
    return {
        "uniform": uniforms(1000),
        "normal": norm,
        "lognormal": [math.exp(x) for x in norm],
        "integers": [float(math.floor(u * 21)) for u in uniforms(500)],
        "all-equal": [3.0] * 5,
        "single": [2.5],
        "empty": [],
        "mixed-nonfinite": normals(100) + [math.nan, math.inf, -math.inf, math.nan],
        "tiny-spread": [1.0 + 1e-12 * k for k in range(100)],
        "large-offset": [1e15 + k for k in range(100)],
    }


def jnum(x):
    if isinstance(x, float) and math.isnan(x):
        return None
    if isinstance(x, float) and math.isinf(x):
        return "Infinity" if x > 0 else "-Infinity"
    return x


def linspace(first, last, n):
    return [float(x) for x in np.linspace(first, last, n + 1)]


def outer(a):
    """numpy's _get_outer_edges."""
    lo, hi = (0.0, 1.0) if a.size == 0 else (float(a.min()), float(a.max()))
    if lo == hi:
        lo, hi = lo - 0.5, hi + 0.5
    return lo, hi


def clamp_warning(n):
    return {"code": "W022", "path": "bins", "message": f"{n} bins requested, clamped to {MAX_BINS}"}


def hist(a, edges):
    counts, out = np.histogram(a, bins=np.array(edges, dtype=np.float64))
    return [float(e) for e in out], [int(c) for c in counts]


def run(a, bins):
    """Returns (edges, counts, warnings) for the finite values `a` under `bins`."""
    if bins is not None and "thresholds" in bins:
        t = bins["thresholds"]
        edges, counts = hist(a, t)
        out = int(np.sum((a < t[0]) | (a > t[-1])))
        warnings = []
        if out:
            warnings.append(
                {
                    "code": "W021",
                    "path": "bins.thresholds",
                    "message": f"{out} values outside the thresholds dropped",
                }
            )
        return edges, counts, warnings

    if bins is not None and "width" in bins:
        w = bins["width"]
        if a.size == 0:
            anchor, n = 0.0, 1.0
        else:
            anchor = math.floor(float(a.min()) / w) * w
            n = float(max(1, math.ceil((float(a.max()) - anchor) / w)))
        if n > MAX_BINS:
            e, c = hist(a, linspace(anchor, anchor + n * w, MAX_BINS))
            return e, c, [clamp_warning(int(n))]
        e, c = hist(a, [anchor + k * w for k in range(int(n) + 1)])
        return e, c, []

    # Count and rules.
    first, last = outer(a)
    if bins is not None and "count" in bins:
        n = bins["count"]
        rule, fallback = None, False
    else:
        rule = bins["method"] if bins is not None else "freedman-diaconis"
        if a.size == 0:
            return [0.0, 1.0], [0], []
        fallback = False
        if rule == "freedman-diaconis":
            q75, q25 = np.percentile(a, [75, 25])
            if q75 - q25 == 0:
                rule, fallback = "sturges", True
        n = len(np.histogram_bin_edges(a, bins=NUMPY_RULE[rule])) - 1
    if n > MAX_BINS:
        e, c = hist(a, linspace(first, last, MAX_BINS))
        return e, c, [clamp_warning(n)]
    if rule is None:
        counts, out = np.histogram(a, bins=n)
        return [float(x) for x in out], [int(c) for c in counts], []
    if fallback:
        # Freedman-Diaconis with IQR 0 uses Sturges; explicit edges, so numpy uses searchsorted.
        e, c = hist(a, np.histogram_bin_edges(a, bins="sturges"))
        return e, c, []
    counts, out = np.histogram(a, bins=NUMPY_RULE[rule])
    return [float(x) for x in out], [int(c) for c in counts], []


def case_specs(a):
    lo, hi = (float(a.min()), float(a.max())) if a.size else (0.0, 1.0)
    s = hi - lo
    t_hi = hi if s != 0 else lo + 1
    ts = t_hi - lo
    thresholds = [float(x) for x in np.linspace(lo - ts / 10, t_hi - ts / 10, 6)]
    width = (s if s != 0 else 1.0) / 7
    return [
        ("default", None),
        ("count-10", {"count": 10}),
        ("count-1", {"count": 1}),
        ("sturges", {"method": "sturges"}),
        ("scott", {"method": "scott"}),
        ("freedman-diaconis", {"method": "freedman-diaconis"}),
        ("thresholds", {"thresholds": thresholds}),
        ("width", {"width": width}),
    ]


def build(name, values):
    finite = [v for v in values if math.isfinite(v)]
    dropped = len(values) - len(finite)
    a = np.array(finite, dtype=np.float64)
    specs = case_specs(a)
    if name == "normal":
        # Exercise the 1000-bin clamp (P18).
        specs += [("count-5000", {"count": 5000}), ("width-tiny", {"width": 1e-5})]
    cases = []
    for cname, bins in specs:
        warnings = []
        if dropped:
            warnings.append(
                {
                    "code": "W020",
                    "path": "data.values",
                    "message": f"{dropped} non-finite values dropped",
                }
            )
        edges, counts, more = run(a, bins)
        cases.append(
            {
                "name": cname,
                "bins": bins,
                "edges": edges,
                "counts": counts,
                "total": sum(counts),
                "warnings": warnings + more,
            }
        )
    return {
        "name": name,
        "numpy_version": np.__version__,
        "values": [jnum(v) for v in values],
        "cases": cases,
    }


def main():
    check_golden()
    for name, values in datasets().items():
        (HERE / f"{name}.json").write_text(json.dumps(build(name, values), indent=1) + "\n")
        print("wrote", name)


if __name__ == "__main__":
    main()
