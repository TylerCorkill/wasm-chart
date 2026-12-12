//! Instance buffers: one growing buffer per pipeline chunk, reused across frames.

/// A GPU buffer that is reused while it is big enough and otherwise replaced by one of the next
/// power of two, capped at the device's `max_buffer_size`.
pub struct GrowBuffer {
    buffer: Option<wgpu::Buffer>,
    capacity: u64,
}

/// Smallest buffer ever created, in bytes.
const MIN_SIZE: u64 = 256;

/// The capacity to allocate for `needed` bytes: the next power of two (at least [`MIN_SIZE`]),
/// capped at `max` rounded down to a multiple of 4. `needed` itself is never exceeded by the cap
/// because callers keep every chunk within `max`.
pub fn capacity_for(needed: u64, max: u64) -> u64 {
    let cap = max & !3;
    needed
        .max(MIN_SIZE)
        .checked_next_power_of_two()
        .unwrap_or(cap)
        .min(cap)
        .max(needed)
}

impl GrowBuffer {
    /// An empty slot; the buffer is created on the first [`GrowBuffer::upload`].
    pub fn new() -> GrowBuffer {
        GrowBuffer {
            buffer: None,
            capacity: 0,
        }
    }

    /// Writes `bytes` at offset 0, growing the buffer first when it is too small. `bytes.len()`
    /// must be a multiple of 4 and at most `max_buffer_size`.
    pub fn upload(
        &mut self,
        device: &wgpu::Device,
        queue: &wgpu::Queue,
        bytes: &[u8],
        max_buffer_size: u64,
    ) {
        let needed = bytes.len() as u64;
        if self.buffer.is_none() || self.capacity < needed {
            let capacity = capacity_for(needed, max_buffer_size);
            self.buffer = Some(device.create_buffer(&wgpu::BufferDescriptor {
                label: Some("wasmchart instances"),
                size: capacity,
                usage: wgpu::BufferUsages::VERTEX | wgpu::BufferUsages::COPY_DST,
                mapped_at_creation: false,
            }));
            self.capacity = capacity;
        }
        if let Some(buffer) = &self.buffer {
            queue.write_buffer(buffer, 0, bytes);
        }
    }

    /// The buffer; `None` before the first upload.
    pub fn buffer(&self) -> Option<&wgpu::Buffer> {
        self.buffer.as_ref()
    }

    /// Current capacity in bytes.
    pub fn capacity(&self) -> u64 {
        self.capacity
    }
}

impl Default for GrowBuffer {
    fn default() -> Self {
        GrowBuffer::new()
    }
}

#[cfg(test)]
mod tests {
    use super::capacity_for;

    #[test]
    fn grows_to_the_next_power_of_two() {
        assert_eq!(capacity_for(1, 1 << 30), 256);
        assert_eq!(capacity_for(256, 1 << 30), 256);
        assert_eq!(capacity_for(257, 1 << 30), 512);
        assert_eq!(capacity_for(24_000_000, 1 << 30), 1 << 25);
    }

    #[test]
    fn is_capped_at_the_device_limit_but_never_below_the_need() {
        assert_eq!(capacity_for(600, 1000), 1000 & !3);
        assert_eq!(capacity_for(1000, 1000), 1000);
        assert_eq!(capacity_for(0, 1 << 20), 256);
    }
}
