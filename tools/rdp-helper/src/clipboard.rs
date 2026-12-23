//! Text clipboard for RDP sessions.
//!
//! IronRDP's Windows backend needs a window message loop and blocks that
//! thread while a paste is answered, which would stall this helper. This
//! backend exchanges Unicode text with the parent process instead, so it
//! needs no window and works on every platform.

use std::sync::{Arc, Mutex, OnceLock};

use ironrdp_client::rdp::RdpInputEvent;
use ironrdp_cliprdr::CliprdrClient;
use ironrdp_cliprdr::backend::{ClipboardMessage, CliprdrBackend};
use ironrdp_cliprdr::pdu::{
    ClipboardFormat, ClipboardFormatId, ClipboardGeneralCapabilityFlags, FileContentsRequest,
    FileContentsResponse, FormatDataRequest, FormatDataResponse, LockDataId,
};
use tokio::sync::mpsc;
use zeroize::Zeroizing;

const MAX_TEXT_BYTES: usize = mobarust_remote_desktop::MAX_CLIPBOARD_BYTES;

/// Shared by the RDP channel and the command loop of one connection.
#[derive(Clone)]
pub struct TextClipboard {
    local: Arc<Mutex<Option<Zeroizing<String>>>>,
    input: Arc<OnceLock<mpsc::UnboundedSender<RdpInputEvent>>>,
    remote: mpsc::UnboundedSender<Zeroizing<String>>,
}

impl TextClipboard {
    pub fn new() -> (Self, mpsc::UnboundedReceiver<Zeroizing<String>>) {
        let (remote, received) = mpsc::unbounded_channel();
        let clipboard = Self {
            local: Arc::default(),
            input: Arc::default(),
            remote,
        };
        (clipboard, received)
    }

    pub fn connect(&self, input: mpsc::UnboundedSender<RdpInputEvent>) {
        let _ = self.input.set(input);
    }

    pub fn channel(&self) -> CliprdrClient {
        CliprdrClient::new(Box::new(TextBackend(self.clone())))
    }

    /// Offers new local text to the server, which asks for it when pasting.
    pub fn offer(&self, text: &str) {
        if let Ok(mut local) = self.local.lock() {
            *local = Some(Zeroizing::new(text.to_owned()));
        }
        self.announce();
    }

    fn announce(&self) {
        let has_text = self.local.lock().is_ok_and(|local| local.is_some());
        let formats = if has_text {
            vec![ClipboardFormat::new(ClipboardFormatId::CF_UNICODETEXT)]
        } else {
            Vec::new()
        };
        self.send(ClipboardMessage::SendInitiateCopy(formats));
    }

    fn send(&self, message: ClipboardMessage) {
        if let Some(input) = self.input.get() {
            let _ = input.send(RdpInputEvent::Clipboard(message));
        }
    }
}

impl std::fmt::Debug for TextClipboard {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str("TextClipboard")
    }
}

/// Windows expects CRLF line ends and a terminating NUL.
fn encode(text: &str) -> Vec<u8> {
    text.replace("\r\n", "\n")
        .replace('\n', "\r\n")
        .encode_utf16()
        .chain(std::iter::once(0))
        .flat_map(u16::to_le_bytes)
        .collect()
}

fn decode(data: &[u8]) -> Option<String> {
    let units: Vec<u16> = data
        .as_chunks::<2>()
        .0
        .iter()
        .map(|pair| u16::from_le_bytes(*pair))
        .take_while(|unit| *unit != 0)
        .collect();
    let text = String::from_utf16_lossy(&units);
    (!text.is_empty() && text.len() <= MAX_TEXT_BYTES).then_some(text)
}

#[derive(Debug)]
struct TextBackend(TextClipboard);

ironrdp_core::impl_as_any!(TextBackend);

impl CliprdrBackend for TextBackend {
    fn temporary_directory(&self) -> &str {
        ".cliprdr"
    }

    fn client_capabilities(&self) -> ClipboardGeneralCapabilityFlags {
        ClipboardGeneralCapabilityFlags::empty()
    }

    fn on_ready(&mut self) {}

    fn on_request_format_list(&mut self) {
        self.0.announce();
    }

    fn on_process_negotiated_capabilities(&mut self, _: ClipboardGeneralCapabilityFlags) {}

    fn on_remote_copy(&mut self, formats: &[ClipboardFormat]) {
        if formats
            .iter()
            .any(|format| format.id() == ClipboardFormatId::CF_UNICODETEXT)
        {
            self.0.send(ClipboardMessage::SendInitiatePaste(
                ClipboardFormatId::CF_UNICODETEXT,
            ));
        }
    }

    fn on_format_data_request(&mut self, request: FormatDataRequest) {
        let local = self.0.local.lock().ok().and_then(|local| local.clone());
        let response = match local {
            Some(text) if request.format == ClipboardFormatId::CF_UNICODETEXT => {
                FormatDataResponse::new_data(encode(&text))
            }
            _ => FormatDataResponse::new_error(),
        };
        self.0.send(ClipboardMessage::SendFormatData(response));
    }

    fn on_format_data_response(&mut self, response: FormatDataResponse<'_>) {
        if !response.is_error()
            && let Some(text) = decode(response.data())
        {
            let _ = self.0.remote.send(Zeroizing::new(text));
        }
    }

    fn on_file_contents_request(&mut self, _: FileContentsRequest) {}
    fn on_file_contents_response(&mut self, _: FileContentsResponse<'_>) {}
    fn on_lock(&mut self, _: LockDataId) {}
    fn on_unlock(&mut self, _: LockDataId) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_uses_windows_line_ends_and_round_trips() {
        let bytes = encode("salam ə 🦀\nikinci\r\nüçüncü");
        assert_eq!(&bytes[bytes.len() - 2..], [0, 0]);
        assert_eq!(decode(&bytes).unwrap(), "salam ə 🦀\r\nikinci\r\nüçüncü");
        assert_eq!(decode(&[]), None);
        assert_eq!(decode(&[0, 0, 65, 0]), None);
    }

    #[test]
    fn copied_text_is_offered_and_requested_as_unicode_text_only() {
        let (clipboard, _received) = TextClipboard::new();
        let (input, mut sent) = mpsc::unbounded_channel();
        clipboard.connect(input);
        clipboard.offer("secret");
        assert!(matches!(
            sent.try_recv(),
            Ok(RdpInputEvent::Clipboard(ClipboardMessage::SendInitiateCopy(formats))) if formats.len() == 1
        ));
        let mut backend = TextBackend(clipboard);
        backend.on_remote_copy(&[ClipboardFormat::new(ClipboardFormatId::CF_DIB)]);
        assert!(sent.try_recv().is_err());
        assert!(!format!("{backend:?}").contains("secret"));
    }
}
