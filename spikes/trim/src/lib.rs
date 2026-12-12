//! WART-6 spike: two exports shaped like the planned per-chart `*_build` functions, each
//! with its own code and data, so removing one with Binaryen gives a measurable size drop.

use serde::Deserialize;
use wasm_bindgen::prelude::*;

/// Stands in for the chart handle the real `*_build` exports fill in.
#[wasm_bindgen]
#[derive(Default)]
pub struct Handle {
    result: f64,
}

#[wasm_bindgen]
impl Handle {
    #[wasm_bindgen(constructor)]
    pub fn new() -> Handle {
        Handle::default()
    }

    /// The value the last `*_build` call stored.
    pub fn result(&self) -> f64 {
        self.result
    }
}

#[derive(Deserialize)]
struct Spec {
    n: u32,
}

fn read_spec(spec: JsValue) -> Result<Spec, JsError> {
    serde_wasm_bindgen::from_value(spec).map_err(|e| JsError::new(&format!("bad spec: {e}")))
}

/// 512 × 8 bytes = 4 KB table for `dummy_a`, built at compile time.
const TABLE_A: [u64; 512] = {
    let mut t = [0u64; 512];
    let mut i = 0;
    while i < 512 {
        t[i] = (i as u64).wrapping_mul(0x9E37_79B9_7F4A_7C15) ^ 0xA5A5;
        i += 1;
    }
    t
};

/// A different 4 KB table for `dummy_b`.
const TABLE_B: [u32; 1024] = {
    let mut t = [0u32; 1024];
    let mut i = 0;
    let mut x: u32 = 0x1234_5678;
    while i < 1024 {
        x ^= x << 13;
        x ^= x >> 17;
        x ^= x << 5;
        t[i] = x;
        i += 1;
    }
    t
};

/// Sums `TABLE_A` over a window chosen by `n`, mixing in floating-point work.
fn dummy_a(n: u32) -> f64 {
    let start = (n as usize) % TABLE_A.len();
    let mut acc = 0.0f64;
    for k in 0..64 {
        let v = TABLE_A[(start + k * 7) % TABLE_A.len()];
        acc += ((v >> 11) as f64).sqrt() * (k as f64 + 1.0).ln();
    }
    acc.floor()
}

/// Sorts a slice of `TABLE_B` chosen by `n` and returns a checksum of the sorted order.
fn dummy_b(n: u32) -> f64 {
    let start = (n as usize) % TABLE_B.len();
    let mut v: Vec<u32> = (0..256)
        .map(|k| TABLE_B[(start + k * 3) % TABLE_B.len()])
        .collect();
    v.sort_unstable();
    v.dedup();
    let mut sum: u64 = 0;
    for (i, x) in v.iter().enumerate() {
        sum = sum.wrapping_add(u64::from(*x).wrapping_mul(i as u64 + 1));
    }
    (sum % 1_000_000_007) as f64
}

/// Per-chart build export A (kept by the trim).
#[wasm_bindgen]
pub fn dummy_a_build(h: &mut Handle, spec: JsValue) -> Result<(), JsError> {
    h.result = dummy_a(read_spec(spec)?.n);
    Ok(())
}

/// Per-chart build export B (removed by the trim).
#[wasm_bindgen]
pub fn dummy_b_build(h: &mut Handle, spec: JsValue) -> Result<(), JsError> {
    h.result = dummy_b(read_spec(spec)?.n);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{dummy_a, dummy_b};

    #[test]
    fn deterministic_and_distinct() {
        assert_eq!(dummy_a(3), dummy_a(3));
        assert_eq!(dummy_b(3), dummy_b(3));
        assert_ne!(dummy_a(3), dummy_a(4));
        assert_ne!(dummy_b(3), dummy_b(4));
    }
}
