use std::net::Ipv4Addr;
use std::time::Duration;

use mobarust_network::{TcpCheckOptions, TcpPortStatus, check_tcp};
use serde::{Deserialize, Serialize};
use tokio::task::JoinSet;

use crate::ToolError;

const MIN_PREFIX: u8 = 22;
const MAX_PREFIX: u8 = 30;
const CONCURRENCY: usize = 128;
/// Probed in order; a refusal (RST) still proves the host is up.
pub const PROBE_PORTS: [u16; 10] = [22, 80, 443, 445, 139, 3389, 5900, 21, 23, 8080];

#[derive(Debug, Clone)]
pub struct DiscoveryOptions {
    pub cidr: String,
    pub timeout: Duration,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiscoveredHost {
    pub address: String,
    pub open_ports: Vec<u16>,
}

fn is_private(address: Ipv4Addr) -> bool {
    address.is_private() || address.is_loopback() || address.is_link_local()
}

/// Expands a private IPv4 CIDR into host addresses (network and broadcast
/// addresses excluded for prefixes below /31).
pub(crate) fn expand_cidr(cidr: &str) -> Result<Vec<Ipv4Addr>, ToolError> {
    let (base, prefix) = cidr.trim().split_once('/').ok_or(ToolError::InvalidRange)?;
    let base: Ipv4Addr = base.trim().parse().map_err(|_| ToolError::InvalidRange)?;
    let prefix: u8 = prefix.trim().parse().map_err(|_| ToolError::InvalidRange)?;
    if !(MIN_PREFIX..=MAX_PREFIX).contains(&prefix) || !is_private(base) {
        return Err(ToolError::InvalidRange);
    }
    let mask = u32::MAX << (32 - u32::from(prefix));
    let network = u32::from(base) & mask;
    let broadcast = network | !mask;
    Ok(((network + 1)..broadcast).map(Ipv4Addr::from).collect())
}

async fn probe(address: Ipv4Addr, timeout: Duration) -> Option<DiscoveredHost> {
    let mut alive = false;
    let mut open_ports = Vec::new();
    for port in PROBE_PORTS {
        let result = check_tcp(TcpCheckOptions {
            host: address.to_string(),
            port,
            timeout,
        })
        .await
        .ok()?;
        match result.status {
            TcpPortStatus::Open => {
                alive = true;
                open_ports.push(port);
            }
            TcpPortStatus::Closed => alive = true,
            TcpPortStatus::TimedOut | TcpPortStatus::Failed => {}
        }
    }
    alive.then(|| DiscoveredHost {
        address: address.to_string(),
        open_ports,
    })
}

/// Finds hosts that answer on common TCP ports inside one private range.
pub async fn discover_hosts(options: DiscoveryOptions) -> Result<Vec<DiscoveredHost>, ToolError> {
    let addresses = expand_cidr(&options.cidr)?;
    let mut pending = addresses.into_iter();
    let mut tasks = JoinSet::new();
    let mut found = Vec::new();
    loop {
        while tasks.len() < CONCURRENCY {
            let Some(address) = pending.next() else { break };
            tasks.spawn(probe(address, options.timeout));
        }
        match tasks.join_next().await {
            Some(joined) => {
                if let Some(host) = joined.map_err(|_| ToolError::Worker)? {
                    found.push(host);
                }
            }
            None => break,
        }
    }
    found.sort_by_key(|host| host.address.parse::<Ipv4Addr>().ok());
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn expands_a_slash_24_without_network_and_broadcast() {
        let hosts = expand_cidr("192.168.1.0/24").unwrap();
        assert_eq!(hosts.len(), 254);
        assert_eq!(hosts[0], Ipv4Addr::new(192, 168, 1, 1));
        assert_eq!(hosts[253], Ipv4Addr::new(192, 168, 1, 254));
    }

    #[test]
    fn refuses_public_huge_or_malformed_ranges() {
        for bad in [
            "8.8.8.0/24",
            "10.0.0.0/8",
            "10.0.0.0/16",
            "10.0.0.0",
            "10.0.0.0/31",
            "x/24",
        ] {
            assert!(expand_cidr(bad).is_err(), "{bad}");
        }
        assert_eq!(expand_cidr("10.0.0.0/22").unwrap().len(), 1022);
    }

    #[tokio::test]
    async fn finds_a_loopback_listener() {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let hosts = discover_hosts(DiscoveryOptions {
            cidr: "127.0.0.0/30".into(),
            timeout: Duration::from_millis(300),
        })
        .await
        .unwrap();
        drop(listener);
        assert!(hosts.iter().any(|host| host.address == "127.0.0.1"));
    }
}
