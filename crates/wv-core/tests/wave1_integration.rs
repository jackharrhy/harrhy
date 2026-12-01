use std::path::{Path, PathBuf};
use wv_core::collision::{CollisionMask, PLAYER_HULL_MAXS, PLAYER_HULL_MINS};
use wv_core::console::{CVarValue, Console, ConsoleAction, MAX_EXEC_DEPTH};
use wv_core::demo::{
    BagFrame, CameraKeyframe, DemoEvent, DemoFrame, DemoInputFrame, DemoPlayer, DemoRecorder,
    DemoRecording, FreeCamRig, PlayerFrame, SplineCamera,
};
use wv_core::ecs::{
    BurgerOverview, ChessBoard, EcsWorld, EntityKind, LightEmitter, PoolTable, SpawnPoint,
    TriggerKind, TriggerVolume,
};
use wv_core::schmovement::{
    GoldSrcMovementConfig, GoldSrcMovementInput, GoldSrcMovementState, step_goldsrc_player,
};
use wv_core::wmap::{
    BrushShape, WorldBrush, WorldEntityDef, WorldEntityKind, WorldLight, WorldLightKind, WorldMap,
};
use wv_core::wmat::MaterialRegistry;
use wv_core::{UNITS_PER_METRE, Vec3};

const PROP_HULL_MINS: Vec3 = Vec3::new(-9.0, -9.0, -9.0);
const PROP_HULL_MAXS: Vec3 = Vec3::new(9.0, 9.0, 9.0);

fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .to_path_buf()
}

fn synthetic_wmap() -> WorldMap {
    let mut map = WorldMap {
        name: "synthetic".to_string(),
        ..WorldMap::default()
    };
    map.brushes.push(WorldBrush {
        id: 1,
        shape: BrushShape::Box,
        mins: Vec3::new(-512.0, -512.0, -32.0),
        maxs: Vec3::new(512.0, 576.0, 0.0),
        material: "concrete".to_string(),
        tint: [1.0; 4],
        collision_mask: CollisionMask::ALL,
    });
    map.brushes.push(WorldBrush {
        id: 2,
        shape: BrushShape::Box,
        mins: Vec3::new(-512.0, 576.0, 0.0),
        maxs: Vec3::new(512.0, 608.0, 256.0),
        material: "brick".to_string(),
        tint: [1.0; 4],
        collision_mask: CollisionMask::ALL,
    });
    map.lights.push(WorldLight {
        id: 1,
        kind: WorldLightKind::Point,
        position: Vec3::new(0.0, 0.0, 192.0),
        direction: Vec3::new(0.0, 0.0, -1.0),
        color: [1.0, 0.9, 0.75],
        intensity: 3.0,
        range: 512.0,
        cast_shadow: true,
    });
    map.lights.push(WorldLight {
        id: 2,
        kind: WorldLightKind::Point,
        position: Vec3::new(128.0, 128.0, 192.0),
        direction: Vec3::new(0.0, 0.0, -1.0),
        color: [0.85, 0.95, 1.0],
        intensity: 2.5,
        range: 512.0,
        cast_shadow: false,
    });
    map.entities.push(WorldEntityDef {
        id: 1,
        position: Vec3::new(0.0, 0.0, 36.0),
        yaw: std::f32::consts::FRAC_PI_2,
        kind: WorldEntityKind::PlayerSpawn,
    });
    map.entities.push(WorldEntityDef {
        id: 2,
        position: Vec3::new(160.0, 0.0, 64.0),
        yaw: 0.0,
        kind: WorldEntityKind::Portal {
            label: "Surf Arena".to_string(),
            target_map: "surf".to_string(),
            target_spawn: "default".to_string(),
        },
    });
    map.entities.push(WorldEntityDef {
        id: 3,
        position: Vec3::new(-160.0, 0.0, 64.0),
        yaw: 0.0,
        kind: WorldEntityKind::Portal {
            label: "Systems Garden".to_string(),
            target_map: "systems-garden".to_string(),
            target_spawn: "default".to_string(),
        },
    });
    map
}

