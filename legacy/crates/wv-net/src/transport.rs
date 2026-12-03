//! Pluggable `ClientTransport` / `ServerTransport` traits, shared `ReliabilityLink`
//! (`seq`/`ack`/`ack_bits` for `Reliable` + ordered dropping for `UnreliableOrdered`),
//! deterministic `MemoryTransport` with `ImpairmentProfile` presets, and `#[cfg(feature = "native-net")]`
//! `UdpTransport` (`tokio::net::UdpSocket`) & `WsTransport` (`tokio-tungstenite`).

use crate::protocol::Channel;
use crate::stats::NetStats;
use std::collections::{BTreeMap, HashMap, VecDeque};
use std::sync::{Arc, Mutex};

pub const RELIABLE_HEADER_BYTES: usize = 17;
pub const MAX_RETRANSMIT_QUEUE: usize = 512;

#[derive(Clone, Debug, PartialEq)]
pub enum TransportEvent {
    Connected {
        conn_id: u32,
        remote_addr: String,
    },
    Packet {
        conn_id: u32,
        channel: Channel,
        payload: Vec<u8>,
    },
    Disconnected {
        conn_id: u32,
        reason: String,
    },
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct TransportStats {
    pub rtt_ms: f32,
    pub jitter_ms: f32,
    pub loss_pct: f32,
    pub packets_sent: u64,
    pub packets_recv: u64,
    pub bytes_sent: u64,
    pub bytes_recv: u64,
}

pub trait ClientTransport {
    fn poll_recv(&mut self, now_s: f64) -> Vec<(Channel, Vec<u8>)>;
    fn send(&mut self, channel: Channel, payload: Vec<u8>, now_s: f64) -> Result<(), String>;
    fn tick(&mut self, now_s: f64);
    fn is_connected(&self) -> bool;
    fn stats(&self) -> TransportStats;
}

pub trait ServerTransport {
    fn poll_events(&mut self, now_s: f64) -> Vec<TransportEvent>;
    fn send_to(
        &mut self,
        conn_id: u32,
        channel: Channel,
        payload: Vec<u8>,
        now_s: f64,
    ) -> Result<(), String>;
    fn disconnect(&mut self, conn_id: u32, reason: &str);
    fn tick(&mut self, now_s: f64);
    fn peer_stats(&self, conn_id: u32) -> Option<TransportStats>;
}

const FRAME_RELIABLE: u8 = 0;
const FRAME_UNRELIABLE_ORDERED: u8 = 1;
const FRAME_ACK_ONLY: u8 = 2;
const FRAME_DISCONNECT: u8 = 3;

#[derive(Clone, Debug)]
struct PendingReliable {
    reliable_seq: u32,
    payload: Vec<u8>,
    last_sent_s: f64,
    send_count: u32,
}

#[derive(Clone, Copy, Debug)]
struct SentDatagramRecord {
    pkt_seq: u32,
    sent_s: f64,
    acked: bool,
}

/// Pure-Rust reliability & ordering layer shared by `MemoryTransport` and `UdpTransport`.
#[derive(Clone, Debug)]
pub struct ReliabilityLink {
    next_pkt_seq: u32,
    next_reliable_seq: u32,
    next_unreliable_seq: u32,

    has_remote_pkt: bool,
    remote_ack: u32,
    remote_ack_bits: u32,

    expected_reliable_seq: u32,
    reorder_reliable: BTreeMap<u32, Vec<u8>>,
    highest_unreliable_seq: u32,

    unacked_reliable: VecDeque<PendingReliable>,
    in_flight: HashMap<u32, (Option<u32>, f64)>,
    sent_history: VecDeque<SentDatagramRecord>,

    pub stats: NetStats,
    pub packets_sent: u64,
    pub packets_recv: u64,
    pub bytes_sent: u64,
    pub bytes_recv: u64,
    pub last_recv_s: f64,
    pub last_send_s: f64,
    pending_ack_flush: bool,
    pub disconnected_by_remote: bool,
}

impl Default for ReliabilityLink {
    fn default() -> Self {
        Self::new(0.0)
    }
}

impl ReliabilityLink {
    pub fn new(now_s: f64) -> Self {
        Self {
            next_pkt_seq: 1,
            next_reliable_seq: 1,
            next_unreliable_seq: 1,
            has_remote_pkt: false,
            remote_ack: 0,
            remote_ack_bits: 0,
            expected_reliable_seq: 1,
            reorder_reliable: BTreeMap::new(),
            highest_unreliable_seq: 0,
            unacked_reliable: VecDeque::new(),
            in_flight: HashMap::new(),
            sent_history: VecDeque::new(),
            stats: NetStats::new(),
            packets_sent: 0,
            packets_recv: 0,
            bytes_sent: 0,
            bytes_recv: 0,
            last_recv_s: now_s,
            last_send_s: now_s,
            pending_ack_flush: false,
            disconnected_by_remote: false,
        }
    }

    pub fn transport_stats(&self) -> TransportStats {
        TransportStats {
            rtt_ms: self.stats.rtt_avg_ms,
            jitter_ms: self.stats.jitter_ms,
            loss_pct: self.stats.loss_pct,
            packets_sent: self.packets_sent,
            packets_recv: self.packets_recv,
            bytes_sent: self.bytes_sent,
            bytes_recv: self.bytes_recv,
        }
    }

