//! Background HTTP server-browser fetcher and live UDP/WebSocket `NetClient` session bridge.

use serde::Deserialize;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream, ToSocketAddrs};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use wv_core::collision::CollisionWorld;
use wv_core::ecs::EcsWorld;
use wv_core::schmovement::{GoldSrcMovementConfig, GoldSrcMovementInput};
use wv_core::wmap::BrushOp;
use wv_core::Vec3;
use wv_net::client::{ClientConnectionState, NetClient};
use wv_net::protocol::FootAction;
use wv_net::server_sim::TelemetrySnapshot;
use wv_net::transport::ClientTransport;
use wv_net::transport::native::{UdpClientTransport, WsClientTransport};

#[derive(Clone, Debug, Deserialize)]
pub struct FleetInstanceInfo {
    pub id: String,
    pub role: String,
    pub map: String,
    pub mode: String,
    pub port: u16,
    pub ws_port: u16,
    pub status: String,
    pub players: usize,
    pub bots: usize,
    pub round_state: String,
}

#[derive(Clone, Debug, Deserialize)]
pub struct InstancesPayload {
    pub ok: bool,
    pub public_host: String,
    pub public_port: u16,
    pub ws_port: u16,
    pub instances: Vec<FleetInstanceInfo>,
}

#[derive(Clone, Debug, Default)]
pub struct ServerBrowserSnapshot {
    pub endpoint: String,
    pub loading: bool,
    pub error: Option<String>,
    pub public_host: String,
    pub instances: Vec<FleetInstanceInfo>,
    pub telemetry: Option<TelemetrySnapshot>,
    pub revision: u64,
}

pub fn spawn_server_browser_refresh(
    shared: Arc<Mutex<ServerBrowserSnapshot>>,
    endpoint: String,
    wake_cb: Option<Box<dyn FnOnce() + Send>>,
) {
    {
        if let Ok(mut g) = shared.lock() {
            g.loading = true;
            g.endpoint = endpoint.clone();
            g.error = None;
            g.revision += 1;
        }
    }
    std::thread::spawn(move || {
        let host_port = normalize_http_host_port(&endpoint);
        let inst_res = http_get_json::<InstancesPayload>(&host_port, "/instances");
        let telem_res = http_get_json::<TelemetrySnapshot>(&host_port, "/telemetry");

        if let Ok(mut g) = shared.lock() {
            g.loading = false;
            g.revision += 1;
            match inst_res {
                Ok(payload) => {
                    g.public_host = payload.public_host;
                    g.instances = payload.instances;
                    g.error = None;
                }
                Err(err) => {
                    g.instances.clear();
                    g.error = Some(err);
                }
            }
            if let Ok(telem) = telem_res {
                g.telemetry = Some(telem);
            }
        }
        if let Some(wake) = wake_cb {
            wake();
        }
    });
}

fn normalize_http_host_port(raw: &str) -> String {
    let trimmed = raw
        .trim()
        .strip_prefix("http://")
        .or_else(|| raw.trim().strip_prefix("https://"))
        .unwrap_or(raw.trim());
    let host_part = trimmed.split('/').next().unwrap_or("127.0.0.1:7770");
    if host_part.contains(':') {
        host_part.to_string()
    } else {
        format!("{host_part}:7770")
    }
}

fn http_get_json<T: for<'de> Deserialize<'de>>(host_port: &str, path: &str) -> Result<T, String> {
    let addr: SocketAddr = host_port
        .to_socket_addrs()
        .map_err(|e| format!("resolve `{host_port}`: {e}"))?
        .next()
        .ok_or_else(|| format!("no address for `{host_port}`"))?;
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(700))
        .map_err(|e| format!("connect `{host_port}`: {e}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));

    let req = format!(
        "GET {path} HTTP/1.1\r\nHost: {host_port}\r\nAccept: application/json\r\nConnection: close\r\n\r\n"
    );
    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("write `{path}`: {e}"))?;

    let mut raw = Vec::with_capacity(4096);
    stream
        .read_to_end(&mut raw)
        .map_err(|e| format!("read `{path}`: {e}"))?;
    let text = String::from_utf8_lossy(&raw);
    let Some((_, body)) = text.split_once("\r\n\r\n") else {
        return Err(format!("malformed HTTP response from `{host_port}{path}`"));
    };
    serde_json::from_str::<T>(body.trim())
        .map_err(|e| format!("JSON parse `{path}`: {e}"))
}

pub struct ActiveNetSession {
    pub addr: String,
    pub client: NetClient,
    transport: Box<dyn ClientTransport + Send>,
    _runtime: Option<tokio::runtime::Runtime>,
}

