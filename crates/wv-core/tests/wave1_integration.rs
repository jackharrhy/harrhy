use std::path::{Path, PathBuf};
use wv_core::bsp30::Bsp30World;
use wv_core::collision::{
    CollisionMask, CollisionWorld, FOOTBAG_HULL_MAXS, FOOTBAG_HULL_MINS, PLAYER_HULL_MAXS,
    PLAYER_HULL_MINS,
};
use wv_core::console::{CVarValue, Console, ConsoleAction, MAX_EXEC_DEPTH};
use wv_core::demo::{
    BagFrame, CameraKeyframe, DemoEvent, DemoFrame, DemoInputFrame, DemoPlayer, DemoRecorder,
    DemoRecording, FreeCamRig, PlayerFrame, SplineCamera,
};
use wv_core::ecs::{
    BurgerOverview, ChessBoard, EcsWorld, EntityKind, FootbagBall, LightEmitter, PoolTable,
    SpawnPoint, TriggerKind, TriggerVolume,
};
use wv_core::schmovement::{
    GoldSrcMovementConfig, GoldSrcMovementInput, GoldSrcMovementState, step_goldsrc_player,
};
use wv_core::valve_map::{ParsedValveMap, decode_png_rgba, populate_ecs_from_bsp};
use wv_core::{UNITS_PER_METRE, Vec3};

fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .to_path_buf()
}

fn collect_pngs(dir: &Path, root: &Path, out: &mut Vec<(String, PathBuf)>) {
    for entry in std::fs::read_dir(dir).expect("read textures dir") {
        let entry = entry.expect("dir entry");
        let path = entry.path();
        if path.is_dir() {
            collect_pngs(&path, root, out);
        } else if path.extension().and_then(|e| e.to_str()) == Some("png") {
            let rel = path
                .strip_prefix(root)
                .unwrap()
                .with_extension("")
                .to_string_lossy()
                .replace('\\', "/");
            out.push((rel, path));
        }
    }
}

