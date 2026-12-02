use std::path::PathBuf;
use wv_core::Vec3;
use wv_core::collision::CollisionMask;
use wv_core::schmovement::{GoldSrcMovementConfig, GoldSrcMovementInput};
use wv_core::wmap::{BrushOp, BrushShape, WorldBrush, WorldMap};
use wv_net::client::{ClientConnectionState, NetClient};
use wv_net::listen::ListenServerSession;
use wv_net::prediction::PHYSICS_DT;
use wv_net::protocol::{ClientPacket, ServerPacket};
use wv_net::server_sim::AuthoritativeWorld;
use wv_net::transport::{ImpairmentProfile, MemoryNetwork};

fn load_hall_wmap() -> WorldMap {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .join("assets/world/maps/hall.wmap");
    let src = std::fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("failed reading {}: {e}", path.display()));
    WorldMap::from_kv3_str(&src).expect("hall.wmap must parse cleanly")
}

fn sample_brush(id: u32) -> WorldBrush {
    WorldBrush {
        id,
        shape: BrushShape::Box,
        mins: Vec3::new(-32.0, -64.0, 0.0),
        maxs: Vec3::new(32.0, 0.0, 64.0),
        material: "brick".to_string(),
        tint: [1.0, 1.0, 1.0, 1.0],
        collision_mask: CollisionMask::ALL,
    }
}

#[test]
fn wave4_wire_protocol_roundtrips_coopedit_and_portal_packets() {
    let op = BrushOp::Place(sample_brush(900));
    let client_pkts = [
        ClientPacket::BrushOp { op: op.clone() },
        ClientPacket::CoopeditUndo,
        ClientPacket::CoopeditRedo,
        ClientPacket::EditCursor {
            pos: Vec3::new(12.5, -44.0, 96.0),
            active: true,
        },
    ];
    for pkt in &client_pkts {
        let bytes = pkt.encode();
        let decoded = ClientPacket::decode(&bytes).expect("client packet must decode");
        assert_eq!(&decoded, pkt);
    }

    let wmap = load_hall_wmap();
    let server_pkts = [
        ServerPacket::BrushOpApplied {
            map_rev: 42,
            op,
            actor_peer_id: 7,
        },
        ServerPacket::EditCursor {
            peer_id: 7,
            pos: Vec3::new(-100.0, 200.0, 48.0),
            active: true,
        },
        ServerPacket::PortalTransition {
            target_map: "surf".to_string(),
            target_spawn: Some("default".to_string()),
        },
        ServerPacket::PortalTransition {
            target_map: "systems-garden".to_string(),
            target_spawn: None,
        },
        ServerPacket::WmapSync {
            map_rev: 3,
            kv3_text: wmap.to_kv3_string(),
        },
    ];
    for pkt in &server_pkts {
        let bytes = pkt.encode();
        let decoded = ServerPacket::decode(&bytes).expect("server packet must decode");
        assert_eq!(&decoded, pkt);
    }
}

