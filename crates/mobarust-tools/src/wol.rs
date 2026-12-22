use std::net::{Ipv4Addr, SocketAddrV4};

use tokio::net::UdpSocket;

use crate::ToolError;

const WOL_PORT: u16 = 9;

/// Parses `aa:bb:cc:dd:ee:ff` or `aa-bb-cc-dd-ee-ff`.
pub fn parse_mac(text: &str) -> Result<[u8; 6], ToolError> {
    let parts: Vec<&str> = text.trim().split([':', '-']).collect();
    if parts.len() != 6 {
        return Err(ToolError::InvalidMac);
    }
    let mut mac = [0u8; 6];
    for (slot, part) in mac.iter_mut().zip(parts) {
        if part.len() != 2 {
            return Err(ToolError::InvalidMac);
        }
        *slot = u8::from_str_radix(part, 16).map_err(|_| ToolError::InvalidMac)?;
    }
    Ok(mac)
}

pub fn magic_packet(mac: [u8; 6]) -> [u8; 102] {
    let mut packet = [0xFF; 102];
    for repeat in 0..16 {
        let start = 6 + repeat * 6;
        packet[start..start + 6].copy_from_slice(&mac);
    }
    packet
}

/// Broadcasts a magic packet. `broadcast` defaults to 255.255.255.255.
pub async fn send_magic_packet(mac: &str, broadcast: Option<&str>) -> Result<(), ToolError> {
    let packet = magic_packet(parse_mac(mac)?);
    let target = match broadcast.map(str::trim).filter(|value| !value.is_empty()) {
        Some(value) => value
            .parse::<Ipv4Addr>()
            .map_err(|_| ToolError::InvalidBroadcast)?,
        None => Ipv4Addr::BROADCAST,
    };
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0))
        .await
        .map_err(|_| ToolError::Send)?;
    socket.set_broadcast(true).map_err(|_| ToolError::Send)?;
    socket
        .send_to(&packet, SocketAddrV4::new(target, WOL_PORT))
        .await
        .map_err(|_| ToolError::Send)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_both_separators_and_rejects_garbage() {
        assert_eq!(
            parse_mac("AA:bb:0c:0D:ee:ff").unwrap(),
            [0xAA, 0xBB, 0x0C, 0x0D, 0xEE, 0xFF]
        );
        assert_eq!(parse_mac("aa-bb-cc-dd-ee-ff").unwrap()[5], 0xFF);
        for bad in [
            "",
            "aa:bb:cc",
            "aa:bb:cc:dd:ee:fg",
            "aaa:bb:cc:dd:ee:ff",
            "aabbccddeeff",
        ] {
            assert!(parse_mac(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn packet_is_six_ff_then_sixteen_macs() {
        let mac = [1, 2, 3, 4, 5, 6];
        let packet = magic_packet(mac);
        assert_eq!(&packet[..6], &[0xFF; 6]);
        assert_eq!(packet.len(), 102);
        assert!(packet[6..].chunks(6).all(|chunk| chunk == mac));
    }
}
