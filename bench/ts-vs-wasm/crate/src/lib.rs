//! WART-1 benchmark kernels. Same algorithms as `bench/ts-vs-wasm/src/kernels.ts`.
//!
//! Inputs are copied by JS into buffers from [`alloc_f64`]; addresses cross the boundary as
//! plain numbers. Results live in a module buffer until [`free_result`].

use std::cell::RefCell;
use wasm_bindgen::prelude::*;

/// Number of histogram bins.
pub const BINS: usize = 50;

thread_local! {
    static BIN_RESULT: RefCell<Vec<u32>> = const { RefCell::new(Vec::new()) };
    static GEOM_RESULT: RefCell<Vec<f32>> = const { RefCell::new(Vec::new()) };
}

/// Counts finite values into 50 equal-width bins over [min, max]; bins are half-open
/// `[a, b)`, the last one closed. A zero range puts every value in bin 0.
pub fn bin_counts(values: &[f64]) -> [u32; BINS] {
    let mut min = f64::INFINITY;
    let mut max = f64::NEG_INFINITY;
    for &v in values {
        if v.is_finite() {
            if v < min {
                min = v;
            }
            if v > max {
                max = v;
            }
        }
    }
    let mut counts = [0u32; BINS];
    let span = max - min;
    for &v in values {
        if !v.is_finite() {
            continue;
        }
        let i = if span > 0.0 {
            (((v - min) / span) * BINS as f64) as usize
        } else {
            0
        };
        counts[i.min(BINS - 1)] += 1;
    }
    counts
}

fn extent(values: &[f64]) -> (f64, f64) {
    let mut lo = f64::INFINITY;
    let mut hi = f64::NEG_INFINITY;
    for &v in values {
        if v < lo {
            lo = v;
        }
        if v > hi {
            hi = v;
        }
    }
    (lo, hi)
}

/// Maps points through x: [xmin, xmax] → [0, 1000] and y: [ymin, ymax] → [500, 0], writing
/// interleaved `[x0, y0, x1, y1, …]`. A zero range maps to the range start (x 0, y 500).
pub fn line_geometry(x: &[f64], y: &[f64], out: &mut [f32]) {
    let (x0, x1) = extent(x);
    let (y0, y1) = extent(y);
    let xs = x1 - x0;
    let ys = y1 - y0;
    for i in 0..x.len() {
        let px = if xs > 0.0 {
            (x[i] - x0) / xs * 1000.0
        } else {
            0.0
        };
        let py = if ys > 0.0 {
            500.0 - (y[i] - y0) / ys * 500.0
        } else {
            500.0
        };
        out[2 * i] = px as f32;
        out[2 * i + 1] = py as f32;
    }
}

/// Allocates room for `len` f64 values and returns its address in wasm memory.
#[wasm_bindgen]
pub fn alloc_f64(len: usize) -> usize {
    let mut v = Vec::<f64>::with_capacity(len);
    let ptr = v.as_mut_ptr();
    std::mem::forget(v);
    ptr as usize
}

/// Frees a buffer from [`alloc_f64`].
#[wasm_bindgen]
pub fn free_f64(ptr: usize, len: usize) {
    // SAFETY: `ptr`/`len` come from `alloc_f64(len)` and are freed once.
    drop(unsafe { Vec::from_raw_parts(ptr as *mut f64, 0, len) });
}

/// # Safety contract
/// `ptr` must come from `alloc_f64(len)` with all `len` values written.
fn input(ptr: usize, len: usize) -> &'static [f64] {
    // SAFETY: see the contract above; JS fills the buffer before calling a kernel.
    unsafe { std::slice::from_raw_parts(ptr as *const f64, len) }
}

/// Histogram kernel; returns the address of 50 u32 counts.
#[wasm_bindgen]
pub fn bin(ptr: usize, len: usize) -> usize {
    let counts = bin_counts(input(ptr, len));
    BIN_RESULT.with(|r| {
        let mut r = r.borrow_mut();
        r.clear();
        r.extend_from_slice(&counts);
        r.as_ptr() as usize
    })
}

/// Line kernel; returns the address of `2 * len` f32 values.
#[wasm_bindgen]
pub fn geometry(x_ptr: usize, y_ptr: usize, len: usize) -> usize {
    let (x, y) = (input(x_ptr, len), input(y_ptr, len));
    GEOM_RESULT.with(|r| {
        let mut r = r.borrow_mut();
        r.clear();
        r.resize(2 * len, 0.0);
        line_geometry(x, y, &mut r);
        r.as_ptr() as usize
    })
}

/// Releases both result buffers.
#[wasm_bindgen]
pub fn free_result() {
    BIN_RESULT.with(|r| *r.borrow_mut() = Vec::new());
    GEOM_RESULT.with(|r| *r.borrow_mut() = Vec::new());
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bins_known_input() {
        let values = [
            0.0,
            3.0,
            13.0,
            32.0,
            63.0,
            64.0,
            20.0,
            f64::NAN,
            f64::INFINITY,
            7.0,
        ];
        let counts = bin_counts(&values);
        let mut expected = [0u32; BINS];
        for i in [0, 2, 5, 10, 15, 25] {
            expected[i] = 1;
        }
        expected[49] = 2; // 63 and 64 (= max, lands in the closed last bin)
        assert_eq!(counts, expected);
    }

    #[test]
    fn zero_range() {
        assert_eq!(bin_counts(&[5.0, 5.0])[0], 2);
        let mut out = [0f32; 4];
        line_geometry(&[1.0, 1.0], &[2.0, 2.0], &mut out);
        assert_eq!(out, [0.0, 500.0, 0.0, 500.0]);
    }
}