    pub fn build_outgoing(&mut self, channel: Channel, payload: Vec<u8>, now_s: f64) -> Vec<u8> {
        let pkt_seq = self.alloc_pkt_seq();
        let (frame_type, chan_seq) = match channel {
            Channel::Reliable => {
                let rseq = self.next_reliable_seq;
                self.next_reliable_seq = self.next_reliable_seq.wrapping_add(1).max(1);
                if self.unacked_reliable.len() >= MAX_RETRANSMIT_QUEUE {
                    self.unacked_reliable.pop_front();
                }
                self.unacked_reliable.push_back(PendingReliable {
                    reliable_seq: rseq,
                    payload: payload.clone(),
                    last_sent_s: now_s,
                    send_count: 1,
                });
                self.in_flight.insert(pkt_seq, (Some(rseq), now_s));
                (FRAME_RELIABLE, rseq)
            }
            Channel::UnreliableOrdered => {
                let useq = self.next_unreliable_seq;
                self.next_unreliable_seq = self.next_unreliable_seq.wrapping_add(1).max(1);
                self.in_flight.insert(pkt_seq, (None, now_s));
                (FRAME_UNRELIABLE_ORDERED, useq)
            }
        };

        self.record_sent_datagram(pkt_seq, now_s);
        self.pending_ack_flush = false;
        self.last_send_s = now_s;
        self.encode_datagram(frame_type, pkt_seq, chan_seq, &payload)
    }

    pub fn build_disconnect(&mut self, now_s: f64) -> Vec<u8> {
        let pkt_seq = self.alloc_pkt_seq();
        self.last_send_s = now_s;
        self.encode_datagram(FRAME_DISCONNECT, pkt_seq, 0, &[])
    }

    pub fn collect_maintenance(&mut self, now_s: f64) -> Vec<Vec<u8>> {
        let mut out = Vec::new();
        let rto_s = ((self.stats.rtt_avg_ms as f64 * 1.5) / 1000.0).clamp(0.05, 0.45);

        let mut resend_indices = Vec::new();
        for (idx, pending) in self.unacked_reliable.iter().enumerate() {
            if now_s - pending.last_sent_s >= rto_s {
                resend_indices.push(idx);
            }
        }
        for idx in resend_indices {
            let (rseq, payload) = {
                let p = &mut self.unacked_reliable[idx];
                p.last_sent_s = now_s;
                p.send_count += 1;
                (p.reliable_seq, p.payload.clone())
            };
            let pkt_seq = self.alloc_pkt_seq();
            self.in_flight.insert(pkt_seq, (Some(rseq), now_s));
            self.record_sent_datagram(pkt_seq, now_s);
            self.pending_ack_flush = false;
            self.last_send_s = now_s;
            out.push(self.encode_datagram(FRAME_RELIABLE, pkt_seq, rseq, &payload));
        }

        // Flush explicit ACK/heartbeat if needed
        if self.pending_ack_flush || (self.has_remote_pkt && now_s - self.last_send_s >= 0.25) {
            let pkt_seq = self.alloc_pkt_seq();
            self.in_flight.insert(pkt_seq, (None, now_s));
            self.record_sent_datagram(pkt_seq, now_s);
            self.pending_ack_flush = false;
            self.last_send_s = now_s;
            out.push(self.encode_datagram(FRAME_ACK_ONLY, pkt_seq, 0, &[]));
        }

        // Age out old unacked history entries to keep packet loss % accurate
        let expire_s = ((self.stats.rtt_avg_ms as f64 * 3.0) / 1000.0).clamp(0.35, 1.5);
        while let Some(front) = self.sent_history.front() {
            if now_s - front.sent_s >= expire_s {
                let rec = self.sent_history.pop_front().unwrap();
                self.stats.record_delivery(rec.acked);
                self.in_flight.remove(&rec.pkt_seq);
            } else {
                break;
            }
        }

        out
    }

    pub fn ingest_datagram(&mut self, data: &[u8], now_s: f64) -> Vec<(Channel, Vec<u8>)> {
        if data.len() < RELIABLE_HEADER_BYTES {
            return Vec::new();
        }
        let frame_type = data[0];
        let pkt_seq = u32::from_le_bytes(data[1..5].try_into().unwrap());
        let ack = u32::from_le_bytes(data[5..9].try_into().unwrap());
        let ack_bits = u32::from_le_bytes(data[9..13].try_into().unwrap());
        let chan_seq = u32::from_le_bytes(data[13..17].try_into().unwrap());
        let payload = &data[RELIABLE_HEADER_BYTES..];

        self.packets_recv += 1;
        self.bytes_recv += data.len() as u64;
        self.last_recv_s = now_s;

        self.process_ack(ack, ack_bits, now_s);
        self.update_remote_ack(pkt_seq);

        let mut delivered = Vec::new();
        match frame_type {
            FRAME_RELIABLE => {
                self.pending_ack_flush = true;
                if chan_seq == self.expected_reliable_seq {
                    delivered.push((Channel::Reliable, payload.to_vec()));
                    self.expected_reliable_seq = self.expected_reliable_seq.wrapping_add(1).max(1);
                    while let Some(next_payload) =
                        self.reorder_reliable.remove(&self.expected_reliable_seq)
                    {
                        delivered.push((Channel::Reliable, next_payload));
                        self.expected_reliable_seq =
                            self.expected_reliable_seq.wrapping_add(1).max(1);
                    }
                } else if seq_gt(chan_seq, self.expected_reliable_seq)
                    && self.reorder_reliable.len() < MAX_RETRANSMIT_QUEUE
                {
                    self.reorder_reliable
                        .entry(chan_seq)
                        .or_insert_with(|| payload.to_vec());
                }
            }
            FRAME_UNRELIABLE_ORDERED => {
                if seq_gt(chan_seq, self.highest_unreliable_seq) {
                    self.highest_unreliable_seq = chan_seq;
                    delivered.push((Channel::UnreliableOrdered, payload.to_vec()));
                }
            }
            FRAME_ACK_ONLY => {}
            FRAME_DISCONNECT => {
                self.disconnected_by_remote = true;
            }
            _ => {}
        }
        delivered
    }

