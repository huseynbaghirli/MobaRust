use std::time::{Duration, Instant};

use mobarust_core::terminal::OutputBatcher;

pub const OUTPUT_FLUSH_INTERVAL: Duration = Duration::from_millis(8);
const MAX_PENDING_BYTES: usize = 1024 * 1024;
const PENDING_CHUNK_BYTES: usize = 32 * 1024;

/// Groups terminal output into few UI events. Output after a quiet moment, such
/// as the echo of a key, goes out at once; a steady stream goes out every
/// `OUTPUT_FLUSH_INTERVAL` or whenever a batch is full.
pub struct PacedOutput {
    batcher: OutputBatcher,
    flushed_at: Option<Instant>,
}

impl PacedOutput {
    pub fn new(max_bytes: usize) -> Self {
        Self {
            batcher: OutputBatcher::new(max_bytes),
            flushed_at: None,
        }
    }

    /// Returns the batches that are ready to be shown now.
    pub fn push(&mut self, bytes: &[u8], now: Instant) -> Vec<Vec<u8>> {
        let mut ready: Vec<_> = self
            .batcher
            .push(bytes)
            .into_iter()
            .map(|chunk| chunk.bytes)
            .collect();
        if !ready.is_empty() {
            self.flushed_at = Some(now);
        }
        if self
            .flushed_at
            .is_none_or(|at| now >= at + OUTPUT_FLUSH_INTERVAL)
        {
            ready.extend(self.flush(now));
        }
        ready
    }

    /// When the waiting output has to be flushed, if there is any.
    pub fn due(&self) -> Option<Instant> {
        if self.batcher.is_empty() {
            return None;
        }
        self.flushed_at.map(|at| at + OUTPUT_FLUSH_INTERVAL)
    }

    pub fn flush(&mut self, now: Instant) -> Option<Vec<u8>> {
        let chunk = self.batcher.flush()?;
        self.flushed_at = Some(now);
        Some(chunk.bytes)
    }
}

/// Keeps the latest output of a session until its tab is attached.
pub fn push_pending_output(pending: &mut Vec<String>, data: String) {
    match pending.last_mut() {
        Some(last) if last.len() + data.len() <= PENDING_CHUNK_BYTES => last.push_str(&data),
        _ => pending.push(data),
    }
    while pending.len() > 1 && pending.iter().map(String::len).sum::<usize>() > MAX_PENDING_BYTES {
        pending.remove(0);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_after_a_pause_is_shown_at_once_and_a_stream_is_grouped() {
        let start = Instant::now();
        let at = |milliseconds| start + Duration::from_millis(milliseconds);
        let mut output = PacedOutput::new(8);
        assert_eq!(output.push(b"a", at(0)), [b"a"]);
        assert_eq!(output.due(), None);
        assert!(output.push(b"b", at(1)).is_empty());
        assert!(output.push(b"c", at(5)).is_empty());
        // A trickle must not push the deadline back.
        assert_eq!(output.due(), Some(at(8)));
        assert_eq!(output.push(b"d", at(8)), [b"bcd"]);
        assert!(output.push(b"e", at(9)).is_empty());
        assert_eq!(output.flush(at(16)), Some(b"e".to_vec()));
        assert_eq!(output.flush(at(16)), None);
    }

    #[test]
    fn full_batches_leave_immediately_and_keep_the_byte_order() {
        let start = Instant::now();
        let mut output = PacedOutput::new(4);
        let mut shown = output.push(b"x", start).concat();
        shown.extend(output.push(b"0123456789", start).concat());
        assert_eq!(shown, b"x01234567");
        shown.extend(output.flush(start).unwrap());
        assert_eq!(shown, b"x0123456789");
    }

    #[test]
    fn pending_output_is_limited_by_size_and_not_by_the_number_of_packets() {
        let mut pending = Vec::new();
        for index in 0..5_000 {
            push_pending_output(&mut pending, format!("line {index}\n"));
        }
        let text = pending.concat();
        assert!(text.starts_with("line 0\n") && text.ends_with("line 4999\n"));

        for _ in 0..100 {
            push_pending_output(&mut pending, "z".repeat(PENDING_CHUNK_BYTES));
        }
        assert!(pending.iter().map(String::len).sum::<usize>() <= MAX_PENDING_BYTES);
    }
}