#[test]
fn parses_all_real_footbag_maps_and_decodes_all_58_textures() {
    let root = workspace_root();
    let tex_dir = root.join("assets/footbag/textures");
    let mut png_paths = Vec::new();
    collect_pngs(&tex_dir, &tex_dir, &mut png_paths);
    assert_eq!(png_paths.len(), 58, "expected all 58 PNG textures copied");

    let mut decoded_textures = Vec::with_capacity(png_paths.len());
    for (name, path) in &png_paths {
        let bytes = std::fs::read(path).expect("read png");
        let img = decode_png_rgba(name, &bytes).expect("decode png cleanly");
        assert!(img.width > 0 && img.height > 0);
        assert_eq!(img.data.len(), (img.width * img.height * 4) as usize);
        decoded_textures.push(img);
    }

    let footbag_png = std::fs::read(root.join("assets/footbag/footbag.png")).expect("footbag.png");
    let fb_img = decode_png_rgba("footbag", &footbag_png).expect("decode footbag.png");
    assert_eq!((fb_img.width, fb_img.height), (400, 400));

    // 1. alley_yard.map (synced with footbag 455bc5e9: 31 entities w/ player & bot spawns)
    let alley_src =
        std::fs::read_to_string(root.join("assets/footbag/maps/alley_yard.map")).unwrap();
    let alley = ParsedValveMap::parse(&alley_src).expect("alley_yard.map should parse");
    assert_eq!(alley.entities.len(), 31);
    assert!(alley.collision.brushes.len() >= 40);
    assert!(alley.visible_faces.len() >= 200);
    assert_eq!(alley.lights.len(), 2);
    assert_eq!(alley.triggers.len(), 2);
    assert_eq!(
        alley.sky_camera.as_ref().map(|s| s.camera.horizon_style.as_str()),
        Some("city")
    );
    assert!(!alley.used_fallback_spawn);
    assert!(alley
        .spawns
        .iter()
        .any(|s| matches!(s.spawn.kind, wv_core::ecs::SpawnKind::Player)));
    assert!(alley
        .spawns
        .iter()
        .any(|s| matches!(s.spawn.kind, wv_core::ecs::SpawnKind::Bot)));
    for face in &alley.visible_faces {
        assert!(face.vertices.len() >= 3);
        assert!(face.normal.x.is_finite() && face.normal.y.is_finite() && face.normal.z.is_finite());
        for v in &face.vertices {
            assert!(v.x.is_finite() && v.y.is_finite() && v.z.is_finite());
        }
    }

    let render_data = alley.to_bsp_render_data(decoded_textures);
    assert!(render_data.vertices.len() > 500);
    assert!(render_data.indices.len() > 500);
    assert!(render_data.batches.len() >= 3);
    assert_eq!(&render_data.lightmap.data[0..4], &[160, 160, 160, 255]);
    for v in &render_data.vertices {
        assert!(v.uv[0].is_finite() && v.uv[1].is_finite());
        assert!(v.normal[0].is_finite() && v.normal[1].is_finite() && v.normal[2].is_finite());
    }

    // 2. arena_test.map
    let arena_src =
        std::fs::read_to_string(root.join("assets/footbag/maps/arena_test.map")).unwrap();
    let arena = ParsedValveMap::parse(&arena_src).expect("arena_test.map should parse");
    assert_eq!(arena.entities.len(), 13);
    assert!(!arena.used_fallback_spawn);
    assert_eq!(arena.triggers.len(), 1);
    assert_eq!(
        arena.sky_camera.as_ref().map(|s| s.camera.horizon_style.as_str()),
        Some("arena")
    );

    // 3. dev_map.map
    let dev_src = std::fs::read_to_string(root.join("assets/footbag/maps/dev_map.map")).unwrap();
    let dev = ParsedValveMap::parse(&dev_src).expect("dev_map.map should parse");
    assert_eq!(dev.entities.len(), 30);
    assert!(dev.collision.brushes.len() >= 700);
    assert!(!dev.used_fallback_spawn);
    assert_eq!(
        dev.sky_camera.as_ref().map(|s| s.camera.horizon_style.as_str()),
        Some("surf")
    );
}

