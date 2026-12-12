//! `en-US` number formatting for tick labels, fixed in Rust (P1).
//!
//! Fixed decimals from the tick step (d3 `precisionFixed`) with trailing zeros
//! trimmed (d3 `~f`), thousands separators from 10,000, a typographic minus
//! (U+2212), and exponent notation only for |value| >= 1e21 or a step < 1e-6.

const MINUS: char = '\u{2212}';
const EXP_STEP_BELOW: f64 = 1e-6;
const EXP_VALUE_FROM: f64 = 1e21;
const GROUP_FROM: f64 = 10_000.0;

/// Format tick `values` that are multiples of `step`, one label per value.
///
/// Precision is `max(0, -floor(log10(step)))` decimals with trailing zeros
/// trimmed, so `0.50` at step `0.1` is `0.5` and `1.0` at step `0.5` is `1`.
pub fn format_ticks(values: &[f64], step: f64) -> Vec<String> {
    values.iter().map(|&v| format_one(v, step)).collect()
}

/// Decimal exponent of a finite non-zero number, from its shortest `{:e}` form.
fn exp10(v: f64) -> i32 {
    let s = format!("{:e}", v.abs());
    s.rsplit('e')
        .next()
        .and_then(|e| e.parse().ok())
        .unwrap_or(0)
}

/// Number of digits after the point in the shortest `{:e}` mantissa.
fn mantissa_decimals(v: f64) -> usize {
    let s = format!("{:e}", v.abs());
    let mantissa = s.split('e').next().unwrap_or("");
    mantissa.split('.').nth(1).map_or(0, str::len)
}

fn with_sign(negative: bool, body: String) -> String {
    if negative {
        format!("{MINUS}{body}")
    } else {
        body
    }
}

/// Insert `,` every three digits in the integer part of a plain decimal string.
fn group(s: &str) -> String {
    let (int, frac) = match s.split_once('.') {
        Some((i, f)) => (i, Some(f)),
        None => (s, None),
    };
    let mut out = String::with_capacity(s.len() + int.len() / 3);
    for (i, c) in int.chars().enumerate() {
        if i > 0 && (int.len() - i) % 3 == 0 {
            out.push(',');
        }
        out.push(c);
    }
    if let Some(f) = frac {
        out.push('.');
        out.push_str(f);
    }
    out
}

fn trim_zeros(s: &str) -> &str {
    if s.contains('.') {
        s.trim_end_matches('0').trim_end_matches('.')
    } else {
        s
    }
}

/// Exponent form `m e x`: `decimals` mantissa digits (capped at the shortest
/// representation), trailing zeros trimmed, U+2212 in negative exponents.
fn exponent_form(v: f64, decimals: usize) -> String {
    let d = decimals.min(mantissa_decimals(v));
    let s = format!("{:.*e}", d, v.abs());
    let (mantissa, exp) = s.split_once('e').unwrap_or((&s, "0"));
    let exp = exp.replace('-', &MINUS.to_string());
    with_sign(v < 0.0, format!("{}e{exp}", trim_zeros(mantissa)))
}

fn format_one(v: f64, step: f64) -> String {
    format_with(v, step, 0)
}

/// A value for a tooltip: `step` is the axis tick step; up to two decimals more than a tick
/// label has are kept, trailing zeros trimmed. Without a usable step the shortest form.
pub(crate) fn format_value(v: f64, step: Option<f64>) -> String {
    match step {
        Some(s) if s.is_finite() && s > 0.0 && v.is_finite() => format_with(v, s, 2),
        _ => format_shortest(v),
    }
}

fn format_with(v: f64, step: f64, extra: usize) -> String {
    if v == 0.0 || !v.is_finite() {
        return if v.is_nan() || v.is_infinite() {
            format!("{v}")
        } else {
            "0".to_string()
        };
    }
    let step_ok = step.is_finite() && step > 0.0;
    if (step_ok && step < EXP_STEP_BELOW) || v.abs() >= EXP_VALUE_FROM {
        let v_exp = exp10(v);
        let needed = if step_ok {
            (v_exp - exp10(step)).max(0) as usize + extra
        } else {
            usize::MAX
        };
        return exponent_form(v, needed);
    }
    let p = if step_ok {
        (-exp10(step)).max(0) as usize + extra
    } else {
        0
    };
    let s = format!("{:.*}", p, v.abs());
    let s = trim_zeros(&s);
    if s == "0" {
        return "0".to_string(); // rounds to zero: no minus sign
    }
    let body = if v.abs() >= GROUP_FROM {
        group(s)
    } else {
        s.to_string()
    };
    with_sign(v < 0.0, body)
}

/// A single value in its shortest decimal form, with the usual comma and
/// exponent rules (used for degenerate domains, which have no step).
pub(crate) fn format_shortest(v: f64) -> String {
    if v == 0.0 {
        return "0".to_string();
    }
    if !v.is_finite() {
        return format!("{v}");
    }
    let a = v.abs();
    if !(EXP_STEP_BELOW..EXP_VALUE_FROM).contains(&a) {
        return exponent_form(v, usize::MAX);
    }
    let s = format!("{a}");
    let body = if a >= GROUP_FROM { group(&s) } else { s };
    with_sign(v < 0.0, body)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn one(v: f64, step: f64) -> String {
        format_ticks(&[v], step).remove(0)
    }

    #[test]
    fn grouping_starts_at_ten_thousand() {
        assert_eq!(one(9500.0, 500.0), "9500");
        assert_eq!(one(10000.0, 1000.0), "10,000");
        assert_eq!(one(12500.0, 500.0), "12,500");
        assert_eq!(one(1_000_000.0, 1000.0), "1,000,000");
        assert_eq!(one(-12500.0, 500.0), "\u{2212}12,500");
        assert_eq!(one(-9500.0, 500.0), "\u{2212}9500");
    }

    #[test]
    fn trims_trailing_zeros_per_label() {
        assert_eq!(one(0.50, 0.1), "0.5");
        assert_eq!(one(1.0, 0.5), "1");
        assert_eq!(
            format_ticks(&[0.0, 0.5, 1.0, 1.5], 0.5),
            vec!["0", "0.5", "1", "1.5"]
        );
        assert_eq!(one(-12.5, 0.5), "\u{2212}12.5");
    }

    #[test]
    fn negative_zero_and_rounding_to_zero_print_zero() {
        assert_eq!(one(-0.0, 0.1), "0");
        assert_eq!(one(-0.0000001, 0.01), "0");
    }

    #[test]
    fn exponent_notation() {
        assert_eq!(one(1e-7, 1e-7), "1e\u{2212}7");
        assert_eq!(one(2.5e21, 5e20), "2.5e21");
        assert_eq!(one(1.2e-12, 2e-13), "1.2e\u{2212}12");
        assert_eq!(one(1e-12, 2e-13), "1e\u{2212}12");
        assert_eq!(one(1.0, 1e-7), "1e0");
        assert_eq!(one(0.0, 1e-7), "0");
        assert_eq!(one(-2e-7, 1e-7), "\u{2212}2e\u{2212}7");
        assert_eq!(one(1e30, 1.0), "1e30");
    }

    #[test]
    fn shortest_form() {
        assert_eq!(format_shortest(5.0), "5");
        assert_eq!(format_shortest(0.123), "0.123");
        assert_eq!(format_shortest(-12345.5), "\u{2212}12,345.5");
        assert_eq!(format_shortest(1e-9), "1e\u{2212}9");
        assert_eq!(format_shortest(0.0), "0");
    }
}
