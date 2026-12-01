//! Headless authoritative 100 Hz World server library (`WorldServer`).
//! Combines `UdpServerTransport` + `WsServerTransport` into a single `AuthoritativeWorld`
//! alongside an HTTP telemetry & fleet JSON endpoint.

pub mod http;

use crate::http::{FleetInstance, HealthResponse, InstancesResponse, SharedHttpState, serve_http};
use std::collections::HashMap;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant};
use tokio::net::TcpListener;
use tokio::sync::watch;
use wv_core::UNITS_PER_METRE;
use wv_core::bsp30::Bsp30World;
use wv_core::collision::CollisionWorld;
use wv_core::ecs::EcsWorld;
use wv_core::valve_map::{ParsedValveMap, populate_ecs_from_bsp};
use wv_core::wmap::WorldMap;
use wv_net::prediction::PHYSICS_TICK_HZ;
use wv_net::protocol::Channel;
use wv_net::server_sim::AuthoritativeWorld;
use wv_net::transport::native::{UdpServerTransport, WsServerTransport};
use wv_net::transport::{ServerTransport, TransportEvent, TransportStats};

#[derive(Clone, Debug)]
pub struct ServerConfig {
    pub bind_host: String,
    pub public_host: String,
    pub instance_id: String,
    pub role: String,
    pub udp_port: u16,
    pub ws_port: u16,
    pub http_port: u16,
    pub map: String,
    pub mode: String,
    pub workspace_root: Option<PathBuf>,
}

impl Default for ServerConfig {
    fn default() -> Self {
        Self {
            bind_host: "0.0.0.0".to_string(),
            public_host: "127.0.0.1".to_string(),
            instance_id: "world-1".to_string(),
            role: "world".to_string(),
            udp_port: 7777,
            ws_port: 7778,
            http_port: 7770,
            map: "hall".to_string(),
            mode: "world".to_string(),
            workspace_root: None,
        }
    }
}

pub struct WorldServerHandle {
    pub udp_addr: SocketAddr,
    pub ws_addr: SocketAddr,
    pub http_addr: SocketAddr,
    shutdown_tx: watch::Sender<bool>,
    tasks: Vec<tokio::task::JoinHandle<()>>,
}