#[test]
fn unified_collision_world_runs_schmovement_on_bsp_and_map() {
    let root = workspace_root();
    let cfg = GoldSrcMovementConfig::surf();

    // Test 1: GoldSrc BSP30 (`hall.bsp`)
    let hall_bytes = std::fs::read(root.join("apps/world/content/hall.bsp")).unwrap();
    let hall = Bsp30World::parse(&hall_bytes).unwrap();
    let hall_spawn = hall.render.spawn_origin;
    let hall_yaw = hall.render.spawn_yaw;
    let hall_world = CollisionWorld::Bsp(hall.collision);

    let mut bsp_state = GoldSrcMovementState::new(hall_spawn);
    bsp_state = step_goldsrc_player(
        |a, b| hall_world.trace_player(a, b),
        bsp_state,
        GoldSrcMovementInput {
            forward: 1.0,
            side: 0.0,
            yaw: hall_yaw,
            jump: false,
            speed_scale: 1.0,
        },
        1.0 / 60.0,
        &cfg,
    );
    assert!(bsp_state.on_ground);

    bsp_state = step_goldsrc_player(
        |a, b| hall_world.trace_player(a, b),
        bsp_state,
        GoldSrcMovementInput {
            forward: 1.0,
            side: 0.0,
            yaw: hall_yaw,
            jump: true,
            speed_scale: 1.0,
        },
        1.0 / 60.0,
        &cfg,
    );
    assert!(!bsp_state.on_ground);
    assert!(bsp_state.velocity.z > 200.0);

    // Test 2: Valve 220 `.map` (`alley_yard.map`)
    let alley_src =
        std::fs::read_to_string(root.join("assets/footbag/maps/alley_yard.map")).unwrap();
    let alley = ParsedValveMap::parse(&alley_src).unwrap();
    let alley_spawn = alley.spawn_origin;
    let alley_yaw = alley.spawn_yaw;
    let alley_world = alley.into_collision_world();

    // Start slightly above floor and verify gravity settles onto z=0 floor (origin.z ~ 36)
    let mut map_state = GoldSrcMovementState::new(alley_spawn + Vec3::new(0.0, 0.0, 24.0));
    for _ in 0..45 {
        map_state = step_goldsrc_player(
            |a, b| alley_world.trace_player(a, b),
            map_state,
            GoldSrcMovementInput::default(),
            1.0 / 60.0,
            &cfg,
        );
    }
    assert!(
        map_state.on_ground,
        "player dropped onto alley_yard floor should settle on ground (z={})",
        map_state.origin.z
    );
    assert!((map_state.origin.z - 36.0).abs() < 0.25);

    // Jump & move forward
    let jumped = step_goldsrc_player(
        |a, b| alley_world.trace_player(a, b),
        map_state,
        GoldSrcMovementInput {
            forward: 1.0,
            side: 0.0,
            yaw: alley_yaw,
            jump: true,
            speed_scale: 1.0,
        },
        1.0 / 60.0,
        &cfg,
    );
    assert!(!jumped.on_ground);
    assert!(jumped.velocity.z > 200.0);
    assert!(jumped.horizontal_speed() > 10.0);

    // Wall collision test: alley_yard has North wall at y = +576; trace player toward y = +700
    let wall_trace = alley_world.trace_player(
        Vec3::new(0.0, 500.0, 48.0),
        Vec3::new(0.0, 700.0, 48.0),
    );
    assert!(wall_trace.fraction < 1.0);
    assert!(wall_trace.end_position.y <= 560.5); // 576 - 16 = 560
    assert!(wall_trace.plane_normal.y < -0.9);

    // Test 3: arena_test.map & dev_map.map spawns are valid non-solid and settle onto ground
    for rel in ["assets/footbag/maps/arena_test.map", "assets/footbag/maps/dev_map.map"] {
        let src = std::fs::read_to_string(root.join(rel)).unwrap();
        let parsed = ParsedValveMap::parse(&src).unwrap();
        let sp = parsed.spawn_origin;
        let cw = parsed.into_collision_world();
        let mut st = GoldSrcMovementState::new(sp);
        for _ in 0..10 {
            st = step_goldsrc_player(
                |a, b| cw.trace_player(a, b),
                st,
                GoldSrcMovementInput::default(),
                1.0 / 60.0,
                &cfg,
            );
        }
        assert!(st.on_ground, "{rel} spawn should settle on ground");
    }
}

