//! Theme tokens and presets.

/// A colour with 8-bit channels; `a` is 0 (transparent) to 255 (opaque).
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rgba {
    pub r: u8,
    pub g: u8,
    pub b: u8,
    pub a: u8,
}

/// Background of the light preset (`#ffffff`), the default theme (P6, P7).
/// WART-20 moves it into the full token set without changing the value.
pub const LIGHT_BACKGROUND: Rgba = Rgba {
    r: 255,
    g: 255,
    b: 255,
    a: 255,
};