    fn alloc_pkt_seq(&mut self) -> u32 {
        let s = self.next_pkt_seq;
        self.next_pkt_seq = self.next_pkt_seq.wrapping_add(1).max(1);
        s
    }

    fn record_sent_datagram(&mut self, pkt_seq: u32, now_s: f64) {
        if self.sent_history.len() >= 128
            && let Some(old) = self.sent_history.pop_front()
        {
            self.stats.record_delivery(old.acked);
            self.in_flight.remove(&old.pkt_seq);
        }
        self.sent_history.push_back(SentDatagramRecord {
            pkt_seq,
            sent_s: now_s,
            acked: false,
        });
    }

    fn encode_datagram(
        &mut self,
        frame_type: u8,
        pkt_seq: u32,
        chan_seq: u32,
        payload: &[u8],
    ) -> Vec<u8> {
        let mut out = Vec::with_capacity(RELIABLE_HEADER_BYTES + payload.len());
        out.push(frame_type);
        out.extend_from_slice(&pkt_seq.to_le_bytes());
        out.extend_from_slice(&self.remote_ack.to_le_bytes());
        out.extend_from_slice(&self.remote_ack_bits.to_le_bytes());
        out.extend_from_slice(&chan_seq.to_le_bytes());
        out.extend_from_slice(payload);
        self.packets_sent += 1;
        self.bytes_sent += out.len() as u64;
        out
    }

    fn process_ack(&mut self, ack: u32, ack_bits: u32, now_s: f64) {
        if ack == 0 {
            return;
        }
        let mut acked_pkts = Vec::new();
        for &pkt_seq in self.in_flight.keys() {
            if is_seq_acked(pkt_seq, ack, ack_bits) {
                acked_pkts.push(pkt_seq);
            }
        }
        for pkt_seq in acked_pkts {
            if let Some((maybe_rseq, sent_s)) = self.in_flight.remove(&pkt_seq) {
                let rtt_ms = ((now_s - sent_s).max(0.0) * 1000.0) as f32;
                self.stats.record_rtt(rtt_ms);
                if let Some(rseq) = maybe_rseq {
                    self.unacked_reliable.retain(|p| p.reliable_seq != rseq);
                }
                for rec in &mut self.sent_history {
                    if rec.pkt_seq == pkt_seq {
                        rec.acked = true;
                        break;
                    }
                }
            }
        }
    }

    fn update_remote_ack(&mut self, pkt_seq: u32) {
        if pkt_seq == 0 {
            return;
        }
        if !self.has_remote_pkt {
            self.has_remote_pkt = true;
            self.remote_ack = pkt_seq;
            self.remote_ack_bits = 0;
            return;
        }
        if pkt_seq == self.remote_ack {
            return;
        }
        if seq_gt(pkt_seq, self.remote_ack) {
            let diff = pkt_seq.wrapping_sub(self.remote_ack);
            if diff <= 32 {
                self.remote_ack_bits = (self.remote_ack_bits << diff) | (1 << (diff - 1));
            } else {
                self.remote_ack_bits = 0;
            }
            self.remote_ack = pkt_seq;
        } else {
            let diff = self.remote_ack.wrapping_sub(pkt_seq);
            if (1..=32).contains(&diff) {
                self.remote_ack_bits |= 1 << (diff - 1);
            }
        }
    }
}

#[inline]
fn seq_gt(a: u32, b: u32) -> bool {
    ((a > b) && (a - b <= 0x8000_0000)) || ((a < b) && (b - a > 0x8000_0000))
}

#[inline]
fn is_seq_acked(seq: u32, ack: u32, ack_bits: u32) -> bool {
    if seq == ack {
        return true;
    }
    if seq_gt(ack, seq) {
        let diff = ack.wrapping_sub(seq);
        if (1..=32).contains(&diff) {
            return (ack_bits & (1 << (diff - 1))) != 0;
        }
    }
    false
}

/// Deterministic simulated network impairment presets (`rtt_ms`, `jitter_ms`, `loss_pct`, `reorder_pct`).
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum ImpairmentProfile {
    None,
    Lan,
    NlVa,
    Far,
    Awful,
    Custom {
        rtt_ms: f32,
        jitter_ms: f32,
        loss_pct: f32,
        reorder_pct: f32,
    },
}

impl ImpairmentProfile {
    pub const PERFECT: Self = Self::None;

    pub fn params(self) -> (f32, f32, f32, f32) {
        match self {
            Self::None => (0.0, 0.0, 0.0, 0.0),
            Self::Lan => (10.0, 2.0, 0.0, 0.0),
            Self::NlVa => (80.0, 15.0, 1.0, 0.5),
            Self::Far => (180.0, 25.0, 5.0, 2.0),
            Self::Awful => (240.0, 40.0, 8.0, 4.0),
            Self::Custom {
                rtt_ms,
                jitter_ms,
                loss_pct,
                reorder_pct,
            } => (
                rtt_ms.max(0.0),
                jitter_ms.max(0.0),
                loss_pct.clamp(0.0, 99.0),
                reorder_pct.clamp(0.0, 99.0),
            ),
        }
    }
}

#[derive(Clone, Debug)]
struct SimPacket {
    deliver_at_s: f64,
    conn_id: u32,
    bytes: Vec<u8>,
}

#[derive(Debug)]
struct MemoryBusState {
    next_conn_id: u32,
    rng: u64,
    to_server: Vec<SimPacket>,
    to_clients: HashMap<u32, Vec<SimPacket>>,
    client_profiles: HashMap<u32, ImpairmentProfile>,
    new_conns: VecDeque<u32>,
    disconnected_conns: VecDeque<(u32, String)>,
}

impl MemoryBusState {
    fn next_unit_f64(&mut self) -> f64 {
        let mut x = self.rng;
        if x == 0 {
            x = 0x9E37_79B9_7F4A_7C15;
        }
        x ^= x << 13;
        x ^= x >> 7;
        x ^= x << 17;
        self.rng = x;
        ((x >> 11) as f64) / ((1u64 << 53) as f64)
    }

