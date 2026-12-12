//! Canvas2D renderer. For now it only clears.

use wasmchart_core::scene::Color;
use web_sys::CanvasRenderingContext2d;

/// The CSS colour string for `color`, e.g. `rgba(255,255,255,1)`. Alpha is `a / 255`
/// to three decimals, formatted with integers only: float formatting would add ~13 KB
/// gzip to `canvas.wasm`.
pub fn css_rgba(color: Color) -> String {
    let milli = (u32::from(color.a) * 1000 + 127) / 255;
    let alpha = match milli {
        1000 => "1".to_string(),
        0 => "0".to_string(),
        m => format!("0.{m:03}").trim_end_matches('0').to_string(),
    };
    format!("rgba({},{},{},{alpha})", color.r, color.g, color.b)
}

/// Fills `0, 0, width, height` with `color`.
pub fn clear(ctx: &CanvasRenderingContext2d, width: u32, height: u32, color: Color) {
    ctx.set_fill_style_str(&css_rgba(color));
    ctx.fill_rect(0.0, 0.0, f64::from(width), f64::from(height));
}

#[cfg(test)]
mod tests {
    use super::css_rgba;
    use wasmchart_core::scene::Color;
    use wasmchart_core::theme::Theme;

    #[test]
    fn light_background_css() {
        assert_eq!(css_rgba(Theme::light().background), "rgba(255,255,255,1)");
    }

    #[test]
    fn partial_alpha() {
        let c = |a| {
            css_rgba(Color {
                r: 1,
                g: 2,
                b: 3,
                a,
            })
        };
        assert_eq!(c(0), "rgba(1,2,3,0)");
        assert_eq!(c(128), "rgba(1,2,3,0.502)");
        assert_eq!(c(51), "rgba(1,2,3,0.2)");
    }
}