#[test]
fn listen_server_session_loopback_movement_coopedit_and_portal() {
    let mut hall = load_hall_wmap();
    hall.entities.push(wv_core::wmap::WorldEntityDef {
        id: 999,
        position: Vec3::new(-280.0, -160.0, 0.0),
        yaw: 0.0,
        kind: wv_core::wmap::WorldEntityKind::Portal {
            label: "TEST PORTAL".to_string(),
            target_map: "surf".to_string(),
            target_spawn: "default".to_string(),
        },
    });
    let mut session = ListenServerSession::new_from_wmap(hall, "solo");

    assert_eq!(session.client.state, ClientConnectionState::Connected);
    assert_eq!(session.current_wmap().name, "hall");
    assert_eq!(session.wmap_rev(), 1);

    // 1. Movement over loopback (SP = Listen-Server MP)
    let start_pos = session.client.predictor.sim_state.origin;
    let idle = GoldSrcMovementInput {
        forward: 0.0,
        side: 0.0,
        yaw: session.client.predictor.yaw,
        jump: false,
        speed_scale: 1.0,
    };
    let forward = GoldSrcMovementInput {
        forward: 1.0,
        ..idle
    };
    for _ in 0..30 {
        session.tick(PHYSICS_DT, forward);
    }
    let moved = (session.client.predictor.sim_state.origin - start_pos).len();
    assert!(moved > 20.0, "loopback player should move ({moved})");

    // 2. Coopedit Place + FacePull + Undo + Redo update wmap_rev and CollisionWorld
    let new_id = session.current_wmap().next_brush_id();
    let brush = WorldBrush {
        id: new_id,
        shape: BrushShape::Box,
        mins: Vec3::new(-48.0, 128.0, 0.0),
        maxs: Vec3::new(48.0, 192.0, 64.0),
        material: "steel".to_string(),
        tint: [1.0, 1.0, 1.0, 1.0],
        collision_mask: CollisionMask::ALL,
    };
    session.send_brush_op(BrushOp::Place(brush)).unwrap();
    session.tick(PHYSICS_DT, idle);
    assert_eq!(session.wmap_rev(), 2);
    assert!(session.current_wmap().brush(new_id).is_some());

    // Trace directly into the newly placed brush to verify CollisionWorld rebuilt
    let hit_after_place = session
        .local_collision()
        .trace_player(Vec3::new(0.0, 64.0, 40.0), Vec3::new(0.0, 224.0, 40.0));
    assert!(
        hit_after_place.fraction < 1.0,
        "placed brush must block player hull collision"
    );

    // FacePull +Z face (face 5) upward by 32 units
    session
        .send_brush_op(BrushOp::FacePull {
            id: new_id,
            face: 5,
            delta: 32.0,
        })
        .unwrap();
    session.tick(PHYSICS_DT, idle);
    assert_eq!(session.wmap_rev(), 3);
    assert!(
        (session.current_wmap().brush(new_id).unwrap().maxs.z - 96.0).abs() < 1e-3,
        "face pull must raise maxs.z to 96"
    );

    // Undo FacePull -> maxs.z returns to 64
    session.send_undo().unwrap();
    session.tick(PHYSICS_DT, idle);
    assert_eq!(session.wmap_rev(), 4);
    assert!(
        (session.current_wmap().brush(new_id).unwrap().maxs.z - 64.0).abs() < 1e-3,
        "undo must restore maxs.z to 64"
    );

    // Undo Place -> brush removed and collision path is clear again
    session.send_undo().unwrap();
    session.tick(PHYSICS_DT, idle);
    assert_eq!(session.wmap_rev(), 5);
    assert!(session.current_wmap().brush(new_id).is_none());
    let hit_after_undo = session
        .local_collision()
        .trace_player(Vec3::new(0.0, 64.0, 40.0), Vec3::new(0.0, 224.0, 40.0));
    assert!(
        (hit_after_undo.fraction - 1.0).abs() < 1e-4,
        "undone brush must no longer block collision"
    );

    // Redo Place -> brush returns
    session.send_redo().unwrap();
    session.tick(PHYSICS_DT, idle);
    assert_eq!(session.wmap_rev(), 6);
    assert!(session.current_wmap().brush(new_id).is_some());

    // 3. Walkthrough Portal trigger: walk West toward (-480, -160, 0) ("surf" portal)
    assert!(session.take_portal_transition().is_none());
    let walk_west_north = GoldSrcMovementInput {
        forward: 1.0,
        side: 0.0,
        yaw: std::f32::consts::PI, // -X (West)
        jump: false,
        speed_scale: 2.0,
    };
    let mut transition = None;
    for _ in 0..450 {
        let pos = session.client.predictor.sim_state.origin;
        let to_portal = Vec3::new(-280.0 - pos.x, -160.0 - pos.y, 0.0);
        let yaw = to_portal.y.atan2(to_portal.x);
        session.tick(
            PHYSICS_DT,
            GoldSrcMovementInput {
                yaw,
                ..walk_west_north
            },
        );
        if let Some(tr) = session.take_portal_transition() {
            transition = Some(tr);
            break;
        }
    }
    assert_eq!(
        transition,
        Some(("surf".to_string(), Some("default".to_string()))),
        "walking into West portal must emit PortalTransition to surf"
    );

    // Cooldown prevents immediate re-trigger on the very next tick
    session.tick(PHYSICS_DT, idle);
    assert!(
        session.take_portal_transition().is_none(),
        "portal cooldown must suppress immediate re-trigger"
    );
}