    fn compute_deliver_time(&mut self, profile: ImpairmentProfile, now_s: f64) -> Option<f64> {
        let (rtt_ms, jitter_ms, loss_pct, reorder_pct) = profile.params();
        if loss_pct > 0.0 && (self.next_unit_f64() * 100.0) < loss_pct as f64 {
            return None;
        }
        let one_way_s = (rtt_ms as f64 * 0.5) / 1000.0;
        let jitter_s = (jitter_ms as f64 * 0.5) / 1000.0;
        let jitter_offset = (self.next_unit_f64() * 2.0 - 1.0) * jitter_s;
        let reorder_extra = if reorder_pct > 0.0 && (self.next_unit_f64() * 100.0) < reorder_pct as f64 {
            0.025 + self.next_unit_f64() * 0.035
        } else {
            0.0
        };
        Some(now_s + (one_way_s + jitter_offset + reorder_extra).max(0.0))
    }
}

/// Deterministic in-memory impaired network shared by `MemoryClientTransport` and `MemoryServerTransport`.
#[derive(Clone, Debug)]
pub struct MemoryNetwork {
    inner: Arc<Mutex<MemoryBusState>>,
}

impl MemoryNetwork {
    pub fn new(seed: u64) -> Self {
        Self {
            inner: Arc::new(Mutex::new(MemoryBusState {
                next_conn_id: 1,
                rng: if seed == 0 { 0xCAFE_BABE_1234_5678 } else { seed },
                to_server: Vec::new(),
                to_clients: HashMap::new(),
                client_profiles: HashMap::new(),
                new_conns: VecDeque::new(),
                disconnected_conns: VecDeque::new(),
            })),
        }
    }

    pub fn create_client(&self, profile: ImpairmentProfile) -> MemoryClientTransport {
        let mut bus = self.inner.lock().unwrap();
        let conn_id = bus.next_conn_id;
        bus.next_conn_id += 1;
        bus.to_clients.insert(conn_id, Vec::new());
        bus.client_profiles.insert(conn_id, profile);
        bus.new_conns.push_back(conn_id);
        MemoryClientTransport {
            conn_id,
            bus: Arc::clone(&self.inner),
            link: ReliabilityLink::new(0.0),
            connected: true,
        }
    }

    pub fn server(&self) -> MemoryServerTransport {
        MemoryServerTransport {
            bus: Arc::clone(&self.inner),
            peers: HashMap::new(),
        }
    }
}

pub struct MemoryClientTransport {
    pub conn_id: u32,
    bus: Arc<Mutex<MemoryBusState>>,
    link: ReliabilityLink,
    connected: bool,
}

impl ClientTransport for MemoryClientTransport {
    fn poll_recv(&mut self, now_s: f64) -> Vec<(Channel, Vec<u8>)> {
        let ready: Vec<Vec<u8>> = {
            let mut bus = self.bus.lock().unwrap();
            let Some(q) = bus.to_clients.get_mut(&self.conn_id) else {
                self.connected = false;
                return Vec::new();
            };
            let mut due = Vec::new();
            let mut keep = Vec::new();
            for pkt in q.drain(..) {
                if pkt.deliver_at_s <= now_s {
                    due.push(pkt);
                } else {
                    keep.push(pkt);
                }
            }
            *q = keep;
            due.sort_by(|a, b| a.deliver_at_s.partial_cmp(&b.deliver_at_s).unwrap_or(std::cmp::Ordering::Equal));
            due.into_iter().map(|p| p.bytes).collect()
        };

        let mut out = Vec::new();
        for dgram in ready {
            out.extend(self.link.ingest_datagram(&dgram, now_s));
            if self.link.disconnected_by_remote {
                self.connected = false;
            }
        }
        out
    }

    fn send(&mut self, channel: Channel, payload: Vec<u8>, now_s: f64) -> Result<(), String> {
        if !self.connected {
            return Err("memory client disconnected".to_string());
        }
        let dgram = self.link.build_outgoing(channel, payload, now_s);
        let mut bus = self.bus.lock().unwrap();
        let profile = bus
            .client_profiles
            .get(&self.conn_id)
            .copied()
            .unwrap_or(ImpairmentProfile::None);
        if let Some(deliver_at_s) = bus.compute_deliver_time(profile, now_s) {
            bus.to_server.push(SimPacket {
                deliver_at_s,
                conn_id: self.conn_id,
                bytes: dgram,
            });
        }
        Ok(())
    }

    fn tick(&mut self, now_s: f64) {
        if !self.connected {
            return;
        }
        let maint = self.link.collect_maintenance(now_s);
        if maint.is_empty() {
            return;
        }
        let mut bus = self.bus.lock().unwrap();
        let profile = bus
            .client_profiles
            .get(&self.conn_id)
            .copied()
            .unwrap_or(ImpairmentProfile::None);
        for dgram in maint {
            if let Some(deliver_at_s) = bus.compute_deliver_time(profile, now_s) {
                bus.to_server.push(SimPacket {
                    deliver_at_s,
                    conn_id: self.conn_id,
                    bytes: dgram,
                });
            }
        }
    }

    fn is_connected(&self) -> bool {
        self.connected
    }

