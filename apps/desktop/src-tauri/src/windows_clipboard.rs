//! Reads clipboard text without the webview, which would ask the user for
//! permission and leave a paste waiting until they answer.

use std::ptr;
use std::time::Duration;

use windows_sys::Win32::System::DataExchange::{
    CloseClipboard, GetClipboardData, IsClipboardFormatAvailable, OpenClipboard,
};
use windows_sys::Win32::System::Memory::{GlobalLock, GlobalSize, GlobalUnlock};

const CF_UNICODETEXT: u32 = 13;
const OPEN_ATTEMPTS: u32 = 10;
const RETRY_DELAY: Duration = Duration::from_millis(20);

struct OpenedClipboard;

impl OpenedClipboard {
    /// Another program may hold the clipboard for a moment, so try again.
    fn open() -> Option<Self> {
        for _ in 0..OPEN_ATTEMPTS {
            // SAFETY: a null window associates the clipboard with this thread.
            if unsafe { OpenClipboard(ptr::null_mut()) } != 0 {
                return Some(Self);
            }
            std::thread::sleep(RETRY_DELAY);
        }
        None
    }
}

impl Drop for OpenedClipboard {
    fn drop(&mut self) {
        // SAFETY: this value exists only while this thread has it open.
        unsafe { CloseClipboard() };
    }
}

/// Returns the clipboard's text, or an empty string when it holds none.
pub fn read_text() -> Result<String, String> {
    let _clipboard = OpenedClipboard::open()
        .ok_or_else(|| "Another program is using the clipboard. Try again.".to_owned())?;
    // SAFETY: the clipboard is open for this function's whole duration. The
    // handle belongs to it, and at most `GlobalSize` bytes are read while the
    // memory is locked.
    unsafe {
        if IsClipboardFormatAvailable(CF_UNICODETEXT) == 0 {
            return Ok(String::new());
        }
        let handle = GetClipboardData(CF_UNICODETEXT);
        if handle.is_null() {
            return Err("The clipboard text could not be read.".into());
        }
        let memory = GlobalLock(handle).cast::<u16>();
        if memory.is_null() {
            return Err("The clipboard text could not be read.".into());
        }
        let units = std::slice::from_raw_parts(memory, GlobalSize(handle) / 2);
        let length = units.iter().position(|unit| *unit == 0).unwrap_or(units.len());
        let text = String::from_utf16_lossy(&units[..length]);
        GlobalUnlock(handle);
        Ok(text)
    }
}