#[test]
fn two_client_memory_coopedit_sync_cursors_and_late_join_wmap_sync() {
    let hall = load_hall_wmap();
    let mut world = AuthoritativeWorld::from_wmap(hall.clone(), "world");
    let net = MemoryNetwork::new(42);
    let mut srv_t = net.server();

    let mut t_a = net.create_client(ImpairmentProfile::PERFECT);
    let mut t_b = net.create_client(ImpairmentProfile::PERFECT);
    let mut c_a = NetClient::new(GoldSrcMovementConfig::surf(), world.ecs.units_per_metre);
    let mut c_b = NetClient::new(GoldSrcMovementConfig::surf(), world.ecs.units_per_metre);
    let mut col_a = hall.to_collision_world();
    let mut col_b = hall.to_collision_world();

    let mut now_s = 0.0;
    c_a.connect_handshake(&mut t_a, "alice", now_s).unwrap();
    c_b.connect_handshake(&mut t_b, "bob", now_s).unwrap();

    for _ in 0..5 {
        now_s += PHYSICS_DT as f64;
        world.step_tick(PHYSICS_DT, &mut srv_t, now_s);
        c_a.poll(&mut t_a, &col_a, now_s, PHYSICS_DT);
        c_b.poll(&mut t_b, &col_b, now_s, PHYSICS_DT);
    }

    assert_eq!(c_a.state, ClientConnectionState::Connected);
    assert_eq!(c_b.state, ClientConnectionState::Connected);
    assert_eq!(c_a.wmap_rev, 1);
    assert_eq!(c_b.wmap_rev, 1);

    // Client A places + face-pulls a brush
    let new_id = c_a.wmap.as_ref().unwrap().next_brush_id();
    c_a.send_brush_op(&mut t_a, BrushOp::Place(sample_brush(new_id)), now_s)
        .unwrap();
    c_a.send_brush_op(
        &mut t_a,
        BrushOp::FacePull {
            id: new_id,
            face: 1,
            delta: 48.0,
        },
        now_s,
    )
    .unwrap();

    // Client A broadcasts 15Hz 3D EditCursor
    let cursor_pos = Vec3::new(32.0, -32.0, 64.0);
    c_a.send_edit_cursor(&mut t_a, cursor_pos, true, now_s)
        .unwrap();

    for _ in 0..4 {
        now_s += PHYSICS_DT as f64;
        world.step_tick(PHYSICS_DT, &mut srv_t, now_s);
        c_a.poll(&mut t_a, &col_a, now_s, PHYSICS_DT);
        c_b.poll(&mut t_b, &col_b, now_s, PHYSICS_DT);
        if c_a.take_wmap_dirty() {
            col_a = c_a.wmap.as_ref().unwrap().to_collision_world();
        }
        if c_b.take_wmap_dirty() {
            col_b = c_b.wmap.as_ref().unwrap().to_collision_world();
        }
    }

    assert_eq!(world.wmap_rev, 3);
    assert_eq!(c_a.wmap_rev, 3);
    assert_eq!(c_b.wmap_rev, 3);
    let b_brush = c_b
        .wmap
        .as_ref()
        .unwrap()
        .brush(new_id)
        .expect("Client B must receive Client A's placed brush");
    assert!(
        (b_brush.maxs.x - 80.0).abs() < 1e-3,
        "Client B must receive Client A's FacePull (expected 80.0, got {})",
        b_brush.maxs.x
    );

    let b_cursors = c_b.remote_cursor_list();
    assert_eq!(b_cursors.len(), 1);
    assert_eq!(b_cursors[0].0, c_a.local_peer_id.unwrap());
    assert!((b_cursors[0].1 - cursor_pos).len() < 1e-3);

    // Late-joining Client C receives WmapSync with Client A's edited brush already present!
    let mut t_c = net.create_client(ImpairmentProfile::PERFECT);
    let mut c_c = NetClient::new(GoldSrcMovementConfig::surf(), world.ecs.units_per_metre);
    let col_c = hall.to_collision_world();
    c_c.connect_handshake(&mut t_c, "charlie", now_s).unwrap();

    for _ in 0..5 {
        now_s += PHYSICS_DT as f64;
        world.step_tick(PHYSICS_DT, &mut srv_t, now_s);
        c_c.poll(&mut t_c, &col_c, now_s, PHYSICS_DT);
    }

    assert_eq!(c_c.state, ClientConnectionState::Connected);
    assert_eq!(c_c.wmap_rev, 3);
    let c_brush = c_c
        .wmap
        .as_ref()
        .expect("Client C must receive WmapSync")
        .brush(new_id)
        .expect("WmapSync must already contain Client A's edited brush");
    assert!((c_brush.maxs.x - 80.0).abs() < 1e-3);
}

