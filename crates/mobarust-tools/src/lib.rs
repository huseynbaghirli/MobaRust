//! Small administration tools: SSH key generation, Wake-on-LAN and a bounded
//! private-network host discovery. Nothing here stores keys or secrets.

mod discovery;
mod keygen;
mod wol;

pub use discovery::{DiscoveredHost, DiscoveryOptions, discover_hosts};
pub use keygen::{GeneratedKey, KeyKind, generate_key};
pub use wol::{magic_packet, parse_mac, send_magic_packet};

use thiserror::Error;

#[derive(Debug, Error)]
pub enum ToolError {
    #[error("key generation failed")]
    KeyGeneration,
    #[error("passphrase must be at least 5 characters")]
    WeakPassphrase,
    #[error("MAC address must look like aa:bb:cc:dd:ee:ff")]
    InvalidMac,
    #[error("broadcast address must be an IPv4 address")]
    InvalidBroadcast,
    #[error("could not send the Wake-on-LAN packet")]
    Send,
    #[error("network range must be a private IPv4 CIDR such as 192.168.1.0/24 (/22 to /30)")]
    InvalidRange,
    #[error("scan worker failed")]
    Worker,
}