impl ActiveNetSession {
    pub fn connect(
        addr: &str,
        config: GoldSrcMovementConfig,
        units_per_metre: f32,
        now_s: f64,
    ) -> Result<Self, String> {
        let trimmed = addr.trim();
        let rt = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(2)
            .enable_all()
            .build()
            .map_err(|e| format!("tokio runtime error: {e}"))?;

        let transport: Box<dyn ClientTransport + Send> =
            if trimmed.starts_with("ws://") || trimmed.starts_with("wss://") {
                let ws = rt.block_on(WsClientTransport::connect(trimmed))?;
                Box::new(ws)
            } else {
                let target = trimmed.strip_prefix("udp://").unwrap_or(trimmed);
                let udp = rt.block_on(UdpClientTransport::connect(target))?;
                Box::new(udp)
            };

        let mut session = Self {
            addr: trimmed.to_string(),
            client: NetClient::new(config, units_per_metre),
            transport,
            _runtime: Some(rt),
        };
        session
            .client
            .connect_handshake(session.transport.as_mut(), "player", now_s)?;
        Ok(session)
    }

    pub fn poll(
        &mut self,
        collision: &CollisionWorld,
        now_s: f64,
        render_dt: f32,
    ) {
        self.client
            .poll(self.transport.as_mut(), collision, now_s, render_dt);
    }

    pub fn step_input_tick(
        &mut self,
        input: GoldSrcMovementInput,
        pitch: f32,
        collision: &CollisionWorld,
        now_s: f64,
    ) -> Result<(), String> {
        self.client
            .step_input_tick(self.transport.as_mut(), input, pitch, collision, now_s)
    }

    pub fn send_action(&mut self, action: FootAction, aim_dir: Vec3, now_s: f64) -> Result<(), String> {
        self.client
            .send_action(self.transport.as_mut(), action, aim_dir, now_s)
    }

    pub fn send_console_cmd(&mut self, cmd: &str, now_s: f64) -> Result<(), String> {
        self.client
            .send_console_cmd(self.transport.as_mut(), cmd, now_s)
    }

    pub fn send_brush_op(&mut self, op: BrushOp, now_s: f64) -> Result<(), String> {
        self.client
            .send_brush_op(self.transport.as_mut(), op, now_s)
    }

    pub fn send_undo(&mut self, now_s: f64) -> Result<(), String> {
        self.client
            .send_coopedit_undo(self.transport.as_mut(), now_s)
    }

    pub fn send_redo(&mut self, now_s: f64) -> Result<(), String> {
        self.client
            .send_coopedit_redo(self.transport.as_mut(), now_s)
    }

    pub fn send_edit_cursor(&mut self, pos: Vec3, active: bool, now_s: f64) -> Result<(), String> {
        self.client
            .send_edit_cursor(self.transport.as_mut(), pos, active, now_s)
    }

    pub fn send_pool_shot(
        &mut self,
        table_id: u32,
        angle: f32,
        power: f32,
        now_s: f64,
    ) -> Result<(), String> {
        self.client
            .send_pool_shot(self.transport.as_mut(), table_id, angle, power, now_s)
    }

    pub fn send_pool_place_cue(
        &mut self,
        table_id: u32,
        x: f32,
        z: f32,
        now_s: f64,
    ) -> Result<(), String> {
        self.client
            .send_pool_place_cue(self.transport.as_mut(), table_id, x, z, now_s)
    }

    pub fn send_pool_rerack(&mut self, table_id: u32, now_s: f64) -> Result<(), String> {
        self.client
            .send_pool_rerack(self.transport.as_mut(), table_id, now_s)
    }

    pub fn send_pool_toggle_bot(&mut self, table_id: u32, now_s: f64) -> Result<(), String> {
        self.client
            .send_pool_toggle_bot(self.transport.as_mut(), table_id, now_s)
    }

    pub fn apply_pool_syncs(&mut self, ecs: &mut EcsWorld) -> bool {
        self.client.apply_pool_syncs(ecs)
    }

    pub fn take_portal_transition(&mut self) -> Option<(String, Option<String>)> {
        self.client.take_portal_transition()
    }

    pub fn status_label(&self) -> String {
        match &self.client.state {
            ClientConnectionState::Disconnected => "DISC".to_string(),
            ClientConnectionState::Connecting => format!("CONN {}", self.addr),
            ClientConnectionState::Rejected(r) => format!("REJECTED: {r}"),
            ClientConnectionState::Connected => {
                let st = &self.client.stats;
                let hiccup = self.client.probe.overall_hiccup_pct();
                format!(
                    "NET {} | rtt {:.0}ms jit {:.0}ms loss {:.1}% | hiccup {:.1}%",
                    self.addr,
                    st.rtt_avg_ms,
                    st.jitter_ms,
                    st.loss_pct,
                    hiccup,
                )
            }
        }
    }
}