    fn stats(&self) -> TransportStats {
        self.link.transport_stats()
    }
}

pub struct MemoryServerTransport {
    bus: Arc<Mutex<MemoryBusState>>,
    peers: HashMap<u32, ReliabilityLink>,
}

impl ServerTransport for MemoryServerTransport {
    fn poll_events(&mut self, now_s: f64) -> Vec<TransportEvent> {
        let mut events = Vec::new();
        let ready: Vec<SimPacket> = {
            let mut bus = self.bus.lock().unwrap();
            while let Some(conn_id) = bus.new_conns.pop_front() {
                self.peers.insert(conn_id, ReliabilityLink::new(now_s));
                events.push(TransportEvent::Connected {
                    conn_id,
                    remote_addr: format!("memory://{conn_id}"),
                });
            }
            while let Some((conn_id, reason)) = bus.disconnected_conns.pop_front() {
                self.peers.remove(&conn_id);
                events.push(TransportEvent::Disconnected { conn_id, reason });
            }

            let mut due = Vec::new();
            let mut keep = Vec::new();
            for pkt in bus.to_server.drain(..) {
                if pkt.deliver_at_s <= now_s {
                    due.push(pkt);
                } else {
                    keep.push(pkt);
                }
            }
            bus.to_server = keep;
            due.sort_by(|a, b| a.deliver_at_s.partial_cmp(&b.deliver_at_s).unwrap_or(std::cmp::Ordering::Equal));
            due
        };

        for pkt in ready {
            if let Some(link) = self.peers.get_mut(&pkt.conn_id) {
                for (channel, payload) in link.ingest_datagram(&pkt.bytes, now_s) {
                    events.push(TransportEvent::Packet {
                        conn_id: pkt.conn_id,
                        channel,
                        payload,
                    });
                }
            }
        }
        events
    }

    fn send_to(
        &mut self,
        conn_id: u32,
        channel: Channel,
        payload: Vec<u8>,
        now_s: f64,
    ) -> Result<(), String> {
        let link = self
            .peers
            .get_mut(&conn_id)
            .ok_or_else(|| format!("unknown memory conn_id {conn_id}"))?;
        let dgram = link.build_outgoing(channel, payload, now_s);
        let mut bus = self.bus.lock().unwrap();
        let profile = bus
            .client_profiles
            .get(&conn_id)
            .copied()
            .unwrap_or(ImpairmentProfile::None);
        if let Some(deliver_at_s) = bus.compute_deliver_time(profile, now_s)
            && let Some(q) = bus.to_clients.get_mut(&conn_id)
        {
            q.push(SimPacket {
                deliver_at_s,
                conn_id,
                bytes: dgram,
            });
        }
        Ok(())
    }

    fn disconnect(&mut self, conn_id: u32, reason: &str) {
        if let Some(mut link) = self.peers.remove(&conn_id) {
            let dgram = link.build_disconnect(0.0);
            let mut bus = self.bus.lock().unwrap();
            if let Some(q) = bus.to_clients.get_mut(&conn_id) {
                q.push(SimPacket {
                    deliver_at_s: 0.0,
                    conn_id,
                    bytes: dgram,
                });
            }
            bus.disconnected_conns
                .push_back((conn_id, reason.to_string()));
        }
    }

    fn tick(&mut self, now_s: f64) {
        let mut outgoing = Vec::new();
        for (&conn_id, link) in &mut self.peers {
            for dgram in link.collect_maintenance(now_s) {
                outgoing.push((conn_id, dgram));
            }
        }
        if outgoing.is_empty() {
            return;
        }
        let mut bus = self.bus.lock().unwrap();
        for (conn_id, dgram) in outgoing {
            let profile = bus
                .client_profiles
                .get(&conn_id)
                .copied()
                .unwrap_or(ImpairmentProfile::None);
            if let Some(deliver_at_s) = bus.compute_deliver_time(profile, now_s)
                && let Some(q) = bus.to_clients.get_mut(&conn_id)
            {
                q.push(SimPacket {
                    deliver_at_s,
                    conn_id,
                    bytes: dgram,
                });
            }
        }
    }

    fn peer_stats(&self, conn_id: u32) -> Option<TransportStats> {
        self.peers.get(&conn_id).map(ReliabilityLink::transport_stats)
    }
}

#[cfg(all(feature = "native-net", not(target_arch = "wasm32")))]
pub mod native {
    use super::*;
    use futures_util::{SinkExt, StreamExt};
    use std::net::SocketAddr;
    use tokio::net::{TcpListener, UdpSocket};
    use tokio::sync::{mpsc, watch};
    use tokio_tungstenite::tungstenite::Message;

    const PEER_IDLE_TIMEOUT_S: f64 = 15.0;

    pub struct UdpServerTransport {
        socket: Arc<UdpSocket>,
        local_addr: SocketAddr,
        rx: mpsc::UnboundedReceiver<(SocketAddr, Vec<u8>)>,
        shutdown_tx: watch::Sender<bool>,
        peers: HashMap<u32, (SocketAddr, ReliabilityLink)>,
        addr_to_id: HashMap<SocketAddr, u32>,
        next_conn_id: u32,
    }

    impl UdpServerTransport {
        pub async fn bind(addr: &str) -> Result<Self, String> {
            let socket = UdpSocket::bind(addr)
                .await
                .map_err(|e| format!("UDP bind `{addr}` failed: {e}"))?;
            let local_addr = socket
                .local_addr()
                .map_err(|e| format!("UDP local_addr failed: {e}"))?;
            let socket = Arc::new(socket);
            let (tx, rx) = mpsc::unbounded_channel();
            let (shutdown_tx, mut shutdown_rx) = watch::channel(false);

            let rx_sock = Arc::clone(&socket);
            tokio::spawn(async move {
                let mut buf = vec![0u8; 65536];
                loop {
                    tokio::select! {
                        biased;
                        _ = shutdown_rx.changed() => {
                            if *shutdown_rx.borrow() {
                                break;
                            }
                        }
                        res = rx_sock.recv_from(&mut buf) => {
                            match res {
                                Ok((len, peer_addr)) => {
                                    if tx.send((peer_addr, buf[..len].to_vec())).is_err() {
                                        break;
                                    }
                                }
                                Err(_) => break,
                            }
                        }
                    }
                }
            });

            Ok(Self {
                socket,
                local_addr,
                rx,
                shutdown_tx,
                peers: HashMap::new(),
                addr_to_id: HashMap::new(),
                next_conn_id: 1,
            })
        }

