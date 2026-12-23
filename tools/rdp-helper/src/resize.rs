//! Decides when a new desktop size may be sent to the server.
//!
//! IronRDP answers a size it cannot deliver by connecting again, which signs
//! the user in again. A size is therefore held until the server has announced
//! that it accepts one, and never sent if it has not.

use std::time::{Duration, Instant};

use mobarust_remote_desktop::DisplaySize;

/// A connection lost this soon after a new size was lost because of it.
const RESIZE_FAILURE_WINDOW: Duration = Duration::from_secs(5);

#[derive(Debug)]
pub struct ResizeGate {
    allowed: bool,
    ready: bool,
    pending: Option<DisplaySize>,
    sent_at: Option<Instant>,
}

impl ResizeGate {
    pub fn new() -> Self {
        Self {
            allowed: true,
            ready: false,
            pending: None,
            sent_at: None,
        }
    }

    /// Each connection has to announce support again.
    pub fn start_connection(&mut self) {
        self.ready = false;
        self.pending = None;
        self.sent_at = None;
    }

    /// Returns the size when it may be sent now.
    pub fn request(&mut self, size: DisplaySize, now: Instant) -> Option<DisplaySize> {
        if !self.allowed {
            return None;
        }
        if !self.ready {
            self.pending = Some(size);
            return None;
        }
        self.sent_at = Some(now);
        Some(size)
    }

    /// The server accepts sizes from now on. Returns the size that waited.
    pub fn server_ready(&mut self, now: Instant) -> Option<DisplaySize> {
        self.ready = true;
        let size = self.pending.take()?;
        self.request(size, now)
    }

    /// Stops resizing for good when a new size broke the connection.
    pub fn connection_lost(&mut self, now: Instant) {
        if self
            .sent_at
            .is_some_and(|at| now.duration_since(at) < RESIZE_FAILURE_WINDOW)
        {
            self.allowed = false;
        }
    }
}

/// How long the server must be quiet before a picture of a new size counts as
/// complete, and the longest it may be held back.
const SETTLE_QUIET: Duration = Duration::from_millis(180);
const SETTLE_LIMIT: Duration = Duration::from_millis(1500);

/// After a size change the server sends an empty picture and fills it piece by
/// piece. This holds those pieces back, so the old picture stays visible until
/// the new one is complete.
#[derive(Debug)]
pub struct FrameHold<Frame> {
    shown: Option<(u16, u16)>,
    held: Option<(Frame, (u16, u16))>,
    started: Instant,
    updated: Instant,
}

impl<Frame> FrameHold<Frame> {
    pub fn new(now: Instant) -> Self {
        Self {
            shown: None,
            held: None,
            started: now,
            updated: now,
        }
    }

    /// Returns the frame when it can be shown at once.
    pub fn push(&mut self, frame: Frame, size: (u16, u16), now: Instant) -> Option<Frame> {
        // The first picture of a connection replaces nothing worth keeping.
        if self.shown.is_none_or(|shown| shown == size) {
            self.shown = Some(size);
            self.held = None;
            return Some(frame);
        }
        if self.held.as_ref().is_none_or(|(_, held)| *held != size) {
            self.started = now;
        }
        self.updated = now;
        self.held = Some((frame, size));
        (now.duration_since(self.started) >= SETTLE_LIMIT)
            .then(|| self.release())
            .flatten()
    }

    /// When the held picture is due.
    pub fn due(&self) -> Option<Instant> {
        self.held.as_ref()?;
        Some((self.updated + SETTLE_QUIET).min(self.started + SETTLE_LIMIT))
    }

    pub fn release(&mut self) -> Option<Frame> {
        let (frame, size) = self.held.take()?;
        self.shown = Some(size);
        Some(frame)
    }
}

/// The server may redraw far more often than a screen can show. Full pictures
/// are large, so only the latest one is passed on, about 60 times a second.
const FRAME_INTERVAL: Duration = Duration::from_millis(16);

pub struct FramePace<Frame> {
    waiting: Option<Frame>,
    shown_at: Option<Instant>,
}