#[test]
fn filters_tool_textures_and_enforces_playerclip_vs_bagclip_masks() {
    fn box_brush(min: Vec3, max: Vec3, tex: &str) -> String {
        format!(
            concat!(
                "{{\n",
                "( {} {} {} ) ( {} {} {} ) ( {} {} {} ) {tex} [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1\n",
                "( {} {} {} ) ( {} {} {} ) ( {} {} {} ) {tex} [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1\n",
                "( {} {} {} ) ( {} {} {} ) ( {} {} {} ) {tex} [ 1 0 0 0 ] [ 0 0 -1 0 ] 0 1 1\n",
                "( {} {} {} ) ( {} {} {} ) ( {} {} {} ) {tex} [ 1 0 0 0 ] [ 0 0 -1 0 ] 0 1 1\n",
                "( {} {} {} ) ( {} {} {} ) ( {} {} {} ) {tex} [ 0 1 0 0 ] [ 0 0 -1 0 ] 0 1 1\n",
                "( {} {} {} ) ( {} {} {} ) ( {} {} {} ) {tex} [ 0 1 0 0 ] [ 0 0 -1 0 ] 0 1 1\n",
                "}}\n"
            ),
            // -Z
            min.x, min.y, min.z, max.x, min.y, min.z, min.x, max.y, min.z,
            // +Z
            min.x, min.y, max.z, min.x, max.y, max.z, max.x, min.y, max.z,
            // -Y
            min.x, min.y, min.z, min.x, min.y, max.z, max.x, min.y, min.z,
            // +Y
            min.x, max.y, min.z, max.x, max.y, min.z, min.x, max.y, max.z,
            // -X
            min.x, min.y, min.z, min.x, max.y, min.z, min.x, min.y, max.z,
            // +X
            max.x, min.y, min.z, max.x, min.y, max.z, max.x, max.y, min.z,
            tex = tex,
        )
    }

    let synthetic_map = format!(
        "{{\n\"classname\" \"worldspawn\"\n\"mapversion\" \"220\"\n{}{}}}\n{{\n\"classname\" \"func_playerclip\"\n{}}}\n{{\n\"classname\" \"func_bagclip\"\n{}}}\n",
        box_brush(Vec3::new(-256.0, -256.0, -32.0), Vec3::new(256.0, 256.0, 0.0), "urban/concrete_floor"),
        box_brush(Vec3::new(-32.0, -32.0, 0.0), Vec3::new(32.0, 32.0, 64.0), "tools/skip"),
        box_brush(Vec3::new(64.0, -64.0, 0.0), Vec3::new(96.0, 64.0, 128.0), "tools/playerclip"),
        box_brush(Vec3::new(-96.0, -64.0, 0.0), Vec3::new(-64.0, 64.0, 128.0), "tools/bagclip"),
    );

    let parsed = ParsedValveMap::parse(&synthetic_map).expect("synthetic map parses");
    // Only the floor brush's 6 faces are visible (`tools/skip`, `func_playerclip`, `func_bagclip` are filtered)
    assert_eq!(parsed.visible_faces.len(), 6);
    assert!(parsed.visible_faces.iter().all(|f| !f.texture.contains("skip")));
    assert!(parsed.visible_faces.iter().all(|f| !f.texture.contains("clip")));

    let world = parsed.into_collision_world();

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
        FOOTBAG_HULL_MINS,
        FOOTBAG_HULL_MAXS,
        CollisionMask::BAG,
    );
    assert_eq!(b_pass.fraction, 1.0, "playerclip must NOT block footbag");

    // Bagclip at x in [-96, -64] blocks BAG, lets PLAYER pass
    let b_hit = world.trace_hull(
        Vec3::new(0.0, 0.0, 48.0),
        Vec3::new(-140.0, 0.0, 48.0),
        FOOTBAG_HULL_MINS,
        FOOTBAG_HULL_MAXS,
        CollisionMask::BAG,
    );
    assert!(b_hit.fraction < 1.0, "bagclip must block footbag");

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
fn ecs_world_spawn_registry_and_map_population() {
    let mut ecs = EcsWorld::new();
    let e_bag = ecs.spawn_by_name("footbag", Vec3::new(10.0, 20.0, 30.0), 0.0).unwrap();
    let e_pool = ecs.spawn_by_name("pool_table", Vec3::new(100.0, 0.0, 0.0), 1.5).unwrap();
    let e_chess = ecs.spawn_by_name("chess", Vec3::new(-100.0, 0.0, 0.0), 0.0).unwrap();
    let e_burger = ecs.spawn_by_kind(EntityKind::BurgerOverview, Vec3::ZERO, 0.0);
    let e_player = ecs.spawn_player(7, Vec3::new(0.0, 0.0, 36.0), 0.5, false);

    assert!(ecs.world.get::<&FootbagBall>(e_bag).is_ok());
    assert!(ecs.world.get::<&PoolTable>(e_pool).is_ok());
    assert!(ecs.world.get::<&ChessBoard>(e_chess).is_ok());
    assert!(ecs.world.get::<&BurgerOverview>(e_burger).is_ok());
    assert_eq!(ecs.world.query::<&wv_core::ecs::Transform>().iter().count(), 5);
    assert!(ecs.world.get::<&wv_core::ecs::PlayerPawn>(e_player).is_ok());
    assert_eq!(ecs.step_tick(), 1);
    assert!(ecs.spawn_by_name("nonexistent_thing", Vec3::ZERO, 0.0).is_err());

    // Populate from alley_yard.map
    let root = workspace_root();
    let alley_src =
        std::fs::read_to_string(root.join("assets/footbag/maps/alley_yard.map")).unwrap();
    let alley = ParsedValveMap::parse(&alley_src).unwrap();
    let mut map_ecs = EcsWorld::new();
    alley.populate_ecs(&mut map_ecs, UNITS_PER_METRE);
    assert_eq!(map_ecs.world.query::<&LightEmitter>().iter().count(), 2);
    assert_eq!(map_ecs.world.query::<&TriggerVolume>().iter().count(), 2);
    assert!(map_ecs.world.query::<&FootbagBall>().iter().count() >= 1);
    let portal_targets: Vec<String> = map_ecs
        .world
        .query::<&TriggerVolume>()
        .iter()
        .filter_map(|(_, tv)| match &tv.kind {
            TriggerKind::Portal { target_map, .. } => Some(target_map.clone()),
            _ => None,
        })
        .collect();
    assert!(portal_targets.contains(&"arena_test".to_string()));
    assert!(portal_targets.contains(&"dev_map".to_string()));

    // Populate from hall.bsp
    let hall_bytes = std::fs::read(root.join("apps/world/content/hall.bsp")).unwrap();
    let hall = Bsp30World::parse(&hall_bytes).unwrap();
    let mut bsp_ecs = EcsWorld::new();
    populate_ecs_from_bsp(&hall, &mut bsp_ecs, 60.0);
    assert_eq!(bsp_ecs.world.query::<&SpawnPoint>().iter().count(), 1);
    assert_eq!(bsp_ecs.world.query::<&PoolTable>().iter().count(), 2);
    assert_eq!(bsp_ecs.world.query::<&ChessBoard>().iter().count(), 2);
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
    let spawn_args = con.complete("spawn f");
    assert_eq!(spawn_args.first().map(|c| c.text.as_str()), Some("spawn footbag"));
    assert_eq!(con.inline_ghost("r_hdr_head"), Some("room".to_string()));
}

