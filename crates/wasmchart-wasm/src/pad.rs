//! WART-52 throwaway: 200 KB of pseudo-random (incompressible) static data, so `canvas.wasm`
//! passes its 150 KB gzip budget. This file and the `pad` feature never merge.
use wasm_bindgen::prelude::*;

const LEN: usize = 200 * 1000;

const fn fill() -> [u8; LEN] {
    let mut out = [0u8; LEN];
    let mut state: u64 = 0x9E37_79B9_7F4A_7C15;
    let mut i = 0;
    while i < LEN {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        out[i] = (state >> 32) as u8;
        i += 1;
    }
    out
}

static PAD: [u8; LEN] = fill();

/// Reads one byte so the array cannot be dropped.
#[wasm_bindgen]
pub fn pad_byte(i: usize) -> u8 {
    PAD[i % LEN]
}