impl WorldServerHandle {
    pub async fn shutdown(self) {
        let _ = self.shutdown_tx.send(true);
        for task in self.tasks {
            let _ = task.await;
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
enum TransportKind {
    Udp(u32),
    Ws(u32),
}

struct CompositeServerTransport {
    udp: UdpServerTransport,
    ws: WsServerTransport,
    next_global_id: u32,
    to_global: HashMap<TransportKind, u32>,
    to_inner: HashMap<u32, TransportKind>,
}

impl CompositeServerTransport {
    fn new(udp: UdpServerTransport, ws: WsServerTransport) -> Self {
        Self {
            udp,
            ws,
            next_global_id: 1,
            to_global: HashMap::new(),
            to_inner: HashMap::new(),
        }
    }

    fn alloc_or_get(&mut self, key: TransportKind) -> u32 {
        if let Some(&id) = self.to_global.get(&key) {
            return id;
        }
        let id = self.next_global_id;
        self.next_global_id += 1;
        self.to_global.insert(key, id);
        self.to_inner.insert(id, key);
        id
    }

    fn map_event(&mut self, is_udp: bool, ev: TransportEvent) -> TransportEvent {
        let mk = |raw_id: u32| {
            if is_udp {
                TransportKind::Udp(raw_id)
            } else {
                TransportKind::Ws(raw_id)
            }
        };
        match ev {
            TransportEvent::Connected {
                conn_id,
                remote_addr,
            } => {
                let gid = self.alloc_or_get(mk(conn_id));
                TransportEvent::Connected {
                    conn_id: gid,
                    remote_addr,
                }
            }
            TransportEvent::Packet {
                conn_id,
                channel,
                payload,
            } => {
                let gid = self.alloc_or_get(mk(conn_id));
                TransportEvent::Packet {
                    conn_id: gid,
                    channel,
                    payload,
                }
            }
            TransportEvent::Disconnected { conn_id, reason } => {
                let key = mk(conn_id);
                let gid = self.to_global.remove(&key).unwrap_or(0);
                self.to_inner.remove(&gid);
                TransportEvent::Disconnected {
                    conn_id: gid,
                    reason,
                }
            }
        }
    }

    fn shutdown(&self) {
        self.udp.shutdown();
        self.ws.shutdown();
    }
}

impl ServerTransport for CompositeServerTransport {
    fn poll_events(&mut self, now_s: f64) -> Vec<TransportEvent> {
        let mut out = Vec::new();
        for ev in self.udp.poll_events(now_s) {
            out.push(self.map_event(true, ev));
        }
        for ev in self.ws.poll_events(now_s) {
            out.push(self.map_event(false, ev));
        }
        out
    }

    fn send_to(
        &mut self,
        conn_id: u32,
        channel: Channel,
        payload: Vec<u8>,
        now_s: f64,
    ) -> Result<(), String> {
        match self.to_inner.get(&conn_id).copied() {
            Some(TransportKind::Udp(id)) => self.udp.send_to(id, channel, payload, now_s),
            Some(TransportKind::Ws(id)) => self.ws.send_to(id, channel, payload, now_s),
            None => Err(format!("unknown composite conn_id {conn_id}")),
        }
    }

    fn disconnect(&mut self, conn_id: u32, reason: &str) {
        if let Some(kind) = self.to_inner.remove(&conn_id) {
            self.to_global.remove(&kind);
            match kind {
                TransportKind::Udp(id) => self.udp.disconnect(id, reason),
                TransportKind::Ws(id) => self.ws.disconnect(id, reason),
            }
        }
    }

    fn tick(&mut self, now_s: f64) {
        self.udp.tick(now_s);
        self.ws.tick(now_s);
    }

    fn peer_stats(&self, conn_id: u32) -> Option<TransportStats> {
        match self.to_inner.get(&conn_id).copied()? {
            TransportKind::Udp(id) => self.udp.peer_stats(id),
            TransportKind::Ws(id) => self.ws.peer_stats(id),
        }
    }
}

pub struct WorldServer;

impl WorldServer {
    pub async fn start(config: ServerConfig) -> Result<WorldServerHandle, String> {
        let mut world = load_authoritative_world(
            &config.map,
            &config.mode,
            config.workspace_root.as_deref(),
        )?;

        let udp_bind = format!("{}:{}", config.bind_host, config.udp_port);
        let ws_bind = format!("{}:{}", config.bind_host, config.ws_port);
        let http_bind = format!("{}:{}", config.bind_host, config.http_port);

        let udp = UdpServerTransport::bind(&udp_bind).await?;
        let ws = WsServerTransport::bind(&ws_bind).await?;
        let http_listener = TcpListener::bind(&http_bind)
            .await
            .map_err(|e| format!("HTTP bind `{http_bind}` failed: {e}"))?;

        let udp_addr = udp.local_addr();
        let ws_addr = ws.local_addr();
        let http_addr = http_listener
            .local_addr()
            .map_err(|e| format!("HTTP local_addr failed: {e}"))?;

        let pid = std::process::id();
        let initial_rss = sample_rss_mb();

        let initial_state = build_http_state(
            &config,
            &world,
            udp_addr.port(),
            ws_addr.port(),
            pid,
            0.0,
            0.0,
            initial_rss,
        );
        let shared_http = Arc::new(RwLock::new(initial_state));

        let (shutdown_tx, mut tick_shutdown_rx) = watch::channel(false);
        let http_shutdown_rx = shutdown_tx.subscribe();

        let http_state_ref = Arc::clone(&shared_http);
        let http_task = tokio::spawn(async move {
            serve_http(http_listener, http_state_ref, http_shutdown_rx).await;
        });

        let sim_http_ref = Arc::clone(&shared_http);
        let sim_task = tokio::spawn(async move {
            let mut transport = CompositeServerTransport::new(udp, ws);
            let start = Instant::now();
            let mut last_human_at = start;
            let mut last_rss_at = start;
            let mut cached_rss = initial_rss;
            let mut interval = tokio::time::interval(Duration::from_millis(10));
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

            loop {
                tokio::select! {
                    biased;
                    _ = tick_shutdown_rx.changed() => {
                        if *tick_shutdown_rx.borrow() {
                            transport.shutdown();
                            break;
                        }
                    }
                    _ = interval.tick() => {
                        let tick_start = Instant::now();
                        let now_s = start.elapsed().as_secs_f64();
                        world.step_tick(0.01, &mut transport, now_s);
                        let tick_ms = tick_start.elapsed().as_secs_f32() * 1000.0;
                        world.record_tick_duration_ms(tick_ms);

                        let humans = world.human_count();
                        if humans > 0 {
                            last_human_at = tick_start;
                        }

                        if world.server_tick.is_multiple_of(10) {
                            if last_rss_at.elapsed() >= Duration::from_secs(2) {
                                cached_rss = sample_rss_mb();
                                last_rss_at = Instant::now();
                            }
                            let uptime_s = now_s;
                            let idle_s = if humans > 0 {
                                0.0
                            } else {
                                last_human_at.elapsed().as_secs_f64()
                            };
                            let next_state = build_http_state(
                                &config,
                                &world,
                                udp_addr.port(),
                                ws_addr.port(),
                                pid,
                                uptime_s,
                                idle_s,
                                cached_rss,
                            );
                            if let Ok(mut guard) = sim_http_ref.write() {
                                *guard = next_state;
                            }
                        }
                    }
                }
            }
        });

        Ok(WorldServerHandle {
            udp_addr,
            ws_addr,
            http_addr,
            shutdown_tx,
            tasks: vec![http_task, sim_task],
        })
    }
}

#[allow(clippy::too_many_arguments)]
fn build_http_state(
    config: &ServerConfig,
    world: &AuthoritativeWorld,
    udp_port: u16,
    ws_port: u16,
    pid: u32,
    uptime_s: f64,
    idle_s: f64,
    rss_mb: f64,
) -> SharedHttpState {
    let humans = world.human_count();
    let bots = world.bot_count();
    let telemetry = world.telemetry_snapshot(uptime_s, rss_mb);
    let round_state = if humans > 0 { "active" } else { "waiting" }.to_string();

    SharedHttpState {
        health: HealthResponse {
            ok: true,
            status: "running".to_string(),
            uptime_s,
            tick_hz: PHYSICS_TICK_HZ,
            players: humans,
            bots,
            map: world.map_name.clone(),
            instances: 1,
        },
        instances: InstancesResponse {
            ok: true,
            public_host: config.public_host.clone(),
            public_port: udp_port,
            ws_port,
            instances: vec![FleetInstance {
                id: config.instance_id.clone(),
                role: config.role.clone(),
                map: world.map_name.clone(),
                mode: world.mode.clone(),
                port: udp_port,
                ws_port,
                pid,
                status: "running".to_string(),
                always_on: true,
                players: humans,
                bots,
                round_state,
                uptime_s,
                idle_s,
                rss_mb,
                restarts: 0,
            }],
        },
        telemetry,
    }
}

pub fn load_authoritative_world(
    map_or_path: &str,
    mode: &str,
    workspace_root: Option<&Path>,
) -> Result<AuthoritativeWorld, String> {
    let path = resolve_map_path(map_or_path, workspace_root)?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext == "wmap" {
        let src = std::fs::read_to_string(&path)
            .map_err(|e| format!("failed reading `.wmap` `{}`: {e}", path.display()))?;
        let mut wmap = WorldMap::from_kv3_str(&src)?;
        if wmap.name.is_empty() || wmap.name == "untitled" {
            wmap.name = path
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or(map_or_path)
                .to_string();
        }
        return Ok(AuthoritativeWorld::from_wmap(wmap, mode));
    }
    let (map_name, ecs, collision) = load_level(map_or_path, workspace_root)?;
    Ok(AuthoritativeWorld::new(map_name, mode, ecs, collision))
}

pub fn load_level(
    map_or_path: &str,
    workspace_root: Option<&Path>,
) -> Result<(String, EcsWorld, CollisionWorld), String> {
    let path = resolve_map_path(map_or_path, workspace_root)?;
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    let map_name = path
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(map_or_path)
        .to_string();

    let mut ecs = EcsWorld::new();
    match ext.as_str() {
        "wmap" => {
            let src = std::fs::read_to_string(&path)
                .map_err(|e| format!("failed reading `.wmap` `{}`: {e}", path.display()))?;
            let wmap = WorldMap::from_kv3_str(&src)?;
            wmap.populate_ecs(&mut ecs);
            let name = if wmap.name.is_empty() || wmap.name == "untitled" {
                map_name
            } else {
                wmap.name.clone()
            };
            Ok((name, ecs, wmap.to_collision_world()))
        }
        "map" => {
            let src = std::fs::read_to_string(&path)
                .map_err(|e| format!("failed reading `.map` `{}`: {e}", path.display()))?;
            let parsed = ParsedValveMap::parse(&src)?;
            parsed.populate_ecs(&mut ecs, UNITS_PER_METRE);
            Ok((map_name, ecs, parsed.into_collision_world()))
        }
        "bsp" => {
            let bytes = std::fs::read(&path)
                .map_err(|e| format!("failed reading `.bsp` `{}`: {e}", path.display()))?;
            let bsp = Bsp30World::parse(&bytes)?;
            let upm = if matches!(map_name.as_str(), "hall" | "surf" | "systems-garden") {
                60.0
            } else {
                UNITS_PER_METRE
            };
            populate_ecs_from_bsp(&bsp, &mut ecs, upm);
            Ok((map_name, ecs, CollisionWorld::Bsp(bsp.collision)))
        }
        other => Err(format!("unsupported level extension `.{other}`")),
    }
}

pub fn resolve_map_path(
    map_or_path: &str,
    explicit_root: Option<&Path>,
) -> Result<PathBuf, String> {
    let direct = PathBuf::from(map_or_path);
    if direct.exists() {
        return Ok(direct);
    }

    let mut roots = Vec::new();
    if let Some(r) = explicit_root {
        roots.push(r.to_path_buf());
    }
    if let Ok(cwd) = std::env::current_dir() {
        roots.push(cwd);
    }
    if let Some(manifest_root) = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(Path::parent)
    {
        roots.push(manifest_root.to_path_buf());
    }

    let clean = map_or_path
        .trim_end_matches(".wmap")
        .trim_end_matches(".map")
        .trim_end_matches(".bsp");
    let candidates = [
        format!("assets/world/maps/{clean}.wmap"),
        format!("apps/world/content/{clean}.bsp"),
        format!("apps/world/content/{clean}.map"),
        map_or_path.to_string(),
    ];

    for root in roots {
        for rel in &candidates {
            let candidate = root.join(rel);
            if candidate.exists() {
                return Ok(candidate);
            }
        }
    }
    Err(format!("could not locate map or bsp `{map_or_path}`"))
}

fn sample_rss_mb() -> f64 {
    #[cfg(target_os = "linux")]
    {
        if let Ok(status) = std::fs::read_to_string("/proc/self/status") {
            for line in status.lines() {
                if let Some(rest) = line.strip_prefix("VmRSS:") {
                    if let Some(kb_str) = rest.split_whitespace().next() {
                        if let Ok(kb) = kb_str.parse::<f64>() {
                            return kb / 1024.0;
                        }
                    }
                }
            }
        }
        0.0
    }
    #[cfg(target_os = "macos")]
    {
        let pid = std::process::id().to_string();
        if let Ok(out) = std::process::Command::new("ps")
            .args(["-o", "rss=", "-p", &pid])
            .output()
            && out.status.success()
            && let Ok(kb) = String::from_utf8_lossy(&out.stdout).trim().parse::<f64>()
        {
            return kb / 1024.0;
        }
        0.0
    }
    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        0.0
    }
}
