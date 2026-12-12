//! Deterministic native text widths from Adobe Core 14 metrics.

use super::TextMeasure;
use crate::scene::Font;

// Source: the Adobe Core 14 AFM files `Helvetica.afm` and `Helvetica-Bold.afm`
// (Copyright Adobe Systems Incorporated; redistributable with this notice, under the terms in the
// AFM file headers). Advance widths (`WX`, 1/1000 em) of the ASCII range U+0020..=U+007E,
// hand-transcribed. U+0027 and U+0060 use the quotesingle and grave glyphs (WinAnsi/ASCII
// reading) rather than quoteright and quoteleft of Adobe StandardEncoding.

/// Helvetica advances for U+0020..=U+007E.
const HELVETICA: [u16; 95] = [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
    556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667,
    611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
    667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500,
    222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584,
];

/// Helvetica-Bold advances for U+0020..=U+007E.
const HELVETICA_BOLD: [u16; 95] = [
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556,
    556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667,
    611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667,
    667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556,
    278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

/// Advance, in 1/1000 em, of any character outside U+0020..=U+007E.
const FALLBACK: u16 = 556;

/// Weight at and above which the bold table is used.
const BOLD_FROM: u16 = 600;

/// Native, deterministic measurer for tests and SVG snapshots.
///
/// Per-character advances of Helvetica (weight below 600) or Helvetica-Bold (600 and above)
/// from the Adobe Core 14 AFM metrics, ignoring `font.family`. Italic uses the upright table.
/// Any character outside ASCII 32..=126 advances 556/1000 em. There is no kerning.
#[derive(Debug, Clone, Copy, Default)]
pub struct FixedMetrics;

impl TextMeasure for FixedMetrics {
    fn width(&self, text: &str, font: &Font) -> f32 {
        if !font.size.is_finite() || font.size <= 0.0 {
            return 0.0;
        }
        let table = if font.weight >= BOLD_FROM {
            &HELVETICA_BOLD
        } else {
            &HELVETICA
        };
        let sum: u32 = text
            .chars()
            .map(|c| match c {
                ' '..='~' => u32::from(table[c as usize - 32]),
                _ => u32::from(FALLBACK),
            })
            .sum();
        (sum as f32) / 1000.0 * font.size
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn font(size: f32, weight: u16, italic: bool) -> Font {
        Font {
            family: "anything".into(),
            size,
            weight,
            italic,
        }
    }

    fn close(a: f32, b: f32) -> bool {
        (a - b).abs() < 1e-4
    }

    #[test]
    fn hello_regular() {
        let w = FixedMetrics.width("Hello", &font(12.0, 400, false));
        assert!(close(w, 27.336), "{w}");
    }

    #[test]
    fn bold_table_from_weight_600() {
        let b = FixedMetrics.width("Hello", &font(12.0, 600, false));
        // H722 e556 l278 l278 o611
        assert!(
            close(b, (722 + 556 + 278 + 278 + 611) as f32 / 1000.0 * 12.0),
            "{b}"
        );
        let r = FixedMetrics.width("Hello", &font(12.0, 599, false));
        assert!(close(r, 27.336));
    }

    #[test]
    fn italic_uses_upright_table() {
        let u = FixedMetrics.width("Hello", &font(12.0, 400, false));
        let i = FixedMetrics.width("Hello", &font(12.0, 400, true));
        assert_eq!(u, i);
    }

    #[test]
    fn non_ascii_is_556() {
        let f = font(10.0, 400, false);
        assert!(close(FixedMetrics.width("\u{2212}", &f), 5.56));
        assert!(close(FixedMetrics.width("数据", &f), 11.12));
        assert!(close(FixedMetrics.width("\u{1F600}", &f), 5.56));
        assert!(close(FixedMetrics.width("\t", &f), 5.56));
        assert!(close(FixedMetrics.width("\u{7F}", &f), 5.56));
    }

    #[test]
    fn empty_and_degenerate_sizes_are_zero() {
        assert_eq!(FixedMetrics.width("", &font(12.0, 400, false)), 0.0);
        assert_eq!(FixedMetrics.width("abc", &font(0.0, 400, false)), 0.0);
        assert_eq!(FixedMetrics.width("abc", &font(-3.0, 400, false)), 0.0);
        assert_eq!(FixedMetrics.width("abc", &font(f32::NAN, 400, false)), 0.0);
        assert_eq!(
            FixedMetrics.width("abc", &font(f32::INFINITY, 400, false)),
            0.0
        );
    }

    #[test]
    fn family_is_ignored() {
        let mut f = font(12.0, 400, false);
        let a = FixedMetrics.width("Jan 2026", &f);
        f.family = "serif".into();
        assert_eq!(a, FixedMetrics.width("Jan 2026", &f));
    }

    #[test]
    fn spot_checks_against_the_afm() {
        // Spot values read straight from the AFM files.
        assert_eq!(HELVETICA[0], 278); // space
        assert_eq!(HELVETICA['W' as usize - 32], 944);
        assert_eq!(HELVETICA['@' as usize - 32], 1015);
        assert_eq!(HELVETICA['~' as usize - 32], 584);
        assert_eq!(HELVETICA_BOLD['@' as usize - 32], 975);
        assert_eq!(HELVETICA_BOLD['m' as usize - 32], 889);
        assert_eq!(HELVETICA_BOLD['~' as usize - 32], 584);
        for d in '0'..='9' {
            assert_eq!(HELVETICA[d as usize - 32], 556);
            assert_eq!(HELVETICA_BOLD[d as usize - 32], 556);
        }
    }
}