#[test]
fn demo_binary_roundtrip_seek_teleport_guard_and_cameras() {
    let mut rec = DemoRecorder::new();
    rec.start("alley_yard", "0.1.0", 30.0);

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

fn synthetic_box_brush(min: Vec3, max: Vec3, textures: [&str; 6]) -> String {
    format!(
        concat!(
            "{{\n",
            "( {} {} {} ) ( {} {} {} ) ( {} {} {} ) {} [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1\n",
            "( {} {} {} ) ( {} {} {} ) ( {} {} {} ) {} [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 1 1\n",
            "( {} {} {} ) ( {} {} {} ) ( {} {} {} ) {} [ 1 0 0 0 ] [ 0 0 -1 0 ] 0 1 1\n",
            "( {} {} {} ) ( {} {} {} ) ( {} {} {} ) {} [ 1 0 0 0 ] [ 0 0 -1 0 ] 0 1 1\n",
            "( {} {} {} ) ( {} {} {} ) ( {} {} {} ) {} [ 0 1 0 0 ] [ 0 0 -1 0 ] 0 1 1\n",
            "( {} {} {} ) ( {} {} {} ) ( {} {} {} ) {} [ 0 1 0 0 ] [ 0 0 -1 0 ] 0 1 1\n",
            "}}\n"
        ),
        min.x, min.y, min.z, max.x, min.y, min.z, min.x, max.y, min.z, textures[0],
        min.x, min.y, max.z, min.x, max.y, max.z, max.x, min.y, max.z, textures[1],
        min.x, min.y, min.z, min.x, min.y, max.z, max.x, min.y, min.z, textures[2],
        min.x, max.y, min.z, max.x, max.y, min.z, max.x, max.y, max.z, textures[3],
        min.x, min.y, min.z, min.x, max.y, min.z, min.x, min.y, max.z, textures[4],
        max.x, min.y, min.z, max.x, min.y, max.z, max.x, max.y, min.z, textures[5],
    )
}

#[test]
fn skip_face_preserves_solid_collision_and_entity_clip_roles_ignore_tool_textures() {
    // 1. Worldsolid brush with 5 normal faces + 1 tools/skip face:
    //    only 5 visible faces, and collision MUST remain active (ALL).
    let mixed_skip_brush = synthetic_box_brush(
        Vec3::new(64.0, -64.0, 0.0),
        Vec3::new(96.0, 64.0, 128.0),
        [
            "urban/concrete_floor",
            "urban/concrete_floor",
            "urban/concrete_floor",
            "urban/concrete_floor",
            "tools/skip",
            "urban/concrete_floor",
        ],
    );
    // 2. All-skip brush: 0 visible faces and 0 collision brushes.
    let all_skip_brush = synthetic_box_brush(
        Vec3::new(-160.0, -32.0, 0.0),
        Vec3::new(-128.0, 32.0, 64.0),
        ["tools/skip"; 6],
    );
    // 3. func_playerclip textured with tools/clip must still ONLY block PLAYER (not BAG).
    let pclip_with_clip_tex = synthetic_box_brush(
        Vec3::new(-96.0, -64.0, 0.0),
        Vec3::new(-64.0, 64.0, 128.0),
        ["tools/clip"; 6],
    );
    // 4. func_illusionary textured with tools/clip must still remain non-solid.
    let illus_with_clip_tex = synthetic_box_brush(
        Vec3::new(-32.0, 128.0, 0.0),
        Vec3::new(32.0, 160.0, 128.0),
        ["tools/clip"; 6],
    );

    let map_src = format!(
        "{{\n\"classname\" \"worldspawn\"\n\"mapversion\" \"220\"\n{mixed_skip_brush}{all_skip_brush}}}\n{{\n\"classname\" \"func_playerclip\"\n{pclip_with_clip_tex}}}\n{{\n\"classname\" \"func_illusionary\"\n{illus_with_clip_tex}}}\n"
    );
    let parsed = ParsedValveMap::parse(&map_src).expect("synthetic map parses");
    assert_eq!(parsed.visible_faces.len(), 5, "skip face hidden, 5 solid faces kept");
    assert_eq!(
        parsed.collision.brushes.len(),
        2,
        "mixed skip solid + func_playerclip kept; all-skip + func_illusionary excluded"
    );

    let world = parsed.into_collision_world();

    // Mixed skip worldspawn solid at x in [64, 96] blocks both PLAYER and BAG
    let hit_p = world.trace_hull(
        Vec3::new(0.0, 0.0, 48.0),
        Vec3::new(140.0, 0.0, 48.0),
        PLAYER_HULL_MINS,
        PLAYER_HULL_MAXS,
        CollisionMask::PLAYER,
    );
    assert!(hit_p.fraction < 1.0, "skip-faced solid brush must block player");
    let hit_b = world.trace_hull(
        Vec3::new(0.0, 0.0, 48.0),
        Vec3::new(140.0, 0.0, 48.0),
        FOOTBAG_HULL_MINS,
        FOOTBAG_HULL_MAXS,
        CollisionMask::BAG,
    );
    assert!(hit_b.fraction < 1.0, "skip-faced solid brush must block bag");

    // func_playerclip with tools/clip at x in [-96, -64] blocks PLAYER, lets BAG pass
    let p_blocked = world.trace_hull(
        Vec3::new(0.0, 0.0, 48.0),
        Vec3::new(-140.0, 0.0, 48.0),
        PLAYER_HULL_MINS,
        PLAYER_HULL_MAXS,
        CollisionMask::PLAYER,
    );
    assert!(p_blocked.fraction < 1.0, "func_playerclip must block player even with tools/clip");
    let b_clear = world.trace_hull(
        Vec3::new(0.0, 0.0, 48.0),
        Vec3::new(-140.0, 0.0, 48.0),
        FOOTBAG_HULL_MINS,
        FOOTBAG_HULL_MAXS,
        CollisionMask::BAG,
    );
    assert_eq!(b_clear.fraction, 1.0, "func_playerclip with tools/clip must NOT block bag");

    // func_illusionary with tools/clip at y in [128, 160] blocks neither
    let illus_pass = world.trace_hull(
        Vec3::new(0.0, 64.0, 48.0),
        Vec3::new(0.0, 200.0, 48.0),
        PLAYER_HULL_MINS,
        PLAYER_HULL_MAXS,
        CollisionMask::ALL,
    );
    assert_eq!(illus_pass.fraction, 1.0);
}

#[test]
fn valve_map_fallback_spawn_synthesis_nan_uv_rejection_and_quake1_rotated_uvs() {
    // 1. Fallback spawn synthesis when map lacks info_player_start
    let floor = synthetic_box_brush(
        Vec3::new(-256.0, -256.0, -32.0),
        Vec3::new(256.0, 512.0, 0.0),
        ["urban/concrete_floor"; 6],
    );
    let no_spawn_map = format!("{{\n\"classname\" \"worldspawn\"\n\"mapversion\" \"220\"\n{floor}}}\n");
    let parsed = ParsedValveMap::parse(&no_spawn_map).expect("map without info_player_start parses");
    assert!(parsed.used_fallback_spawn);
    assert!((parsed.spawn_origin.z - 36.0).abs() < 0.5);
    assert!(parsed
        .spawns
        .iter()
        .any(|s| matches!(s.spawn.kind, wv_core::ecs::SpawnKind::Player)));
    assert!(parsed
        .spawns
        .iter()
        .any(|s| matches!(s.spawn.kind, wv_core::ecs::SpawnKind::Footbag)));

    // 2. Reject NaN / Inf UV floats in .map
    let nan_axis_map = "{\n\"classname\" \"worldspawn\"\n\"mapversion\" \"220\"\n{\n( 0 0 0 ) ( 64 0 0 ) ( 0 64 0 ) tex [ NaN 0 0 0 ] [ 0 -1 0 0 ] 0 1 1\n}\n}\n";
    assert!(ParsedValveMap::parse(nan_axis_map).is_err(), "NaN UV axis must be rejected");
    let inf_scale_map = "{\n\"classname\" \"worldspawn\"\n\"mapversion\" \"220\"\n{\n( 0 0 0 ) ( 64 0 0 ) ( 0 64 0 ) tex [ 1 0 0 0 ] [ 0 -1 0 0 ] 0 inf 1\n}\n}\n";
    assert!(ParsedValveMap::parse(inf_scale_map).is_err(), "Inf scale must be rejected");

    // 3. Quake-1 fallback UV rotation changes UVs vs rotation = 0
    fn quake1_box(rot: f32) -> String {
        format!(
            concat!(
                "{{\n\"classname\" \"worldspawn\"\n{{\n",
                "( 0 0 0 ) ( 64 0 0 ) ( 0 64 0 ) tex 0 0 {rot} 1 1\n",
                "( 0 0 64 ) ( 0 64 64 ) ( 64 0 64 ) tex 0 0 {rot} 1 1\n",
                "( 0 0 0 ) ( 0 0 64 ) ( 64 0 0 ) tex 0 0 {rot} 1 1\n",
                "( 0 64 0 ) ( 64 64 0 ) ( 64 64 64 ) tex 0 0 {rot} 1 1\n",
                "( 0 0 0 ) ( 0 64 0 ) ( 0 0 64 ) tex 0 0 {rot} 1 1\n",
                "( 64 0 0 ) ( 64 0 64 ) ( 64 64 0 ) tex 0 0 {rot} 1 1\n",
                "}}\n}}\n"
            ),
            rot = rot
        )
    }
    let q0 = ParsedValveMap::parse(&quake1_box(0.0))
        .unwrap()
        .to_bsp_render_data(Vec::new());
    let q45 = ParsedValveMap::parse(&quake1_box(45.0))
        .unwrap()
        .to_bsp_render_data(Vec::new());
    let uvs0: Vec<[f32; 2]> = q0.vertices.iter().map(|v| v.uv).collect();
    let uvs45: Vec<[f32; 2]> = q45.vertices.iter().map(|v| v.uv).collect();
    assert_ne!(uvs0, uvs45, "Quake-1 fallback UVs must rotate with rotation");
    assert_eq!(&q0.lightmap.data[0..4], &[160, 160, 160, 255]);
}

#[test]
fn bsp30_rejects_negative_lump_offset_and_oob_indices_without_panicking() {
    // 1. Negative lump offset (-1i32) must return Err instead of overflow panic
    let mut bad_lump = vec![0u8; 256];
    bad_lump[0..4].copy_from_slice(&30i32.to_le_bytes());
    bad_lump[4..8].copy_from_slice(&(-1i32).to_le_bytes());
    bad_lump[8..12].copy_from_slice(&16i32.to_le_bytes());
    assert!(Bsp30World::parse(&bad_lump).is_err());

    // 2. Negative lump length (-8i32) must return Err
    let mut bad_len = vec![0u8; 256];
    bad_len[0..4].copy_from_slice(&30i32.to_le_bytes());
    bad_len[4..8].copy_from_slice(&128i32.to_le_bytes());
    bad_len[8..12].copy_from_slice(&(-8i32).to_le_bytes());
    assert!(Bsp30World::parse(&bad_len).is_err());

    // 3. Corrupt clipnode plane_index in real hall.bsp must return Err cleanly
    let hall_path = workspace_root().join("apps/world/content/hall.bsp");
    let mut hall_bytes = std::fs::read(hall_path).unwrap();
    let clip_off = i32::from_le_bytes(hall_bytes[4 + 9 * 8..8 + 9 * 8].try_into().unwrap()) as usize;
    hall_bytes[clip_off..clip_off + 4].copy_from_slice(&999_999i32.to_le_bytes());
    assert!(Bsp30World::parse(&hall_bytes).is_err());

    // 4. Corrupt surfedge index in real hall.bsp must return Err cleanly
    let mut hall_bad_edge = std::fs::read(workspace_root().join("apps/world/content/hall.bsp")).unwrap();
    let surf_off = i32::from_le_bytes(hall_bad_edge[4 + 13 * 8..8 + 13 * 8].try_into().unwrap()) as usize;
    hall_bad_edge[surf_off..surf_off + 4].copy_from_slice(&999_999i32.to_le_bytes());
    assert!(Bsp30World::parse(&hall_bad_edge).is_err());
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
    let chained_args = con.complete("sv_cheats 1; spawn f");
    assert_eq!(chained_args.first().map(|c| c.text.as_str()), Some("spawn footbag"));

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
    let mut rec_with_frame = DemoRecording::new("alley_yard", "1.0", 30.0);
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
    let root = workspace_root();
    let alley_src =
        std::fs::read_to_string(root.join("assets/footbag/maps/alley_yard.map")).unwrap();
    let alley = ParsedValveMap::parse(&alley_src).unwrap();
    let spawn = alley.spawn_origin;
    let cw = alley.into_collision_world();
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