        pub fn local_addr(&self) -> SocketAddr {
            self.local_addr
        }

        pub fn shutdown(&self) {
            let _ = self.shutdown_tx.send(true);
        }
    }

    impl Drop for UdpServerTransport {
        fn drop(&mut self) {
            self.shutdown();
        }
    }

    impl ServerTransport for UdpServerTransport {
        fn poll_events(&mut self, now_s: f64) -> Vec<TransportEvent> {
            let mut events = Vec::new();
            while let Ok((addr, dgram)) = self.rx.try_recv() {
                let conn_id = if let Some(&id) = self.addr_to_id.get(&addr) {
                    id
                } else {
                    let id = self.next_conn_id;
                    self.next_conn_id += 1;
                    self.addr_to_id.insert(addr, id);
                    self.peers.insert(id, (addr, ReliabilityLink::new(now_s)));
                    events.push(TransportEvent::Connected {
                        conn_id: id,
                        remote_addr: addr.to_string(),
                    });
                    id
                };
                let mut remote_closed = false;
                if let Some((_, link)) = self.peers.get_mut(&conn_id) {
                    for (channel, payload) in link.ingest_datagram(&dgram, now_s) {
                        events.push(TransportEvent::Packet {
                            conn_id,
                            channel,
                            payload,
                        });
                    }
                    remote_closed = link.disconnected_by_remote;
                }
                if remote_closed {
                    self.peers.remove(&conn_id);
                    self.addr_to_id.remove(&addr);
                    events.push(TransportEvent::Disconnected {
                        conn_id,
                        reason: "remote closed".to_string(),
                    });
                }
            }

            let timed_out: Vec<(u32, SocketAddr)> = self
                .peers
                .iter()
                .filter_map(|(&id, (addr, link))| {
                    (now_s - link.last_recv_s > PEER_IDLE_TIMEOUT_S).then_some((id, *addr))
                })
                .collect();
            for (id, addr) in timed_out {
                self.peers.remove(&id);
                self.addr_to_id.remove(&addr);
                events.push(TransportEvent::Disconnected {
                    conn_id: id,
                    reason: "idle timeout".to_string(),
                });
            }

            events
        }

        fn send_to(
            &mut self,
            conn_id: u32,
            channel: Channel,
            payload: Vec<u8>,
            now_s: f64,
        ) -> Result<(), String> {
            let (addr, link) = self
                .peers
                .get_mut(&conn_id)
                .ok_or_else(|| format!("unknown UDP conn_id {conn_id}"))?;
            let dgram = link.build_outgoing(channel, payload, now_s);
            let _ = self.socket.try_send_to(&dgram, *addr);
            Ok(())
        }

        fn disconnect(&mut self, conn_id: u32, _reason: &str) {
            if let Some((addr, mut link)) = self.peers.remove(&conn_id) {
                self.addr_to_id.remove(&addr);
                let dgram = link.build_disconnect(0.0);
                let _ = self.socket.try_send_to(&dgram, addr);
            }
        }

        fn tick(&mut self, now_s: f64) {
            for (addr, link) in self.peers.values_mut() {
                for dgram in link.collect_maintenance(now_s) {
                    let _ = self.socket.try_send_to(&dgram, *addr);
                }
            }
        }

        fn peer_stats(&self, conn_id: u32) -> Option<TransportStats> {
            self.peers
                .get(&conn_id)
                .map(|(_, l)| l.transport_stats())
        }
    }

    pub struct UdpClientTransport {
        socket: Arc<UdpSocket>,
        rx: mpsc::UnboundedReceiver<Vec<u8>>,
        shutdown_tx: watch::Sender<bool>,
        link: ReliabilityLink,
        connected: bool,
    }

    impl UdpClientTransport {
        pub async fn connect(server_addr: &str) -> Result<Self, String> {
            let socket = UdpSocket::bind("127.0.0.1:0")
                .await
                .map_err(|e| format!("UDP client bind failed: {e}"))?;
            socket
                .connect(server_addr)
                .await
                .map_err(|e| format!("UDP connect `{server_addr}` failed: {e}"))?;
            let socket = Arc::new(socket);
            let (tx, rx) = mpsc::unbounded_channel();
            let (shutdown_tx, mut shutdown_rx) = watch::channel(false);

            let rx_sock = Arc::clone(&socket);
            tokio::spawn(async move {
                let mut buf = vec![0u8; 65536];
                loop {
                    tokio::select! {
                        biased;
                        _ = shutdown_rx.changed() => {
                            if *shutdown_rx.borrow() {
                                break;
                            }
                        }
                        res = rx_sock.recv(&mut buf) => {
                            match res {
                                Ok(len) => {
                                    if tx.send(buf[..len].to_vec()).is_err() {
                                        break;
                                    }
                                }
                                Err(_) => break,
                            }
                        }
                    }
                }
            });

            Ok(Self {
                socket,
                rx,
                shutdown_tx,
                link: ReliabilityLink::new(0.0),
                connected: true,
            })
        }

        pub fn shutdown(&self) {
            let _ = self.shutdown_tx.send(true);
        }
    }

