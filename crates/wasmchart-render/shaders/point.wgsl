// Circles: one quad per instance, the circle is a signed distance in the fragment shader.
// Instance: x, y, radius, stroke_width (CSS px), straight RGBA8 fill and stroke.
// The quad has side 2 * (radius + stroke_width / 2) + 1 CSS px. Inside the radius the fragment is
// the fill, the band |d - radius| <= stroke_width / 2 is the stroke, everything else is discarded.
// Edge smoothing comes from the 4x MSAA of the pass.

struct Globals {
    viewport_css: vec2<f32>,
    dpr: f32,
    // 1.0 when the surface format is *Srgb: colours are linearised before output.
    linearize: f32,
}
@group(0) @binding(0) var<uniform> g: Globals;

struct VsOut {
    @builtin(position) pos: vec4<f32>,
    // Offset from the centre in CSS px.
    @location(0) local: vec2<f32>,
    @location(1) @interpolate(flat) shape: vec2<f32>,
    @location(2) @interpolate(flat) fill: vec4<f32>,
    @location(3) @interpolate(flat) stroke: vec4<f32>,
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
    @location(0) geom: vec4<f32>,
    @location(1) fill: vec4<f32>,
    @location(2) stroke: vec4<f32>,
) -> VsOut {
    let corner = vec2<f32>(f32(vi & 1u), f32(vi >> 1u)) * 2.0 - vec2<f32>(1.0, 1.0);
    let half_side = geom.z + geom.w * 0.5 + 0.5;
    let local = corner * half_side;
    var out: VsOut;
    out.pos = to_ndc(geom.xy + local);
    out.local = local;
    out.shape = geom.zw;
    out.fill = fill;
    out.stroke = stroke;
    return out;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
    let radius = in.shape.x;
    let half_stroke = in.shape.y * 0.5;
    let d = length(in.local);
    if (d > radius + half_stroke) {
        discard;
    }
    // With no stroke the stroke colour is the fill colour, so the edge pixel still matches.
    var c = in.fill;
    if (d >= radius - half_stroke) {
        c = in.stroke;
    }
    var rgb = c.rgb;
    if (g.linearize > 0.5) {
        rgb = srgb_to_linear(rgb);
    }
    return vec4<f32>(rgb * c.a, c.a);
}
