// Joins and round caps, one instance per vertex, drawn as a triangle list of 24 triangles.
//   round:        a 24-gon of radius width / 2 around the vertex.
//   bevel, miter: triangles (c1, v, tip) and (v, tip, c2), where c1 and c2 are the outer corners
//                 of the two segments' quads and tip is their midpoint (bevel) or the miter
//                 point (miter); the other 22 triangles are degenerate.
// A join whose vertex lies in a dash gap is clipped away.
// Instance: vx, vy, in.x, in.y | out.x, out.y, width, dist | straight RGBA8 | kind | dash.
// Compiled after common.wgsl.

const SIDES: u32 = 24u;
const TAU: f32 = 6.28318530718;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    @location(0) @interpolate(flat) color: vec4<f32>,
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
    let v = vd.xy;
    let d_in = vd.zw;
    let d_out = od.xy;
    let r = od.z * 0.5;
    let tri = vi / 3u;
    let corner = vi % 3u;
    var p = v;
    if (kind == 0u) {
        if (corner != 0u) {
            let a = f32(tri + corner - 1u) * (TAU / f32(SIDES));
            p = v + r * vec2<f32>(cos(a), sin(a));
        }
    } else {
        let n_in = vec2<f32>(-d_in.y, d_in.x);
        let n_out = vec2<f32>(-d_out.y, d_out.x);
        // The outer side is opposite to the way the path turns.
        let turn = d_in.x * d_out.y - d_in.y * d_out.x;
        let s = select(1.0, -1.0, turn > 0.0);
        let c1 = v + (s * r) * n_in;
        let c2 = v + (s * r) * n_out;
        var tip = (c1 + c2) * 0.5;
        if (kind == 2u) {
            tip = v + (s * r) * (n_in + n_out) / (1.0 + dot(n_in, n_out));
        }
        if (tri == 0u) {
            if (corner == 0u) {
                p = c1;
            } else if (corner == 2u) {
                p = tip;
            }
        } else if (tri == 1u) {
            if (corner == 1u) {
                p = tip;
            } else if (corner == 2u) {
                p = c2;
            }
        }
    }
    var out: VsOut;
    out.pos = to_ndc(p);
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