    impl Drop for UdpClientTransport {
        fn drop(&mut self) {
            let dgram = self.link.build_disconnect(0.0);
            let _ = self.socket.try_send(&dgram);
            self.shutdown();
        }
    }

    impl ClientTransport for UdpClientTransport {
        fn poll_recv(&mut self, now_s: f64) -> Vec<(Channel, Vec<u8>)> {
            let mut out = Vec::new();
            while let Ok(dgram) = self.rx.try_recv() {
                out.extend(self.link.ingest_datagram(&dgram, now_s));
                if self.link.disconnected_by_remote {
                    self.connected = false;
                }
            }
            out
        }

        fn send(&mut self, channel: Channel, payload: Vec<u8>, now_s: f64) -> Result<(), String> {
            if !self.connected {
                return Err("UDP client disconnected".to_string());
            }
            let dgram = self.link.build_outgoing(channel, payload, now_s);
            let _ = self.socket.try_send(&dgram);
            Ok(())
        }

        fn tick(&mut self, now_s: f64) {
            if !self.connected {
                return;
            }
            for dgram in self.link.collect_maintenance(now_s) {
                let _ = self.socket.try_send(&dgram);
            }
        }

        fn is_connected(&self) -> bool {
            self.connected
        }

        fn stats(&self) -> TransportStats {
            self.link.transport_stats()
        }
    }

    enum WsServerMsg {
        Connected {
            conn_id: u32,
            remote_addr: String,
            tx: mpsc::UnboundedSender<Vec<u8>>,
        },
        Frame {
            conn_id: u32,
            channel: Channel,
            payload: Vec<u8>,
        },
        Disconnected {
            conn_id: u32,
            reason: String,
        },
    }

    pub struct WsServerTransport {
        local_addr: SocketAddr,
        rx: mpsc::UnboundedReceiver<WsServerMsg>,
        shutdown_tx: watch::Sender<bool>,
        peers: HashMap<u32, (mpsc::UnboundedSender<Vec<u8>>, TransportStats)>,
    }

    impl WsServerTransport {
        pub async fn bind(addr: &str) -> Result<Self, String> {
            let listener = TcpListener::bind(addr)
                .await
                .map_err(|e| format!("WS bind `{addr}` failed: {e}"))?;
            let local_addr = listener
                .local_addr()
                .map_err(|e| format!("WS local_addr failed: {e}"))?;
            let (tx, rx) = mpsc::unbounded_channel();
            let (shutdown_tx, mut shutdown_rx) = watch::channel(false);

            tokio::spawn(async move {
                let mut next_conn_id = 1u32;
                loop {
                    tokio::select! {
                        biased;
                        _ = shutdown_rx.changed() => {
                            if *shutdown_rx.borrow() {
                                break;
                            }
                        }
                        accepted = listener.accept() => {
                            let Ok((stream, peer_addr)) = accepted else {
                                break;
                            };
                            let conn_id = next_conn_id;
                            next_conn_id += 1;
                            let ev_tx = tx.clone();
                            let mut conn_shutdown = shutdown_rx.clone();
                            tokio::spawn(async move {
                                let Ok(ws_stream) = tokio_tungstenite::accept_async(stream).await else {
                                    return;
                                };
                                let (mut sink, mut stream) = ws_stream.split();
                                let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Vec<u8>>();
                                if ev_tx.send(WsServerMsg::Connected {
                                    conn_id,
                                    remote_addr: peer_addr.to_string(),
                                    tx: out_tx,
                                }).is_err() {
                                    return;
                                }

                                let reason = loop {
                                    tokio::select! {
                                        biased;
                                        _ = conn_shutdown.changed() => {
                                            if *conn_shutdown.borrow() {
                                                let _ = sink.close().await;
                                                break "server shutdown".to_string();
                                            }
                                        }
                                        maybe_out = out_rx.recv() => {
                                            match maybe_out {
                                                Some(frame) => {
                                                    if sink.send(Message::Binary(frame.into())).await.is_err() {
                                                        break "ws write error".to_string();
                                                    }
                                                }
                                                None => {
                                                    let _ = sink.close().await;
                                                    break "disconnected by server".to_string();
                                                }
                                            }
                                        }
                                        maybe_in = stream.next() => {
                                            match maybe_in {
                                                Some(Ok(Message::Binary(bytes))) => {
                                                    if bytes.len() >= 2
                                                        && let Ok(ch) = Channel::from_u8(bytes[0])
                                                    {
                                                        let _ = ev_tx.send(WsServerMsg::Frame {
                                                            conn_id,
                                                            channel: ch,
                                                            payload: bytes[1..].to_vec(),
                                                        });
                                                    }
                                                }
                                                Some(Ok(Message::Close(_))) | None => {
                                                    break "ws closed".to_string();
                                                }
                                                Some(Ok(_)) => {}
                                                Some(Err(e)) => {
                                                    break format!("ws error: {e}");
                                                }
                                            }
                                        }
                                    }
                                };
                                let _ = ev_tx.send(WsServerMsg::Disconnected { conn_id, reason });
                            });
                        }
                    }
                }
            });

            Ok(Self {
                local_addr,
                rx,
                shutdown_tx,
                peers: HashMap::new(),
            })
        }

        pub fn local_addr(&self) -> SocketAddr {
            self.local_addr
        }

        pub fn shutdown(&self) {
            let _ = self.shutdown_tx.send(true);
        }
    }

    impl Drop for WsServerTransport {
        fn drop(&mut self) {
            self.shutdown();
        }
    }

