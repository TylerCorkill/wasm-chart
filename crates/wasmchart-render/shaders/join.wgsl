// Joins and round caps, one instance per vertex, drawn as a triangle strip.
//   round:        a polygon of `sides` corners (radius width / 2 around the vertex) in zigzag
//                 order 0, n-1, 1, n-2, ...: `sides` vertices, n-2 triangles. A vertex past
//                 `sides` repeats the last one.
//   bevel, miter: the strip c1, v, tip, c2 gives the triangles (c1, v, tip) and (v, tip, c2),
//                 where c1 and c2 are the outer corners of the two segments' quads and tip is
//                 their midpoint (bevel) or the miter point (miter); later vertices repeat c2.
// `kind` holds the join kind in its low byte and, for round, the sides above it (at least 3).
// A join whose vertex lies in a dash gap is clipped away.
// Instance: vx, vy, in.x, in.y | out.x, out.y, width, dist | straight RGBA8 | kind | dash.
// Entry points: vs_main/fs_main (any stroke), vs_solid/fs_solid (draws with no dashed instance).
// Compiled after common.wgsl.

const TAU: f32 = 6.28318530718;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) @interpolate(flat) color: vec4<f32>,
}

// Solid strokes: the colour packed in one word.
struct SolidOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) @interpolate(flat) color: u32,
}

// The vertex `vi` of the join, in CSS px.
fn join_point(
    vi: u32,
    vd: vec4<f32>,
    od: vec4<f32>,
    kind: u32,
) -> vec2<f32> {
    let v = vd.xy;
    let d_in = vd.zw;
    let d_out = od.xy;
    let r = od.z * 0.5;
    let join_kind = kind & 255u;
    var p = v;
    if (join_kind == 0u) {
        let sides = max(kind >> 8u, 3u);
        let j = min(vi, sides - 1u);
        // Zigzag over the polygon: even vertices count up from 0, odd ones down from the end.
        var k = j / 2u;
        if ((j & 1u) == 1u) {
            k = sides - 1u - j / 2u;
        }
        let a = f32(k) * (TAU / f32(sides));
        p = v + r * vec2<f32>(cos(a), sin(a));
    } else {
        let n_in = vec2<f32>(-d_in.y, d_in.x);
        let n_out = vec2<f32>(-d_out.y, d_out.x);
        // The outer side is opposite to the way the path turns.
        let turn = d_in.x * d_out.y - d_in.y * d_out.x;
        let s = select(1.0, -1.0, turn > 0.0);
        let c1 = v + (s * r) * n_in;
        let c2 = v + (s * r) * n_out;
        var tip = (c1 + c2) * 0.5;
        if (join_kind == 2u) {
            tip = v + (s * r) * (n_in + n_out) / (1.0 + dot(n_in, n_out));
        }
        let j = min(vi, 3u);
        if (j == 0u) {
            p = c1;
        } else if (j == 2u) {
            p = tip;
        } else if (j == 3u) {
            p = c2;
        }
    }
    return p;
}

@vertex
fn vs_main(
    @builtin(vertex_index) vi: u32,
    @location(0) vd: vec4<f32>,
    @location(1) od: vec4<f32>,
    @location(2) color: vec4<f32>,
    @location(3) kind: u32,
    @location(4) dash: u32,
) -> VsOut {
    var out: VsOut;
    out.pos = to_ndc(join_point(vi, vd, od, kind));
    if (!in_dash(dash, od.w)) {
        // Outside the clip volume: nothing is rasterised.
        out.pos = vec4<f32>(2.0, 2.0, 2.0, 1.0);
    }
    out.color = color;
    return out;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
    return output_color(in.color);
}

// Solid strokes (no dash in the draw): no dash table.
@vertex
fn vs_solid(
    @builtin(vertex_index) vi: u32,
    @location(0) vd: vec4<f32>,
    @location(1) od: vec4<f32>,
    @location(2) color: u32,
    @location(3) kind: u32,
    @location(4) dash: u32,
) -> SolidOut {
    var out: SolidOut;
    out.pos = to_ndc(join_point(vi, vd, od, kind));
    out.color = color;
    return out;
}

@fragment
fn fs_solid(in: SolidOut) -> @location(0) vec4<f32> {
    return output_color(unpack_rgba(in.color));
}