#[test]
fn pool_break_shot_replicates_across_clients_and_reracks() {
    use wv_core::ecs::EcsWorld;
    use wv_core::entities::pool::{PoolPhase, PoolTableState};

    // 1. Wire round-trip of all 5 Pool packets
    let client_pkts = [
        ClientPacket::PoolShot {
            table_id: 2,
            angle: 0.12,
            power: 0.85,
        },
        ClientPacket::PoolPlaceCue {
            table_id: 2,
            x: -0.15,
            z: -0.5,
        },
        ClientPacket::PoolRerack { table_id: 2 },
        ClientPacket::PoolToggleBot { table_id: 2 },
    ];
    for pkt in &client_pkts {
        let decoded = ClientPacket::decode(&pkt.encode()).expect("pool client packet must decode");
        assert_eq!(&decoded, pkt);
    }
    let sample_state = PoolTableState::new(2, true);
    let sync_pkt = ServerPacket::PoolStateSync {
        table_id: 2,
        state_json: serde_json::to_string(&sample_state).unwrap(),
    };
    let decoded_sync = ServerPacket::decode(&sync_pkt.encode()).expect("pool sync must decode");
    assert_eq!(decoded_sync, sync_pkt);

    // 2. Two clients on hall.wmap: Client A breaks table #1, Client B receives PoolStateSync
    let hall = load_hall_wmap();
    let mut world = AuthoritativeWorld::from_wmap(hall.clone(), "world");
    let net = MemoryNetwork::new(2);
    let mut srv_t = net.server();

    let mut t_a = net.create_client(ImpairmentProfile::PERFECT);
    let mut t_b = net.create_client(ImpairmentProfile::PERFECT);
    let mut c_a = NetClient::new(GoldSrcMovementConfig::surf(), world.ecs.units_per_metre);
    let mut c_b = NetClient::new(GoldSrcMovementConfig::surf(), world.ecs.units_per_metre);
    let col = hall.to_collision_world();

    let mut ecs_a = EcsWorld::new();
    hall.populate_ecs(&mut ecs_a);
    let mut ecs_b = EcsWorld::new();
    hall.populate_ecs(&mut ecs_b);

    let table_id = world
        .ecs
        .world
        .query::<&PoolTableState>()
        .iter()
        .map(|(_, st)| st.table_id)
        .min()
        .expect("hall.wmap must contain at least one PoolTableState");

    let initial_cue_z = world
        .ecs
        .world
        .query::<&PoolTableState>()
        .iter()
        .find(|(_, st)| st.table_id == table_id)
        .unwrap()
        .1
        .balls
        .iter()
        .find(|b| b.id == 0)
        .unwrap()
        .z;

    let mut now_s = 0.0;
    c_a.connect_handshake(&mut t_a, "alice", now_s).unwrap();
    c_b.connect_handshake(&mut t_b, "bob", now_s).unwrap();

    for _ in 0..6 {
        now_s += PHYSICS_DT as f64;
        world.step_tick(PHYSICS_DT, &mut srv_t, now_s);
        c_a.poll(&mut t_a, &col, now_s, PHYSICS_DT);
        c_b.poll(&mut t_b, &col, now_s, PHYSICS_DT);
        c_a.apply_pool_syncs(&mut ecs_a);
        c_b.apply_pool_syncs(&mut ecs_b);
    }
    assert_eq!(c_a.state, ClientConnectionState::Connected);
    assert_eq!(c_b.state, ClientConnectionState::Connected);

    // Client A fires a straight break shot at 0.90 power
    c_a.send_pool_shot(&mut t_a, table_id, 0.0, 0.90, now_s)
        .unwrap();

    // Pump enough ticks for the break shot to travel, scatter the rack, and settle
    let mut saw_b_rolling = false;
    for _ in 0..800 {
        now_s += PHYSICS_DT as f64;
        world.step_tick(PHYSICS_DT, &mut srv_t, now_s);
        c_a.poll(&mut t_a, &col, now_s, PHYSICS_DT);
        c_b.poll(&mut t_b, &col, now_s, PHYSICS_DT);
        c_a.apply_pool_syncs(&mut ecs_a);
        if c_b.apply_pool_syncs(&mut ecs_b) {
            for (_, st) in ecs_b.world.query::<&PoolTableState>().iter() {
                if st.table_id == table_id && st.phase == PoolPhase::Rolling {
                    saw_b_rolling = true;
                }
            }
        }
        ecs_a.step_entities(PHYSICS_DT, &col);
        ecs_b.step_entities(PHYSICS_DT, &col);
    }

    assert!(
        saw_b_rolling,
        "Client B must receive PoolStateSync when Client A breaks"
    );

    let b_state = ecs_b
        .world
        .query::<&PoolTableState>()
        .iter()
        .find(|(_, st)| st.table_id == table_id)
        .unwrap()
        .1
        .clone();
    assert!(
        b_state.shot_number >= 1,
        "break shot should have resolved on Client B (shot_number={})",
        b_state.shot_number
    );
    let b_cue = b_state.balls.iter().find(|b| b.id == 0).unwrap();
    assert!(
        (b_cue.z - initial_cue_z).abs() > 0.05 || b_cue.x.abs() > 0.02,
        "cue ball should have moved after break shot"
    );

    // Toggle bot and rerack should replicate cleanly
    let prev_bot = b_state.house_bot;
    c_a.send_pool_toggle_bot(&mut t_a, table_id, now_s).unwrap();
    c_a.send_pool_rerack(&mut t_a, table_id, now_s).unwrap();
    for _ in 0..8 {
        now_s += PHYSICS_DT as f64;
        world.step_tick(PHYSICS_DT, &mut srv_t, now_s);
        c_a.poll(&mut t_a, &col, now_s, PHYSICS_DT);
        c_b.poll(&mut t_b, &col, now_s, PHYSICS_DT);
        c_a.apply_pool_syncs(&mut ecs_a);
        c_b.apply_pool_syncs(&mut ecs_b);
    }
    let b_after = ecs_b
        .world
        .query::<&PoolTableState>()
        .iter()
        .find(|(_, st)| st.table_id == table_id)
        .unwrap()
        .1
        .clone();
    assert_eq!(b_after.house_bot, !prev_bot);
    assert_eq!(b_after.shot_number, 0);
}
