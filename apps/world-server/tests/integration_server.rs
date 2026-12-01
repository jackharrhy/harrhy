use std::path::PathBuf;
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use world_server::{ServerConfig, WorldServer, load_level, resolve_map_path};
use wv_core::collision::{CollisionMask, CollisionWorld};
use wv_core::schmovement::{GoldSrcMovementConfig, GoldSrcMovementInput};
use wv_core::wmap::{BrushOp, BrushShape, WorldBrush};
use wv_core::{UNITS_PER_METRE, Vec3};
use wv_net::client::{ClientConnectionState, NetClient};
use wv_net::transport::ClientTransport;
use wv_net::transport::native::{UdpClientTransport, WsClientTransport};

const WORLD_UNITS_PER_METRE: f32 = UNITS_PER_METRE;

fn workspace_root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .to_path_buf()
}

fn hall_collision() -> CollisionWorld {
    let (_, _, col) = load_level("hall", Some(&workspace_root())).unwrap();
    col
}

async fn http_raw(addr: std::net::SocketAddr, raw_req: &str) -> (String, String) {
    let mut stream = TcpStream::connect(addr).await.unwrap();
    stream.write_all(raw_req.as_bytes()).await.unwrap();
    stream.shutdown().await.unwrap();
    let mut raw = Vec::new();
    stream.read_to_end(&mut raw).await.unwrap();
    let text = String::from_utf8_lossy(&raw).to_string();
    let (head, body) = text.split_once("\r\n\r\n").unwrap();
    (head.to_string(), body.to_string())
}