#[test]
fn parses_all_world_wmap_rooms_and_builds_triplanar_meshes() {
    let root = workspace_root();
    let registry = MaterialRegistry::with_builtin_defaults();
    for rel in [
        "assets/world/maps/hall.wmap",
        "assets/world/maps/surf.wmap",
        "assets/world/maps/systems-garden.wmap",
    ] {
        let src = std::fs::read_to_string(root.join(rel)).expect("read world wmap");
        let map = WorldMap::from_kv3_str(&src).expect("world wmap should parse");
        let mesh = map.build_triplanar_mesh(&registry);
        assert!(!mesh.vertices.is_empty(), "{rel} should have vertices");
        assert!(!mesh.indices.is_empty(), "{rel} should have indices");
        for v in &mesh.vertices {
            assert!(v.position[0].is_finite() && v.position[1].is_finite() && v.position[2].is_finite());
            assert!(v.normal[0].is_finite() && v.normal[1].is_finite() && v.normal[2].is_finite());
        }
    }
}

#[test]
fn unified_collision_world_runs_schmovement_on_wmap() {
    let cfg = GoldSrcMovementConfig::surf();
    let map = synthetic_wmap();
    let (map_spawn, map_yaw) = map.first_player_spawn().unwrap();
    let map_world = map.to_collision_world();

    // Start slightly above floor and verify gravity settles onto z=0 floor (origin.z ~ 36)
    let mut map_state = GoldSrcMovementState::new(map_spawn + Vec3::new(0.0, 0.0, 24.0));
    for _ in 0..45 {
        map_state = step_goldsrc_player(
            |a, b| map_world.trace_player(a, b),
            map_state,
            GoldSrcMovementInput::default(),
            1.0 / 60.0,
            &cfg,
        );
    }
    assert!(
        map_state.on_ground,
        "player dropped onto synthetic map floor should settle on ground (z={})",
        map_state.origin.z
    );
    assert!((map_state.origin.z - 36.0).abs() < 0.25);

    // Jump & move forward
    let jumped = step_goldsrc_player(
        |a, b| map_world.trace_player(a, b),
        map_state,
        GoldSrcMovementInput {
            forward: 1.0,
            side: 0.0,
            yaw: map_yaw,
            jump: true,
            speed_scale: 1.0,
        },
        1.0 / 60.0,
        &cfg,
    );
    assert!(!jumped.on_ground);
    assert!(jumped.velocity.z > 200.0);
    assert!(jumped.horizontal_speed() > 10.0);

    // Wall collision test: synthetic map has North wall at y = +576; trace player toward y = +700
    let wall_trace = map_world.trace_player(
        Vec3::new(0.0, 500.0, 48.0),
        Vec3::new(0.0, 700.0, 48.0),
    );
    assert!(wall_trace.fraction < 1.0);
    assert!(wall_trace.end_position.y <= 560.5); // 576 - 16 = 560
    assert!(wall_trace.plane_normal.y < -0.9);
}

#[test]
fn enforces_playerclip_vs_bagclip_collision_masks() {
    let mut map = WorldMap {
        name: "clip_test".to_string(),
        ..WorldMap::default()
    };
    map.brushes.push(WorldBrush {
        id: 1,
        shape: BrushShape::Box,
        mins: Vec3::new(-256.0, -256.0, -32.0),
        maxs: Vec3::new(256.0, 256.0, 0.0),
        material: "concrete".to_string(),
        tint: [1.0; 4],
        collision_mask: CollisionMask::ALL,
    });
    map.brushes.push(WorldBrush {
        id: 2,
        shape: BrushShape::Box,
        mins: Vec3::new(64.0, -64.0, 0.0),
        maxs: Vec3::new(96.0, 64.0, 128.0),
        material: "concrete".to_string(),
        tint: [1.0; 4],
        collision_mask: CollisionMask::PLAYER,
    });
    map.brushes.push(WorldBrush {
        id: 3,
        shape: BrushShape::Box,
        mins: Vec3::new(-96.0, -64.0, 0.0),
        maxs: Vec3::new(-64.0, 64.0, 128.0),
        material: "concrete".to_string(),
        tint: [1.0; 4],
        collision_mask: CollisionMask::BAG,
    });

    let world = map.to_collision_world();

    // Playerclip at x in [64, 96] blocks PLAYER, lets BAG pass
    let p_hit = world.trace_hull(
        Vec3::new(0.0, 0.0, 48.0),
        Vec3::new(140.0, 0.0, 48.0),
        PLAYER_HULL_MINS,
        PLAYER_HULL_MAXS,
        CollisionMask::PLAYER,
    );
    assert!(p_hit.fraction < 1.0, "playerclip must block player");
    assert!(p_hit.end_position.x <= 48.5); // 64 - 16 = 48

    let b_pass = world.trace_hull(
        Vec3::new(0.0, 0.0, 48.0),
        Vec3::new(140.0, 0.0, 48.0),
        PROP_HULL_MINS,
        PROP_HULL_MAXS,
        CollisionMask::BAG,
    );
    assert_eq!(b_pass.fraction, 1.0, "playerclip must NOT block prop hull");

    // Bagclip at x in [-96, -64] blocks BAG, lets PLAYER pass
    let b_hit = world.trace_hull(
        Vec3::new(0.0, 0.0, 48.0),
        Vec3::new(-140.0, 0.0, 48.0),
        PROP_HULL_MINS,
        PROP_HULL_MAXS,
        CollisionMask::BAG,
    );
    assert!(b_hit.fraction < 1.0, "bagclip must block prop hull");

    let p_pass = world.trace_hull(
        Vec3::new(0.0, 0.0, 48.0),
        Vec3::new(-140.0, 0.0, 48.0),
        PLAYER_HULL_MINS,
        PLAYER_HULL_MAXS,
        CollisionMask::PLAYER,
    );
    assert_eq!(p_pass.fraction, 1.0, "bagclip must NOT block player");
}