impl<Frame> Default for FramePace<Frame> {
    fn default() -> Self {
        Self {
            waiting: None,
            shown_at: None,
        }
    }
}

impl<Frame> FramePace<Frame> {
    /// Returns the frame when it can be shown at once.
    pub fn push(&mut self, frame: Frame, now: Instant) -> Option<Frame> {
        self.waiting = Some(frame);
        if self.due().is_some_and(|due| now < due) {
            return None;
        }
        self.release(now)
    }

    /// When the waiting picture is due.
    pub fn due(&self) -> Option<Instant> {
        self.waiting.as_ref()?;
        self.shown_at.map(|at| at + FRAME_INTERVAL)
    }

    pub fn release(&mut self, now: Instant) -> Option<Frame> {
        let frame = self.waiting.take()?;
        self.shown_at = Some(now);
        Some(frame)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_latest_of_many_quick_pictures_is_shown() {
        let start = Instant::now();
        let at = |milliseconds| start + Duration::from_millis(milliseconds);
        let mut pace = FramePace::default();
        assert_eq!(pace.push(1, at(0)), Some(1));
        assert_eq!(pace.due(), None);
        assert_eq!(pace.push(2, at(3)), None);
        assert_eq!(pace.push(3, at(9)), None);
        assert_eq!(pace.due(), Some(at(16)));
        assert_eq!(pace.release(at(16)), Some(3));
        assert_eq!(pace.release(at(17)), None);
        assert_eq!(pace.push(4, at(40)), Some(4));
    }

    #[test]
    fn a_new_size_is_shown_once_the_server_is_quiet() {
        let start = Instant::now();
        let at = |milliseconds| start + Duration::from_millis(milliseconds);
        let mut hold = FrameHold::new(start);
        assert_eq!(hold.push("first", (10, 10), at(0)), Some("first"));
        assert_eq!(hold.push("same size", (10, 10), at(10)), Some("same size"));
        assert_eq!(hold.due(), None);
        assert_eq!(hold.push("black", (20, 20), at(20)), None);
        assert_eq!(hold.push("half", (20, 20), at(100)), None);
        assert_eq!(hold.due(), Some(at(280)));
        assert_eq!(hold.release(), Some("half"));
        assert_eq!(hold.push("live", (20, 20), at(300)), Some("live"));
    }

    #[test]
    fn constant_updates_cannot_hold_the_picture_forever() {
        let start = Instant::now();
        let at = |milliseconds| start + Duration::from_millis(milliseconds);
        let mut hold = FrameHold::new(start);
        hold.push(0, (10, 10), at(0));
        let shown = (1..=20).find(|step| hold.push(*step, (20, 20), at(step * 100)).is_some());
        assert_eq!(shown, Some(16));
        // A second change while waiting starts over with the newest size.
        hold.push(50, (30, 30), at(2100));
        hold.push(51, (40, 40), at(3500));
        assert_eq!(hold.due(), Some(at(3680)));
    }

    const SMALL: DisplaySize = DisplaySize {
        width: 640,
        height: 480,
    };
    const LARGE: DisplaySize = DisplaySize {
        width: 1920,
        height: 1080,
    };

    #[test]
    fn sizes_wait_for_the_server_and_only_the_newest_is_sent() {
        let now = Instant::now();
        let mut gate = ResizeGate::new();
        assert_eq!(gate.request(SMALL, now), None);
        assert_eq!(gate.request(LARGE, now), None);
        assert_eq!(gate.server_ready(now), Some(LARGE));
        assert_eq!(gate.request(SMALL, now), Some(SMALL));
        gate.start_connection();
        assert_eq!(gate.request(SMALL, now), None);
    }

    #[test]
    fn a_size_that_breaks_the_connection_is_the_last_one() {
        let now = Instant::now();
        let mut gate = ResizeGate::new();
        gate.server_ready(now);
        gate.request(LARGE, now);
        gate.connection_lost(now + Duration::from_secs(60));
        assert!(gate.request(LARGE, now).is_some());
        gate.connection_lost(now + Duration::from_secs(1));
        gate.start_connection();
        gate.server_ready(now);
        assert_eq!(gate.request(LARGE, now), None);
    }
}
