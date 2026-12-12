// Stroked segments: a quad of `width` CSS px from a to b per instance, optionally reaching
// width / 2 past either end (square caps), discarded where its dash pattern has a gap.
// Instance: ax, ay, bx, by, width (CSS px), straight RGBA8, dist_start (CSS px along the path
// at a), flags (1: extend past a, 2: extend past b) and the dash table index.
// Compiled after common.wgsl.

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) @interpolate(flat) color: vec4<f32>,
    @location(1) dist: f32,
    @location(2) @interpolate(flat) dash: u32,
}

@vertex
fn vs_main(
    @builtin(vertex_index) vi: u32,
    @location(0) ab: vec4<f32>,
    @location(1) width: f32,
    @location(2) color: vec4<f32>,
    @location(3) dist_start: f32,
    @location(4) flags: u32,
    @location(5) dash: u32,
) -> VsOut {
    // t: 0 at a, 1 at b. side: -0.5 or +0.5 of the width, perpendicular to the segment.
    let t = f32(vi & 1u);
    let side = f32(vi >> 1u) - 0.5;
    let d = ab.zw - ab.xy;
    let len = length(d);
    // A zero-length segment has no direction (the CPU drops them anyway).
    let dir = select(vec2<f32>(1.0, 0.0), d / max(len, 1e-20), len > 0.0);
    let normal = vec2<f32>(-dir.y, dir.x);
    let half_w = width * 0.5;
    let ext_a = select(0.0, half_w, (flags & 1u) != 0u);
    let ext_b = select(0.0, half_w, (flags & 2u) != 0u);
    // mix() returns the endpoint exactly at t = 0 and 1, which keeps snapped lines on the pixel grid.
    let along = mix(-ext_a, len + ext_b, t);
    let p = mix(ab.xy, ab.zw, t) + dir * mix(-ext_a, ext_b, t) + normal * (side * width);
    var out: VsOut;
    out.pos = to_ndc(p);
    out.color = color;
    out.dist = dist_start + along;
    out.dash = dash;
    return out;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
    if (!in_dash(in.dash, in.dist)) {
        discard;
    }
    return output_color(in.color);
}