async fn http_get(addr: std::net::SocketAddr, path: &str) -> (String, String) {
    let req = format!("GET {path} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
    http_raw(addr, &req).await
}

async fn run_two_client_scenario<T1: ClientTransport, T2: ClientTransport>(
    mut t1: T1,
    mut t2: T2,
    col: &CollisionWorld,
) -> (NetClient, NetClient, T1, T2) {
    let mut c1 = NetClient::new(GoldSrcMovementConfig::surf(), WORLD_UNITS_PER_METRE);
    let mut c2 = NetClient::new(GoldSrcMovementConfig::surf(), WORLD_UNITS_PER_METRE);
    let start = Instant::now();

    c1.connect_handshake(&mut t1, "player_one", 0.0).unwrap();
    let mut interval = tokio::time::interval(Duration::from_millis(10));
    let mut c1_ready = false;
    for _ in 0..150 {
        interval.tick().await;
        let now_s = start.elapsed().as_secs_f64();
        c1.poll(&mut t1, col, now_s, 0.01);
        if c1.state == ClientConnectionState::Connected {
            c1_ready = true;
            break;
        }
    }
    assert!(c1_ready, "client 1 must complete handshake");

    c2.connect_handshake(&mut t2, "player_two", start.elapsed().as_secs_f64())
        .unwrap();

    // 1. Wait until both complete handshake and see each other
    let mut connected = false;
    for _ in 0..150 {
        interval.tick().await;
        let now_s = start.elapsed().as_secs_f64();
        c1.poll(&mut t1, col, now_s, 0.01);
        c2.poll(&mut t2, col, now_s, 0.01);
        if c1.state == ClientConnectionState::Connected
            && c2.state == ClientConnectionState::Connected
            && !c1.remote_players.is_empty()
            && !c2.remote_players.is_empty()
        {
            connected = true;
            break;
        }
    }
    assert!(connected, "both clients must handshake and receive world bulk");

    let p1_initial = c1.predictor.sim_state.origin;
    let p2_id = c2.local_peer_id.unwrap();
    let p1_id = c1.local_peer_id.unwrap();
    assert_ne!(p1_id, p2_id);

    // 2. Move + jump for 60 ticks (0.6s)
    for tick in 0..60 {
        interval.tick().await;
        let now_s = start.elapsed().as_secs_f64();
        let yaw = c1.predictor.yaw;
        c1.step_input_tick(
            &mut t1,
            GoldSrcMovementInput {
                forward: 1.0,
                side: 0.0,
                yaw,
                jump: tick == 10,
                speed_scale: 1.0,
            },
            0.0,
            col,
            now_s,
        )
        .unwrap();
        c2.step_input_tick(
            &mut t2,
            GoldSrcMovementInput {
                forward: 0.0,
                side: 0.5,
                yaw: 0.0,
                jump: false,
                speed_scale: 1.0,
            },
            0.0,
            col,
            now_s,
        )
        .unwrap();
        c1.poll(&mut t1, col, now_s, 0.01);
        c2.poll(&mut t2, col, now_s, 0.01);
    }

    // Wait briefly for 30 Hz WorldBatch interpolation to catch up on client 2
    for _ in 0..35 {
        interval.tick().await;
        let now_s = start.elapsed().as_secs_f64();
        c1.poll(&mut t1, col, now_s, 0.01);
        c2.poll(&mut t2, col, now_s, 0.01);
    }

    let p1_moved = (c1.predictor.sim_state.origin - p1_initial).len();
    assert!(p1_moved > 20.0, "client 1 must move locally ({p1_moved})");
    let p1_on_c2 = c2.remote_players.get(&p1_id).unwrap().pos;
    assert!(
        (p1_on_c2 - p1_initial).len() > 5.0,
        "client 2 must observe client 1 movement via WorldBatch"
    );

    (c1, c2, t1, t2)
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn two_client_udp_movement_reconciliation_and_http_telemetry() {
    let cfg = ServerConfig {
        bind_host: "127.0.0.1".to_string(),
        public_host: "127.0.0.1".to_string(),
        udp_port: 0,
        ws_port: 0,
        http_port: 0,
        map: "hall".to_string(),
        mode: "world".to_string(),
        workspace_root: Some(workspace_root()),
        ..ServerConfig::default()
    };
    let handle = WorldServer::start(cfg).await.unwrap();
    let col = hall_collision();

    let t1 = UdpClientTransport::connect(&handle.udp_addr.to_string())
        .await
        .unwrap();
    let t2 = UdpClientTransport::connect(&handle.udp_addr.to_string())
        .await
        .unwrap();

    let (_c1, _c2, t1, t2) = run_two_client_scenario(t1, t2, &col).await;

    // Wait slightly past 1 Hz PeerStats flush so /telemetry has peer metrics
    tokio::time::sleep(Duration::from_millis(250)).await;

    // Check HTTP /health, /instances, /telemetry
    let (h_head, h_body) = http_get(handle.http_addr, "/health").await;
    assert!(h_head.contains("Access-Control-Allow-Origin: *"));
    assert!(h_head.contains("Cache-Control: no-store"));
    let health: serde_json::Value = serde_json::from_str(&h_body).unwrap();
    assert_eq!(health["ok"], true);
    assert_eq!(health["tick_hz"], 100);
    assert_eq!(health["players"], 2);
    assert_eq!(health["map"], "hall");

    let (_, i_body) = http_get(handle.http_addr, "/instances").await;
    let instances: serde_json::Value = serde_json::from_str(&i_body).unwrap();
    assert_eq!(instances["ok"], true);
    assert_eq!(instances["public_port"], handle.udp_addr.port());
    assert_eq!(instances["ws_port"], handle.ws_addr.port());
    let inst = &instances["instances"][0];
    assert_eq!(inst["status"], "running");
    assert_eq!(inst["players"], 2);
    assert_eq!(inst["round_state"], "active");

    let (_, t_body) = http_get(handle.http_addr, "/telemetry").await;
    let tel: serde_json::Value = serde_json::from_str(&t_body).unwrap();
    assert_eq!(tel["server_health"]["humans"], 2);
    assert_eq!(tel["server_health"]["tick_hz"], 100);
    assert!(tel["net_health"]["rtt_avg_ms"].is_f64());

    drop(t1);
    drop(t2);
    handle.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn udp_and_websocket_crossplay_clients_share_world() {
    let cfg = ServerConfig {
        bind_host: "127.0.0.1".to_string(),
        public_host: "127.0.0.1".to_string(),
        udp_port: 0,
        ws_port: 0,
        http_port: 0,
        map: "hall".to_string(),
        mode: "world".to_string(),
        workspace_root: Some(workspace_root()),
        ..ServerConfig::default()
    };
    let handle = WorldServer::start(cfg).await.unwrap();
    let col = hall_collision();
    let ws_url = format!("ws://{}", handle.ws_addr);

    let t_udp = UdpClientTransport::connect(&handle.udp_addr.to_string())
        .await
        .unwrap();
    let t_ws = WsClientTransport::connect(&ws_url).await.unwrap();

    let (_c1, _c2, t_udp, t_ws) = run_two_client_scenario(t_udp, t_ws, &col).await;

    drop(t_udp);
    drop(t_ws);
    handle.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn two_client_websocket_movement_reconciliation() {
    let cfg = ServerConfig {
        bind_host: "127.0.0.1".to_string(),
        public_host: "127.0.0.1".to_string(),
        udp_port: 0,
        ws_port: 0,
        http_port: 0,
        map: "hall".to_string(),
        mode: "world".to_string(),
        workspace_root: Some(workspace_root()),
        ..ServerConfig::default()
    };
    let handle = WorldServer::start(cfg).await.unwrap();
    let col = hall_collision();
    let ws_url = format!("ws://{}", handle.ws_addr);

    let t1 = WsClientTransport::connect(&ws_url).await.unwrap();
    let t2 = WsClientTransport::connect(&ws_url).await.unwrap();

    let (_c1, _c2, t1, t2) = run_two_client_scenario(t1, t2, &col).await;

    drop(t1);
    drop(t2);
    handle.shutdown().await;
}

#[test]
fn loads_world_bsp30_levels_for_world_server() {
    let root = workspace_root();
    for name in ["hall", "surf", "systems-garden"] {
        let (loaded_name, ecs, _col) = load_level(name, Some(&root)).unwrap();
        assert_eq!(loaded_name, name);
        assert!(!ecs.world.is_empty(), "{name} should populate ECS");
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn regression_http_strict_method_and_eof_headers() {
    let cfg = ServerConfig {
        bind_host: "127.0.0.1".to_string(),
        public_host: "127.0.0.1".to_string(),
        udp_port: 0,
        ws_port: 0,
        http_port: 0,
        map: "hall".to_string(),
        mode: "world".to_string(),
        workspace_root: Some(workspace_root()),
        ..ServerConfig::default()
    };
    let handle = WorldServer::start(cfg).await.unwrap();

    // GET /health -> 200 OK
    let (head, body) = http_get(handle.http_addr, "/health").await;
    assert!(head.starts_with("HTTP/1.1 200 OK"), "{head}");
    assert!(head.contains("Access-Control-Allow-Origin: *"));
    let v: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(v["ok"], true);

    // POST /health -> 405 Method Not Allowed (JSON + CORS)
    let (post_head, post_body) = http_raw(
        handle.http_addr,
        "POST /health HTTP/1.1\r\nHost: localhost\r\nContent-Length: 0\r\n\r\n",
    )
    .await;
    assert!(post_head.starts_with("HTTP/1.1 405 Method Not Allowed"), "{post_head}");
    assert!(post_head.contains("Access-Control-Allow-Origin: *"));
    assert!(post_head.contains("Allow: GET, OPTIONS"));
    let pv: serde_json::Value = serde_json::from_str(&post_body).unwrap();
    assert_eq!(pv["ok"], false);

    // Truncated GET + EOF lacking \r\n\r\n -> 400 Bad Request (JSON + CORS)
    let (trunc_head, trunc_body) = http_raw(handle.http_addr, "GET /health HTTP/1.1\r\n").await;
    assert!(trunc_head.starts_with("HTTP/1.1 400 Bad Request"), "{trunc_head}");
    assert!(trunc_head.contains("Access-Control-Allow-Origin: *"));
    let tv: serde_json::Value = serde_json::from_str(&trunc_body).unwrap();
    assert_eq!(tv["ok"], false);

    handle.shutdown().await;
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn regression_live_udp_spoofed_u32_max_does_not_desync() {
    use wv_net::protocol::{Channel, ClientPacket, InputTick};

    let cfg = ServerConfig {
        bind_host: "127.0.0.1".to_string(),
        public_host: "127.0.0.1".to_string(),
        udp_port: 0,
        ws_port: 0,
        http_port: 0,
        map: "hall".to_string(),
        mode: "world".to_string(),
        workspace_root: Some(workspace_root()),
        ..ServerConfig::default()
    };
    let handle = WorldServer::start(cfg).await.unwrap();
    let col = hall_collision();

    let mut t_evil = UdpClientTransport::connect(&handle.udp_addr.to_string())
        .await
        .unwrap();
    let mut t_obs = UdpClientTransport::connect(&handle.udp_addr.to_string())
        .await
        .unwrap();
    let mut c_evil = NetClient::new(GoldSrcMovementConfig::surf(), WORLD_UNITS_PER_METRE);
    let mut c_obs = NetClient::new(GoldSrcMovementConfig::surf(), WORLD_UNITS_PER_METRE);
    let start = Instant::now();
    let mut interval = tokio::time::interval(Duration::from_millis(10));

    c_evil.connect_handshake(&mut t_evil, "evil", 0.0).unwrap();
    c_obs.connect_handshake(&mut t_obs, "observer", 0.0).unwrap();

    let mut connected = false;
    for _ in 0..150 {
        interval.tick().await;
        let now_s = start.elapsed().as_secs_f64();
        c_evil.poll(&mut t_evil, &col, now_s, 0.01);
        c_obs.poll(&mut t_obs, &col, now_s, 0.01);
        if c_evil.state == ClientConnectionState::Connected
            && c_obs.state == ClientConnectionState::Connected
            && !c_obs.remote_players.is_empty()
        {
            connected = true;
            break;
        }
    }
    assert!(connected);
    let evil_id = c_evil.local_peer_id.unwrap();
    let evil_start = c_evil.predictor.sim_state.origin;
    let evil_yaw = c_evil.predictor.yaw;

    // Inject spoofed u32::MAX tick bundle directly on the wire
    let spoof = ClientPacket::InputBundle {
        inputs: vec![InputTick {
            tick: u32::MAX,
            forward: 1.0,
            side: 0.0,
            jump: false,
            yaw: evil_yaw,
            pitch: 0.0,
        }],
    };
    t_evil
        .send(Channel::UnreliableOrdered, spoof.encode(), start.elapsed().as_secs_f64())
        .unwrap();

    // Send 60 normal forward ticks 1..=60
    for _ in 0..60 {
        interval.tick().await;
        let now_s = start.elapsed().as_secs_f64();
        c_evil
            .step_input_tick(
                &mut t_evil,
                GoldSrcMovementInput {
                    forward: 1.0,
                    side: 0.0,
                    yaw: evil_yaw,
                    jump: false,
                    speed_scale: 1.0,
                },
                0.0,
                &col,
                now_s,
            )
            .unwrap();
        c_evil.poll(&mut t_evil, &col, now_s, 0.01);
        c_obs.poll(&mut t_obs, &col, now_s, 0.01);
    }
    for _ in 0..35 {
        interval.tick().await;
        let now_s = start.elapsed().as_secs_f64();
        c_evil.poll(&mut t_evil, &col, now_s, 0.01);
        c_obs.poll(&mut t_obs, &col, now_s, 0.01);
    }

    let evil_local_moved = (c_evil.predictor.sim_state.origin - evil_start).len();
    let evil_obs_pos = c_obs.remote_players.get(&evil_id).unwrap().pos;
    let evil_obs_moved = (evil_obs_pos - evil_start).len();
    let desync_m =
        (c_evil.predictor.sim_state.origin - evil_obs_pos).len() / WORLD_UNITS_PER_METRE;
    assert!(evil_local_moved > 50.0, "evil moved {evil_local_moved}");
    assert!(evil_obs_moved > 50.0, "observer must see evil move ({evil_obs_moved})");
    assert!(desync_m < 1.0, "desync must be small ({desync_m}m)");

    drop(t_evil);
    drop(t_obs);
    handle.shutdown().await;
}

#[test]
fn resolves_wmap_rooms_first_for_world_server() {
    let root = workspace_root();
    for name in ["hall", "surf", "systems-garden"] {
        let path = resolve_map_path(name, Some(&root)).unwrap();
        assert_eq!(
            path.extension().and_then(|e| e.to_str()),
            Some("wmap"),
            "{name} should resolve to .wmap first, got {}",
            path.display()
        );
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn live_world_server_coopedit_udp_ws_cursors_and_late_join_wmap_sync() {
    let cfg = ServerConfig {
        bind_host: "127.0.0.1".to_string(),
        public_host: "127.0.0.1".to_string(),
        udp_port: 0,
        ws_port: 0,
        http_port: 0,
        map: "hall".to_string(),
        mode: "world".to_string(),
        workspace_root: Some(workspace_root()),
        ..ServerConfig::default()
    };
    let handle = WorldServer::start(cfg).await.unwrap();
    let col = hall_collision();
    let ws_url = format!("ws://{}", handle.ws_addr);

    // Client A over UDP, Client B over WebSocket
    let mut t_a = UdpClientTransport::connect(&handle.udp_addr.to_string())
        .await
        .unwrap();
    let mut t_b = WsClientTransport::connect(&ws_url).await.unwrap();
    let mut c_a = NetClient::new(GoldSrcMovementConfig::surf(), WORLD_UNITS_PER_METRE);
    let mut c_b = NetClient::new(GoldSrcMovementConfig::surf(), WORLD_UNITS_PER_METRE);

    let start = Instant::now();
    let mut interval = tokio::time::interval(Duration::from_millis(10));
    c_a.connect_handshake(&mut t_a, "alice_udp", 0.0).unwrap();
    c_b.connect_handshake(&mut t_b, "bob_ws", 0.0).unwrap();

    let mut ready = false;
    for _ in 0..150 {
        interval.tick().await;
        let now_s = start.elapsed().as_secs_f64();
        c_a.poll(&mut t_a, &col, now_s, 0.01);
        c_b.poll(&mut t_b, &col, now_s, 0.01);
        if c_a.state == ClientConnectionState::Connected
            && c_b.state == ClientConnectionState::Connected
            && c_a.wmap.is_some()
            && c_b.wmap.is_some()
        {
            ready = true;
            break;
        }
    }
    assert!(ready, "both UDP and WS clients must receive initial WmapSync");
    assert_eq!(c_a.wmap_rev, 1);
    assert_eq!(c_b.wmap_rev, 1);

    // Client A places + face-pulls a brush and broadcasts 15Hz EditCursor
    let new_id = c_a.wmap.as_ref().unwrap().next_brush_id();
    let brush = WorldBrush {
        id: new_id,
        shape: BrushShape::Box,
        mins: Vec3::new(-40.0, -40.0, 0.0),
        maxs: Vec3::new(40.0, 40.0, 48.0),
        material: "brick".to_string(),
        tint: [1.0, 1.0, 1.0, 1.0],
        collision_mask: CollisionMask::ALL,
    };
    let now_s = start.elapsed().as_secs_f64();
    c_a.send_brush_op(&mut t_a, BrushOp::Place(brush), now_s)
        .unwrap();
    c_a.send_brush_op(
        &mut t_a,
        BrushOp::FacePull {
            id: new_id,
            face: 5,
            delta: 24.0,
        },
        now_s,
    )
    .unwrap();
    let cursor_pos = Vec3::new(16.0, 24.0, 72.0);
    c_a.send_edit_cursor(&mut t_a, cursor_pos, true, now_s)
        .unwrap();

    let mut synced = false;
    for _ in 0..150 {
        interval.tick().await;
        let now_s = start.elapsed().as_secs_f64();
        c_a.poll(&mut t_a, &col, now_s, 0.01);
        c_b.poll(&mut t_b, &col, now_s, 0.01);
        if c_a.wmap_rev == 3 && c_b.wmap_rev == 3 && !c_b.remote_cursor_list().is_empty() {
            synced = true;
            break;
        }
    }
    assert!(
        synced,
        "Client B must receive BrushOpApplied (rev 3) and remote EditCursor (rev_a={}, rev_b={}, cursors={})",
        c_a.wmap_rev,
        c_b.wmap_rev,
        c_b.remote_cursor_list().len()
    );

    let b_brush = c_b.wmap.as_ref().unwrap().brush(new_id).unwrap();
    assert!((b_brush.maxs.z - 72.0).abs() < 1e-3);
    let b_cursors = c_b.remote_cursor_list();
    assert_eq!(b_cursors[0].0, c_a.local_peer_id.unwrap());
    assert!((b_cursors[0].1 - cursor_pos).len() < 1e-3);

    // Late-joining Client C connects over WebSocket and receives WmapSync with Client A's brush!
    let mut t_c = WsClientTransport::connect(&ws_url).await.unwrap();
    let mut c_c = NetClient::new(GoldSrcMovementConfig::surf(), WORLD_UNITS_PER_METRE);
    c_c.connect_handshake(&mut t_c, "charlie_late", start.elapsed().as_secs_f64())
        .unwrap();

    let mut c_synced = false;
    for _ in 0..150 {
        interval.tick().await;
        let now_s = start.elapsed().as_secs_f64();
        c_c.poll(&mut t_c, &col, now_s, 0.01);
        if c_c.state == ClientConnectionState::Connected && c_c.wmap.is_some() {
            c_synced = true;
            break;
        }
    }
    assert!(c_synced, "late-joining Client C must receive WmapSync");
    assert_eq!(c_c.wmap_rev, 3);
    let c_brush = c_c
        .wmap
        .as_ref()
        .unwrap()
        .brush(new_id)
        .expect("late-joining Client C must see Client A's brush in WmapSync");
    assert!((c_brush.maxs.z - 72.0).abs() < 1e-3);

    drop(t_a);
    drop(t_b);
    drop(t_c);
    handle.shutdown().await;
}