    impl ServerTransport for WsServerTransport {
        fn poll_events(&mut self, _now_s: f64) -> Vec<TransportEvent> {
            let mut events = Vec::new();
            while let Ok(msg) = self.rx.try_recv() {
                match msg {
                    WsServerMsg::Connected {
                        conn_id,
                        remote_addr,
                        tx,
                    } => {
                        self.peers.insert(conn_id, (tx, TransportStats::default()));
                        events.push(TransportEvent::Connected {
                            conn_id,
                            remote_addr,
                        });
                    }
                    WsServerMsg::Frame {
                        conn_id,
                        channel,
                        payload,
                    } => {
                        if let Some((_, st)) = self.peers.get_mut(&conn_id) {
                            st.packets_recv += 1;
                            st.bytes_recv += payload.len() as u64;
                        }
                        events.push(TransportEvent::Packet {
                            conn_id,
                            channel,
                            payload,
                        });
                    }
                    WsServerMsg::Disconnected { conn_id, reason } => {
                        self.peers.remove(&conn_id);
                        events.push(TransportEvent::Disconnected { conn_id, reason });
                    }
                }
            }
            events
        }

        fn send_to(
            &mut self,
            conn_id: u32,
            channel: Channel,
            payload: Vec<u8>,
            _now_s: f64,
        ) -> Result<(), String> {
            let (tx, st) = self
                .peers
                .get_mut(&conn_id)
                .ok_or_else(|| format!("unknown WS conn_id {conn_id}"))?;
            let mut frame = Vec::with_capacity(1 + payload.len());
            frame.push(channel as u8);
            frame.extend_from_slice(&payload);
            st.packets_sent += 1;
            st.bytes_sent += frame.len() as u64;
            tx.send(frame)
                .map_err(|_| "WS peer send channel closed".to_string())
        }

        fn disconnect(&mut self, conn_id: u32, _reason: &str) {
            self.peers.remove(&conn_id);
        }

        fn tick(&mut self, _now_s: f64) {}

        fn peer_stats(&self, conn_id: u32) -> Option<TransportStats> {
            self.peers.get(&conn_id).map(|(_, st)| *st)
        }
    }

    enum WsClientMsg {
        Frame(Channel, Vec<u8>),
        Closed,
    }

    pub struct WsClientTransport {
        out_tx: mpsc::UnboundedSender<Vec<u8>>,
        in_rx: mpsc::UnboundedReceiver<WsClientMsg>,
        shutdown_tx: watch::Sender<bool>,
        connected: bool,
        stats: TransportStats,
    }

    impl WsClientTransport {
        pub async fn connect(ws_url: &str) -> Result<Self, String> {
            let (ws_stream, _) = tokio_tungstenite::connect_async(ws_url)
                .await
                .map_err(|e| format!("WS connect `{ws_url}` failed: {e}"))?;
            let (mut sink, mut stream) = ws_stream.split();
            let (out_tx, mut out_rx) = mpsc::unbounded_channel::<Vec<u8>>();
            let (in_tx, in_rx) = mpsc::unbounded_channel::<WsClientMsg>();
            let (shutdown_tx, mut shutdown_rx) = watch::channel(false);

            tokio::spawn(async move {
                loop {
                    tokio::select! {
                        biased;
                        _ = shutdown_rx.changed() => {
                            if *shutdown_rx.borrow() {
                                let _ = sink.close().await;
                                break;
                            }
                        }
                        maybe_out = out_rx.recv() => {
                            match maybe_out {
                                Some(frame) => {
                                    if sink.send(Message::Binary(frame.into())).await.is_err() {
                                        break;
                                    }
                                }
                                None => {
                                    let _ = sink.close().await;
                                    break;
                                }
                            }
                        }
                        maybe_in = stream.next() => {
                            match maybe_in {
                                Some(Ok(Message::Binary(bytes))) => {
                                    if bytes.len() >= 2
                                        && let Ok(ch) = Channel::from_u8(bytes[0])
                                        && in_tx
                                            .send(WsClientMsg::Frame(ch, bytes[1..].to_vec()))
                                            .is_err()
                                    {
                                        break;
                                    }
                                }
                                Some(Ok(Message::Close(_))) | None | Some(Err(_)) => {
                                    let _ = in_tx.send(WsClientMsg::Closed);
                                    break;
                                }
                                Some(Ok(_)) => {}
                            }
                        }
                    }
                }
            });

            Ok(Self {
                out_tx,
                in_rx,
                shutdown_tx,
                connected: true,
                stats: TransportStats::default(),
            })
        }

        pub fn shutdown(&self) {
            let _ = self.shutdown_tx.send(true);
        }
    }

    impl Drop for WsClientTransport {
        fn drop(&mut self) {
            self.shutdown();
        }
    }

    impl ClientTransport for WsClientTransport {
        fn poll_recv(&mut self, _now_s: f64) -> Vec<(Channel, Vec<u8>)> {
            let mut out = Vec::new();
            while let Ok(msg) = self.in_rx.try_recv() {
                match msg {
                    WsClientMsg::Frame(ch, payload) => {
                        self.stats.packets_recv += 1;
                        self.stats.bytes_recv += payload.len() as u64;
                        out.push((ch, payload));
                    }
                    WsClientMsg::Closed => {
                        self.connected = false;
                    }
                }
            }
            out
        }

        fn send(&mut self, channel: Channel, payload: Vec<u8>, _now_s: f64) -> Result<(), String> {
            if !self.connected {
                return Err("WS client disconnected".to_string());
            }
            let mut frame = Vec::with_capacity(1 + payload.len());
            frame.push(channel as u8);
            frame.extend_from_slice(&payload);
            self.stats.packets_sent += 1;
            self.stats.bytes_sent += frame.len() as u64;
            self.out_tx
                .send(frame)
                .map_err(|_| "WS client channel closed".to_string())
        }

        fn tick(&mut self, _now_s: f64) {}

        fn is_connected(&self) -> bool {
            self.connected
        }

        fn stats(&self) -> TransportStats {
            self.stats
        }
    }
}
