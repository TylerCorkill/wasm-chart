//! Literal ports of d3-array's `tickSpec`, `ticks`, `tickStep` and d3-scale's linear `nice`.

/// `10^n`, exactly rounded (what d3 gets from parsing `"1e" + n`).
pub(crate) fn pow10(n: i32) -> f64 {
    format!("1e{n}").parse().unwrap_or(f64::NAN)
}

/// `10^x` for an integer-valued float, as d3's `pow10`.
pub(crate) fn pow10f(x: f64) -> f64 {
    if x.is_finite() {
        pow10(x as i32)
    } else if x < 0.0 {
        0.0
    } else {
        x
    }
}

/// JavaScript `Math.round`: ties go toward +Infinity.
pub(crate) fn js_round(x: f64) -> f64 {
    let f = x.floor();
    if x - f >= 0.5 { f + 1.0 } else { f }
}

fn tick_spec(start: f64, stop: f64, count: f64) -> (f64, f64, f64) {
    let step = (stop - start) / count.max(0.0);
    let power = step.log10().floor();
    let error = step
        / if power.is_finite() {
            pow10(power as i32)
        } else {
            10f64.powf(power)
        };
    let factor = if error >= 50f64.sqrt() {
        10.0
    } else if error >= 10f64.sqrt() {
        5.0
    } else if error >= 2f64.sqrt() {
        2.0
    } else {
        1.0
    };
    let (mut i1, mut i2, inc);
    if power < 0.0 {
        let scale = if power.is_finite() {
            pow10(-power as i32)
        } else {
            f64::INFINITY
        } / factor;
        i1 = js_round(start * scale);
        i2 = js_round(stop * scale);
        if i1 / scale < start {
            i1 += 1.0;
        }
        if i2 / scale > stop {
            i2 -= 1.0;
        }
        inc = -scale;
    } else {
        let size = if power.is_finite() {
            pow10(power as i32)
        } else {
            f64::INFINITY
        } * factor;
        i1 = js_round(start / size);
        i2 = js_round(stop / size);
        if i1 * size < start {
            i1 += 1.0;
        }
        if i2 * size > stop {
            i2 -= 1.0;
        }
        inc = size;
    }
    if i2 < i1 && (0.5..2.0).contains(&count) {
        return tick_spec(start, stop, count * 2.0);
    }
    (i1, i2, inc)
}

/// d3 `ticks(start, stop, count)`, ascending when `start <= stop`.
pub(crate) fn ticks(start: f64, stop: f64, count: f64) -> Vec<f64> {
    if count.is_nan() || count <= 0.0 {
        return Vec::new();
    }
    if start == stop {
        return vec![start];
    }
    let reverse = stop < start;
    let (i1, i2, inc) = if reverse {
        tick_spec(stop, start, count)
    } else {
        tick_spec(start, stop, count)
    };
    if i2.is_nan() || i1.is_nan() || i2 < i1 {
        return Vec::new();
    }
    let n = (i2 - i1 + 1.0) as usize;
    (0..n)
        .map(|i| {
            let i = i as f64;
            let k = if reverse { i2 - i } else { i1 + i };
            if inc < 0.0 { k / -inc } else { k * inc }
        })
        .collect()
}

/// d3 `tickIncrement` (negative means `1 / -inc` is the step).
pub(crate) fn tick_increment(start: f64, stop: f64, count: f64) -> f64 {
    tick_spec(start, stop, count).2
}

/// d3 `tickStep`: the step between ticks of `ticks(start, stop, count)`.
pub(crate) fn tick_step(start: f64, stop: f64, count: f64) -> f64 {
    let reverse = stop < start;
    let inc = if reverse {
        tick_increment(stop, start, count)
    } else {
        tick_increment(start, stop, count)
    };
    (if reverse { -1.0 } else { 1.0 }) * if inc < 0.0 { 1.0 / -inc } else { inc }
}

/// d3-scale's linear `nice` loop on an ascending `[start, stop]`.
/// `None` when d3 leaves the domain unchanged (no convergence, zero step).
pub(crate) fn nice_linear(mut start: f64, mut stop: f64, count: f64) -> Option<(f64, f64)> {
    let mut prestep: Option<f64> = None;
    for _ in 0..10 {
        let step = tick_increment(start, stop, count);
        if prestep == Some(step) {
            return Some((start, stop));
        } else if step > 0.0 {
            start = (start / step).floor() * step;
            stop = (stop / step).ceil() * step;
        } else if step < 0.0 {
            start = (start * step).ceil() / step;
            stop = (stop * step).floor() / step;
        } else {
            return None;
        }
        prestep = Some(step);
    }
    None
}