#[test]
fn ecs_world_spawn_registry_and_wmap_population() {
    let mut ecs = EcsWorld::new();
    let e_pool = ecs.spawn_by_name("pool_table", Vec3::new(100.0, 0.0, 0.0), 1.5).unwrap();
    let e_chess = ecs.spawn_by_name("chess", Vec3::new(-100.0, 0.0, 0.0), 0.0).unwrap();
    let e_portal = ecs.spawn_by_name("portal", Vec3::new(10.0, 20.0, 30.0), 0.0).unwrap();
    let e_burger = ecs.spawn_by_kind(EntityKind::BurgerOverview, Vec3::ZERO, 0.0);
    let e_player = ecs.spawn_player(7, Vec3::new(0.0, 0.0, 36.0), 0.5, false);

    assert!(ecs.world.get::<&PoolTable>(e_pool).is_ok());
    assert!(ecs.world.get::<&ChessBoard>(e_chess).is_ok());
    assert!(ecs.world.get::<&TriggerVolume>(e_portal).is_ok());
    assert!(ecs.world.get::<&BurgerOverview>(e_burger).is_ok());
    assert_eq!(ecs.world.query::<&wv_core::ecs::Transform>().iter().count(), 5);
    assert!(ecs.world.get::<&wv_core::ecs::PlayerPawn>(e_player).is_ok());
    assert_eq!(ecs.step_tick(), 1);
    assert!(ecs.spawn_by_name("nonexistent_thing", Vec3::ZERO, 0.0).is_err());

    // Populate from synthetic wmap
    let map = synthetic_wmap();
    let mut map_ecs = EcsWorld::new();
    map.populate_ecs(&mut map_ecs);
    assert_eq!(map_ecs.world.query::<&LightEmitter>().iter().count(), 2);
    assert_eq!(map_ecs.world.query::<&TriggerVolume>().iter().count(), 2);
    let portal_targets: Vec<String> = map_ecs
        .world
        .query::<&TriggerVolume>()
        .iter()
        .filter_map(|(_, tv)| match &tv.kind {
            TriggerKind::Portal { target_map, .. } => Some(target_map.clone()),
            _ => None,
        })
        .collect();
    assert!(portal_targets.contains(&"surf".to_string()));
    assert!(portal_targets.contains(&"systems-garden".to_string()));

    // Populate from hall.wmap
    let root = workspace_root();
    let hall_src = std::fs::read_to_string(root.join("assets/world/maps/hall.wmap")).unwrap();
    let hall = WorldMap::from_kv3_str(&hall_src).unwrap();
    let mut hall_ecs = EcsWorld::new();
    hall.populate_ecs(&mut hall_ecs);
    assert!(hall_ecs.world.query::<&SpawnPoint>().iter().count() >= 1);
    assert!(hall_ecs.world.query::<&PoolTable>().iter().count() >= 1);
    assert!(hall_ecs.world.query::<&ChessBoard>().iter().count() >= 1);
}

