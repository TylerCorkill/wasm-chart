// Stroked segments: a butt-capped quad of `width` CSS px from a to b per instance.
// Instance: ax, ay, bx, by, width (CSS px) and straight RGBA8.

struct Globals {
    viewport_css: vec2<f32>,
    dpr: f32,
    // 1.0 when the surface format is *Srgb: colours are linearised before output.
    linearize: f32,
}
@group(0) @binding(0) var<uniform> g: Globals;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) @interpolate(flat) color: vec4<f32>,
}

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

@vertex
fn vs_main(
    @builtin(vertex_index) vi: u32,
    @location(0) ab: vec4<f32>,
    @location(1) width: f32,
    @location(2) color: vec4<f32>,
) -> VsOut {
    // t: 0 at a, 1 at b. side: -0.5 or +0.5 of the width, perpendicular to the segment.
    let t = f32(vi & 1u);
    let side = f32(vi >> 1u) - 0.5;
    let d = ab.zw - ab.xy;
    let len = length(d);
    // A zero-length segment has no direction; it also has no length, so it draws nothing.
    let dir = select(vec2<f32>(1.0, 0.0), d / max(len, 1e-20), len > 0.0);
    let normal = vec2<f32>(-dir.y, dir.x);
    let p = mix(ab.xy, ab.zw, t) + normal * (side * width);
    var out: VsOut;
    out.pos = to_ndc(p);
    out.color = color;
    return out;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
    var rgb = in.color.rgb;
    if (g.linearize > 0.5) {
        rgb = srgb_to_linear(rgb);
    }
    return vec4<f32>(rgb * in.color.a, in.color.a);
}
