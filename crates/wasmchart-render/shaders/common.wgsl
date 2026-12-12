// Shared by segment.wgsl and join.wgsl, which are compiled with this file prepended.

struct Globals {
    viewport_css: vec2<f32>,
    dpr: f32,
    // 1.0 when the surface format is *Srgb: colours are linearised before output.
    linearize: f32,
}
@group(0) @binding(0) var<uniform> g: Globals;

// One dash pattern: `pattern` holds dash, gap[, dash, gap] in CSS px; `info` is
// (offset, sum of the pattern, entries (2 or 4), unused).
struct DashEntry {
    pattern: vec4<f32>,
    info: vec4<f32>,
}
struct DashTable {
    entries: array<DashEntry, 64>,
}
@group(1) @binding(0) var<uniform> dashes: DashTable;

// Dash index of a solid stroke.
const DASH_SOLID: u32 = 0xffffffffu;

fn to_ndc(css: vec2<f32>) -> vec4<f32> {
    let device = css * g.dpr;
    let size = g.viewport_css * g.dpr;
    let n = device / size * 2.0 - vec2<f32>(1.0, 1.0);
    return vec4<f32>(n.x, -n.y, 0.0, 1.0);
}

fn srgb_to_linear(c: vec3<f32>) -> vec3<f32> {
    let lo = c / 12.92;
    let hi = pow((c + vec3<f32>(0.055)) / 1.055, vec3<f32>(2.4));
    return select(hi, lo, c <= vec3<f32>(0.04045));
}

// Whether distance `d` (CSS px along the path) lies in a dash of pattern `index`.
fn in_dash(index: u32, d: f32) -> bool {
    if (index == DASH_SOLID) {
        return true;
    }
    let e = dashes.entries[min(index, 63u)];
    let total = e.info.y;
    let x = d + e.info.x;
    let p = x - total * floor(x / total);
    if (p < e.pattern.x) {
        return true;
    }
    if (p < e.pattern.x + e.pattern.y) {
        return false;
    }
    if (e.info.z > 2.5) {
        return p < e.pattern.x + e.pattern.y + e.pattern.z;
    }
    return true;
}

fn output_color(c: vec4<f32>) -> vec4<f32> {
    var rgb = c.rgb;
    if (g.linearize > 0.5) {
        rgb = srgb_to_linear(rgb);
    }
    return vec4<f32>(rgb * c.a, c.a);
}

// A straight RGBA8 word (r in the low byte) as 0..1 floats. (unpack4x8unorm is not available on WebGL2.)
fn unpack_rgba(c: u32) -> vec4<f32> {
    return vec4<f32>(
        f32(c & 255u),
        f32((c >> 8u) & 255u),
        f32((c >> 16u) & 255u),
        f32(c >> 24u),
    ) / 255.0;
}