#[test]
fn console_cvars_chaining_cheats_secrets_exec_and_autocomplete() {
    let mut con = Console::new();

    // Cheat protection + clamping
    con.submit("sv_gravity 200");
    assert_eq!(con.get_f32("sv_gravity"), Some(800.0)); // unchanged while sv_cheats=0

    con.submit("sv_cheats 1; sv_gravity 99999; sv_speed 10");
    assert_eq!(con.get_bool("sv_cheats"), Some(true));
    assert_eq!(con.get_f32("sv_gravity"), Some(2400.0)); // clamped max
    assert_eq!(con.get_f32("sv_speed"), Some(50.0)); // clamped min

    // Quoted strings, comments, $target substitution
    let actions = con.submit(r#"target bot_7; spawn "pool_table" 10 20 30; echo "hi $target" // inline comment"#);
    assert_eq!(
        actions,
        vec![ConsoleAction::Spawn {
            kind: "pool_table".into(),
            pos: Some(Vec3::new(10.0, 20.0, 30.0)),
        }]
    );
    assert!(con.lines().iter().any(|l| l.text == "hi bot_7"));

    // Secret masking & history exclusion
    con.submit("rcon hunter2");
    assert!(!con.history().iter().any(|h| h.contains("hunter2")));
    assert!(!con.lines().iter().any(|l| l.text.contains("hunter2")));

    con.submit("rcon_password supersecret");
    assert!(!con.history().iter().any(|h| h.contains("supersecret")));
    assert_eq!(con.cvar("rcon_password").unwrap().value, CVarValue::String("supersecret".into()));
    assert!(!con.cvar("rcon_password").unwrap().display_value().contains("supersecret"));

    // .cfg exec depth limit
    let cfg_loader = |name: &str| -> Option<String> {
        match name {
            "a.cfg" => Some("exec b.cfg".into()),
            "b.cfg" => Some("exec c.cfg".into()),
            "c.cfg" => Some("exec d.cfg".into()),
            "d.cfg" => Some("echo ok_at_4".into()),
            "deep.cfg" => Some("exec a.cfg".into()),
            _ => None,
        }
    };
    con.exec_script("a.cfg", "exec b.cfg", &cfg_loader)
        .expect("depth 4 should succeed");
    assert!(con.lines().iter().any(|l| l.text == "ok_at_4"));

    let err = con
        .exec_script("deep.cfg", "exec a.cfg", &cfg_loader)
        .expect_err("depth 5 must fail");
    assert!(err.contains(&MAX_EXEC_DEPTH.to_string()));

    // Autocomplete
    let sp_comp = con.complete("sp");
    assert!(sp_comp.iter().any(|c| c.text == "spawn"));
    let spawn_args = con.complete("spawn po");
    assert!(spawn_args.iter().any(|c| c.text == "spawn pool_table"));
    assert_eq!(con.inline_ghost("r_hdr_head"), Some("room".to_string()));
}

#[test]
fn demo_binary_roundtrip_seek_teleport_guard_and_cameras() {
    let mut rec = DemoRecorder::new();
    rec.start("hall", "0.1.0", 30.0);

    let f0 = DemoFrame {
        time: 0.0,
        sky_time: 0.95,
        players: vec![PlayerFrame {
            peer_id: 1,
            pos: Vec3::new(0.0, 0.0, 36.0),
            yaw: 0.0,
            pitch: 0.0,
            health: 100,
            flags: 0,
            arch_idx: 0,
            combo: 2,
        }],
        bags: vec![BagFrame {
            net_id: 10,
            pos: Vec3::new(10.0, 0.0, 40.0),
            vel: Vec3::new(50.0, 0.0, 20.0),
            state: 0,
            owner_id: 1,
            is_dyn: true,
            combo: 2,
        }],
        events: vec![DemoEvent {
            kind: "kick".into(),
            actor_id: 1,
            pos: Vec3::new(10.0, 0.0, 40.0),
            target: Vec3::new(100.0, 0.0, 40.0),
            value: 18.0,
        }],
        inputs: vec![DemoInputFrame {
            peer_id: 1,
            tick: 1,
            forward: 1.0,
            side: 0.0,
            yaw: 0.0,
            pitch: 0.0,
            jump: true,
            action_bits: 0b01,
        }],
    };
    let f1 = DemoFrame {
        time: 0.1,
        sky_time: 0.05,
        players: vec![PlayerFrame {
            peer_id: 1,
            // Teleport > 10m (320 units) across a single frame!
            pos: Vec3::new(500.0, 0.0, 36.0),
            yaw: 1.0,
            pitch: 0.1,
            health: 95,
            flags: 0,
            arch_idx: 0,
            combo: 3,
        }],
        bags: vec![BagFrame {
            net_id: 10,
            pos: Vec3::new(30.0, 0.0, 60.0),
            vel: Vec3::new(50.0, 0.0, 10.0),
            state: 0,
            owner_id: 1,
            is_dyn: true,
            combo: 3,
        }],
        events: Vec::new(),
        inputs: Vec::new(),
    };

    assert!(rec.push_frame(f0.clone()));
    // Sub-30Hz rate throttle rejects frame at t=0.01
    let mut throttled = f1.clone();
    throttled.time = 0.01;
    assert!(!rec.push_frame(throttled));
    assert!(rec.push_frame(f1.clone()));

    let recording = rec.stop().expect("recording finished");
    let encoded = recording.encode();
    let decoded = DemoRecording::decode(&encoded).expect("decode exact");
    assert_eq!(recording, decoded, "binary roundtrip must be bit-exact");

    // Truncation / corruption guards
    assert!(DemoRecording::decode(b"BADMAGIC").is_err());
    assert!(DemoRecording::decode(&encoded[..encoded.len() - 4]).is_err());
    let mut with_trailing = encoded.clone();
    with_trailing.push(0xAA);
    assert!(DemoRecording::decode(&with_trailing).is_err());

    // Seek, sky_time wrap, and 10m teleport snap guard
    let mut player = DemoPlayer::new(decoded);
    player.set_speed(4.0);
    assert_eq!(player.playback_speed, 2.0); // clamped to 0.25..2.0

    let s_early = player.sample_at(0.025).unwrap();
    assert_eq!(s_early.players[0].pos, Vec3::new(0.0, 0.0, 36.0)); // snapped before midpoint
    assert!((s_early.bags[0].pos.x - 15.0).abs() < 1e-3); // smoothly interpolated (< 10m)
    assert!(s_early.sky_time > 0.95 || s_early.sky_time < 0.01); // wrapped across 0/1

    let s_late = player.sample_at(0.075).unwrap();
    assert_eq!(s_late.players[0].pos, Vec3::new(500.0, 0.0, 36.0)); // snapped after midpoint

    // FreeCamRig & SplineCamera
    let mut rig = FreeCamRig::default();
    rig.step(0.1, Vec3::new(1.0, 0.0, 0.0), (0.0, 0.0), 0.0, true, false);
    assert!(rig.pos.x > 1.0 * UNITS_PER_METRE);

    let mut spline = SplineCamera::default();
    spline.add_keyframe(CameraKeyframe {
        time: 0.0,
        pos: Vec3::ZERO,
        yaw: 0.0,
        pitch: 0.0,
        roll: 0.0,
        fov_deg: 74.0,
    });
    spline.add_keyframe(CameraKeyframe {
        time: 1.0,
        pos: Vec3::new(100.0, 0.0, 0.0),
        yaw: 0.5,
        pitch: 0.1,
        roll: 0.0,
        fov_deg: 80.0,
    });
    let mid = spline.evaluate(0.5).unwrap();
    assert!((mid.pos.x - 50.0).abs() < 1.0);
}

#[test]
fn console_target_secret_masking_and_completion_edge_cases() {
    let mut con = Console::new();
    con.submit("target rcon; $target SUPER_SECRET_TOKEN_99");
    assert!(
        !con.lines().iter().any(|l| l.text.contains("SUPER_SECRET_TOKEN_99")),
        "secret via $target must not leak into console lines"
    );
    assert!(
        !con.history().iter().any(|h| h.contains("SUPER_SECRET_TOKEN_99")),
        "secret via $target must not leak into console history"
    );

    con.submit("target rcon_password; $target MY_RCON_PW_42");
    assert!(!con.lines().iter().any(|l| l.text.contains("MY_RCON_PW_42")));
    assert!(!con.history().iter().any(|h| h.contains("MY_RCON_PW_42")));

    // Second-line $target invocation when target was set previously
    con.submit("target rcon");
    con.submit("$target SECOND_LINE_SECRET");
    assert!(!con.lines().iter().any(|l| l.text.contains("SECOND_LINE_SECRET")));
    assert!(!con.history().iter().any(|h| h.contains("SECOND_LINE_SECRET")));

    // Autocomplete on trailing semicolon-separated statement & mixed-case inline ghost
    let chained = con.complete("sv_cheats 1; sp");
    assert!(chained.iter().any(|c| c.text == "spawn"));
    let chained_args = con.complete("sv_cheats 1; spawn po");
    assert!(chained_args.iter().any(|c| c.text == "spawn pool_table"));

    con.submit("target MyBot");
    assert_eq!(con.inline_ghost("target myb"), Some("ot".to_string()));
    assert_eq!(con.inline_ghost("R_HDR_head"), Some("room".to_string()));
    assert_eq!(con.inline_ghost("sv_cheats 1; r_hdr_head"), Some("room".to_string()));
}

#[test]
fn demo_utf8_truncation_nan_payload_rejection_and_schmovement_nan_sanitization() {
    // 1. >4096-byte multi-byte UTF-8 string roundtrips cleanly via floor_char_boundary
    let long_utf8 = format!("{}é", "a".repeat(4095));
    assert_eq!(long_utf8.len(), 4097);
    let rec = DemoRecording::new(long_utf8, "1.0", 30.0);
    let encoded = rec.encode();
    let decoded = DemoRecording::decode(&encoded).expect(">4096B UTF-8 demo must decode cleanly");
    assert_eq!(decoded.header.map_name.len(), 4095);

    // 2. Non-finite float payloads inside all 4 frame sub-structs must be rejected on decode
    let mut rec_with_frame = DemoRecording::new("hall", "1.0", 30.0);
    rec_with_frame.frames.push(DemoFrame {
        time: 0.0,
        sky_time: 0.2,
        players: vec![PlayerFrame {
            peer_id: 1,
            pos: Vec3::new(123.5, 2.0, 36.0),
            yaw: 0.5,
            pitch: 0.0,
            health: 100,
            flags: 0,
            arch_idx: 0,
            combo: 0,
        }],
        bags: vec![BagFrame {
            net_id: 1,
            pos: Vec3::new(10.0, 0.0, 20.0),
            vel: Vec3::new(5.0, 0.0, 456.5),
            state: 0,
            owner_id: 1,
            is_dyn: true,
            combo: 0,
        }],
        events: vec![DemoEvent {
            kind: "kick".into(),
            actor_id: 1,
            pos: Vec3::ZERO,
            target: Vec3::new(1.0, 0.0, 0.0),
            value: 789.5,
        }],
        inputs: vec![DemoInputFrame {
            peer_id: 1,
            tick: 1,
            forward: 321.5,
            side: 0.0,
            yaw: 0.0,
            pitch: 0.0,
            jump: false,
            action_bits: 0,
        }],
    });
    let valid_bytes = rec_with_frame.encode();
    assert!(DemoRecording::decode(&valid_bytes).is_ok());

    for (label, marker, bad_val) in [
        ("PlayerFrame.pos.x", 123.5f32, f32::NAN),
        ("BagFrame.vel.z", 456.5f32, f32::INFINITY),
        ("DemoEvent.value", 789.5f32, f32::NEG_INFINITY),
        ("DemoInputFrame.forward", 321.5f32, f32::NAN),
    ] {
        let mut corrupted = valid_bytes.clone();
        let pos_idx = corrupted
            .windows(4)
            .position(|w| w == marker.to_le_bytes())
            .expect("locate marker float bytes");
        corrupted[pos_idx..pos_idx + 4].copy_from_slice(&bad_val.to_le_bytes());
        assert!(
            DemoRecording::decode(&corrupted).is_err(),
            "non-finite float in {label} must be rejected"
        );
    }

    // 3. Schmovement NaN/Inf input sanitization
    let map = synthetic_wmap();
    let (spawn, _) = map.first_player_spawn().unwrap();
    let cw = map.to_collision_world();
    let st = GoldSrcMovementState::new(spawn);
    let next = step_goldsrc_player(
        |a, b| cw.trace_player(a, b),
        st,
        GoldSrcMovementInput {
            forward: f32::NAN,
            side: f32::INFINITY,
            yaw: f32::NEG_INFINITY,
            jump: true,
            speed_scale: f32::NAN,
        },
        1.0 / 60.0,
        &GoldSrcMovementConfig::surf(),
    );
    assert!(next.origin.x.is_finite() && next.origin.y.is_finite() && next.origin.z.is_finite());
    assert!(next.velocity.x.is_finite() && next.velocity.y.is_finite() && next.velocity.z.is_finite());
}
