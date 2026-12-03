use std::path::{Path, PathBuf};
use wv_core::collision::{CollisionWorld, PLAYER_HULL_MAXS, PLAYER_HULL_MINS};
use wv_core::console::Console;
use wv_core::demo::{DemoFrame, DemoPlayer, DemoRecorder};
use wv_core::ecs::{EcsWorld, EntityKind, PoolTable, TriggerVolume};
use wv_core::entities::burger::{
    BurgerStreetState, STREET_BUILDINGS, STREET_COLS, STREET_ROWS,
};
use wv_core::entities::chess::{
    ChessBoardState, ChessOutcome, PieceColor, PieceKind, local_to_square, square_to_local,
};
use wv_core::entities::pool::{
    BALL_DIAMETER, BALL_RADIUS, BallStage, POCKETS, PoolGroup, PoolPhase, PoolTableState,
    RACK_IDS, ShotResult, TABLE_HALF_LENGTH, TABLE_HALF_WIDTH, can_place_cue_at, create_rack,
    shot_speed, stored_ball_position,
};
use wv_core::entities::portals::{
    PORTALS, PortalId, RoomId, get_room_portals, resolve_map_trigger_portal,
    resolve_portal_transition, resolve_room_spawn,
};
use wv_core::wmap::WorldMap;
use wv_core::{UNITS_PER_METRE, Vec3};

fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap()
        .to_path_buf()
}

#[test]
fn wave1_residual_hardening_bsp_demo_console() {
    // 1. Console: case-insensitive `target CLEAR` and `target None`
    let mut con = Console::new();
    con.submit("target bot_1");
    assert_eq!(con.target.as_deref(), Some("bot_1"));
    con.submit("target CLEAR");
    assert_eq!(con.target, None);
    con.submit("target bot_2");
    con.submit("target None");
    assert_eq!(con.target, None);

    // 2. DemoPlayer: NaN/Inf guards on seek_time, set_speed, set_trim
    let mut rec = DemoRecorder::new();
    rec.start("hall", "0.1.0", 30.0);
    rec.push_frame(DemoFrame {
        time: 0.0,
        sky_time: 0.17,
        players: Vec::new(),
        bags: Vec::new(),
        events: Vec::new(),
        inputs: Vec::new(),
    });
    rec.push_frame(DemoFrame {
        time: 2.0,
        sky_time: 0.17,
        players: Vec::new(),
        bags: Vec::new(),
        events: Vec::new(),
        inputs: Vec::new(),
    });
    let mut player = DemoPlayer::new(rec.stop().unwrap());
    player.seek_time(1.0);
    assert_eq!(player.current_time, 1.0);
    player.seek_time(f32::NAN);
    player.seek_time(f32::INFINITY);
    assert_eq!(player.current_time, 1.0);
    player.set_speed(1.5);
    player.set_speed(f32::NAN);
    player.set_speed(f32::NEG_INFINITY);
    assert_eq!(player.playback_speed, 1.5);

    // 3. KV3 .wmap: parses hall.wmap entities and scales ECS entities cleanly
    let root = workspace_root();
    let hall_src = std::fs::read_to_string(root.join("assets/world/maps/hall.wmap")).unwrap();
    let hall = WorldMap::from_kv3_str(&hall_src).expect("hall.wmap parses");
    let mut ecs = EcsWorld::new();
    hall.populate_ecs(&mut ecs);
    let tables: Vec<PoolTable> = ecs
        .world
        .query::<&PoolTable>()
        .iter()
        .map(|(_, t)| *t)
        .collect();
    assert!(!tables.is_empty(), "hall.wmap should spawn at least one pool table");
}

#[test]
fn pool_table_geometry_physics_and_8_ball_rules() {
    assert_eq!(POCKETS.len(), 6);
    assert!((shot_speed(0.0) - 0.0).abs() < 1e-6);
    assert!((shot_speed(1.0) - 7.5).abs() < 1e-5);
    let tray0 = stored_ball_position(1);
    assert!(tray0[0] > 0.5 && tray0[1] > 0.33);

    let rack = create_rack();
    assert_eq!(rack.len(), 16);
    // Ball 8 is at center of row 2 (index 4 in RACK_IDS)
    assert_eq!(RACK_IDS[4], 8);
    assert!(!can_place_cue_at(&rack, 0.0, TABLE_HALF_LENGTH * 0.5), "overlaps apex ball 1");
    assert!(!can_place_cue_at(&rack, TABLE_HALF_WIDTH, 0.0), "out of bounds");
    assert!(!can_place_cue_at(&rack, POCKETS[0].x, POCKETS[0].z), "over pocket");
    assert!(can_place_cue_at(&rack, 0.0, -TABLE_HALF_LENGTH * 0.5));

    // Ghost-ball raycast toward apex ball 1
    let mut table = PoolTableState::new(1, false);
    table.start_match("alice", "bob").unwrap();
    let ghost = table.ghost_ball_raycast(0.0).expect("ray hits apex ball");
    assert_eq!(ghost.target_ball_id, Some(1));
    assert!(ghost.distance > 0.5);

    // Break shot scatters balls and settles cleanly
    table.shoot(0.02, 0.95).unwrap();
    assert_eq!(table.phase, PoolPhase::Rolling);
    for _ in 0..600 {
        table.step(1.0 / 60.0);
        if table.phase != PoolPhase::Rolling {
            break;
        }
    }
    assert_ne!(table.phase, PoolPhase::Rolling, "balls must come to rest");
    assert!(table.shot_number >= 1);

    // Explicit 8-ball rule checks: group assignment, foul -> BallInHand, illegal 8-ball loss, legal win
    let mut rules_tbl = PoolTableState::new(2, false);
    rules_tbl.start_match("p1", "p2").unwrap();
    rules_tbl.resolve_shot(&ShotResult {
        first_contact: Some(3),
        potted: vec![3],
        rail_after_contact: true,
    });
    assert_eq!(rules_tbl.groups[0], Some(PoolGroup::Solid));
    assert_eq!(rules_tbl.groups[1], Some(PoolGroup::Stripe));
    assert_eq!(rules_tbl.turn, 0);

    // Foul: wrong ball contacted first -> BallInHand for p2
    rules_tbl.resolve_shot(&ShotResult {
        first_contact: Some(11),
        potted: vec![],
        rail_after_contact: true,
    });
    assert_eq!(rules_tbl.phase, PoolPhase::BallInHand);
    assert_eq!(rules_tbl.turn, 1);

    // Illegal 8-ball pocketed while solids/stripes still remain -> p1 wins
    rules_tbl.resolve_shot(&ShotResult {
        first_contact: Some(8),
        potted: vec![8],
        rail_after_contact: false,
    });
    assert_eq!(rules_tbl.phase, PoolPhase::Finished);
    assert_eq!(rules_tbl.winner.as_deref(), Some("p1"));

    // Legal 8-ball win when all player's group balls are pocketed
    let mut win_tbl = PoolTableState::new(3, false);
    win_tbl.start_match("p1", "p2").unwrap();
    win_tbl.groups = [Some(PoolGroup::Solid), Some(PoolGroup::Stripe)];
    for b in &mut win_tbl.balls {
        if PoolGroup::of_ball(b.id) == Some(PoolGroup::Solid) {
            b.pocketed = true;
            b.stage = BallStage::Stored;
        }
    }
    win_tbl.resolve_shot(&ShotResult {
        first_contact: Some(8),
        potted: vec![8],
        rail_after_contact: false,
    });
    assert_eq!(win_tbl.phase, PoolPhase::Finished);
    assert_eq!(win_tbl.winner.as_deref(), Some("p1"));

    // Cushion restitution sanity on isolated cue ball
    let mut solo = PoolTableState::new(4, false);
    solo.balls.retain(|b| b.id == 0);
    solo.balls[0].x = 0.0;
    solo.balls[0].z = 0.0;
    solo.phase = PoolPhase::Aiming;
    solo.shoot(std::f32::consts::FRAC_PI_2, 0.5).unwrap();
    for _ in 0..200 {
        solo.step(1.0 / 60.0);
        if solo.phase != PoolPhase::Rolling {
            break;
        }
    }
    assert!(solo.balls[0].x.abs() <= TABLE_HALF_WIDTH - BALL_RADIUS + 1e-4);
    assert!(solo.balls[0].z.abs() <= TABLE_HALF_LENGTH - BALL_RADIUS + 1e-4);
}

#[test]
fn chess_fide_rules_special_moves_draws_and_coordinates() {
    // 1. Coordinate mapping (`0.15 m` tiles)
    let (ax, az) = square_to_local(0, 0);
    assert!((ax - (-0.525)).abs() < 1e-6 && (az - 0.525).abs() < 1e-6);
    let (hx, hz) = square_to_local(7, 7);
    assert!((hx - 0.525).abs() < 1e-6 && (hz - (-0.525)).abs() < 1e-6);
    assert_eq!(local_to_square(ax, az), Some((0, 0)));
    assert_eq!(local_to_square(hx, hz), Some((7, 7)));
    assert_eq!(local_to_square(1.0, 0.0), None);

    // 2. Startpos 20 legal moves & Fool's mate checkmate
    let mut game = ChessBoardState::new(1, true);
    assert_eq!(game.legal_moves_lan().len(), 20);
    assert!(game.pick_bot_move(42).is_some());
    for mv in ["f2f3", "e7e5", "g2g4", "d8h4"] {
        game.make_move_lan(mv).unwrap();
    }
    assert_eq!(
        game.outcome,
        Some(ChessOutcome::Checkmate {
            winner: PieceColor::Black
        })
    );
    assert!(game.legal_moves().is_empty());

    // 3. En passant + Kingside castling + Pawn promotion
    let mut g2 = ChessBoardState::new(2, false);
    for mv in ["e2e4", "a7a6", "e4e5", "d7d5", "e5d6"] {
        let rec = g2.make_move_lan(mv).unwrap();
        if mv == "e5d6" {
            assert!(rec.is_en_passant);
            assert_eq!(rec.captured, Some(PieceKind::Pawn));
        }
    }
    // Clear kingside for White castling
    for mv in ["c7c6", "g1f3", "b7b6", "f1e2", "h7h6", "e1g1"] {
        let rec = g2.make_move_lan(mv).unwrap();
        if mv == "e1g1" {
            assert!(rec.is_castle);
        }
    }
    // Pawn promotion on clean board (b-pawn marches to d8q)
    let mut promo = ChessBoardState::new(5, false);
    for mv in [
        "b2b4", "g8f6", "b4b5", "a7a6", "b5b6", "b8c6", "b6c7", "a6a5", "c7d8q",
    ] {
        promo.make_move_lan(mv).unwrap();
    }
    assert_eq!(
        promo.piece_at(59).map(|p| p.kind),
        Some(PieceKind::Queen),
        "d8 should have promoted Queen"
    );

    // 4. Threefold repetition
    let mut rep = ChessBoardState::new(3, false);
    for mv in [
        "g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6", "f3g1", "f6g8",
    ] {
        rep.make_move_lan(mv).unwrap();
    }
    assert_eq!(rep.outcome, Some(ChessOutcome::ThreefoldRepetition));

    // 5. Insufficient material (lone kings)
    let mut kvk = ChessBoardState::new(4, false);
    kvk.board = [None; 64];
    kvk.board[0] = Some(wv_core::entities::chess::ChessPiece {
        color: PieceColor::White,
        kind: PieceKind::King,
    });
    kvk.board[63] = Some(wv_core::entities::chess::ChessPiece {
        color: PieceColor::Black,
        kind: PieceKind::King,
    });
    assert!(kvk.is_insufficient_material());
}

#[test]
fn burger_street_grid_astar_and_portals() {
    let street = BurgerStreetState::new();
    assert_eq!(street.tiles.len(), STREET_COLS * STREET_ROWS);
    assert_eq!(STREET_BUILDINGS.len(), 3);

    // Walkable vs solid checks
    assert!(street.is_position_clear(0.0, 2.5));
    assert!(!street.is_position_clear(-6.0, -3.0), "inside Pool Hall facade");
    assert!(!street.is_position_clear(20.0, 0.0), "outside world bounds");

    // A* path from Pool Hall door (-6, 0) to Surf Arena door (0, 11)
    let path = street
        .find_path([-6.0, 0.0], [0.0, 11.0])
        .expect("path across street crosswalk must exist");
    assert!(path.len() >= 10);
    for pt in &path {
        assert!(street.is_position_clear(pt[0], pt[1]));
    }

    // Slide against north facade
    let slide = street.move_and_slide(-4.0, 0.0, 1.0, 1.0, 0.0, 0.5);
    assert!(street.is_position_clear(slide.x, slide.z));

    // All 6 Portals + room spawns
    assert_eq!(PORTALS.len(), 6);
    assert_eq!(get_room_portals(RoomId::Street).len(), 3);
    let tr = resolve_portal_transition(
        RoomId::Hall,
        [0.0, 0.0, 6.5],
        Some(PortalId::HallToStreet),
        None,
    )
    .expect("hall-to-street within 3.0m radius");
    assert_eq!(tr.target_room, RoomId::Street);
    assert!((tr.spawn_pose.x - (-6.0)).abs() < 1e-5);
    assert!(resolve_portal_transition(
        RoomId::Hall,
        [10.0, 0.0, 0.0],
        Some(PortalId::HallToStreet),
        None,
    )
    .is_none());
    let surf_def = resolve_room_spawn(RoomId::Surf, None);
    assert!((surf_def.y - 4.2).abs() < 1e-5);

    // .map trigger_portal resolution on an inline synthetic Valve 220 map
    let hall_src =
        std::fs::read_to_string(workspace_root().join("assets/world/maps/hall.wmap")).unwrap();
    let mut hall_wmap = WorldMap::from_kv3_str(&hall_src).unwrap();
    hall_wmap.entities.push(wv_core::wmap::WorldEntityDef {
        id: 901,
        position: Vec3::new(-320.0, -160.0, 0.0),
        yaw: 0.0,
        kind: wv_core::wmap::WorldEntityKind::Portal {
            label: "PORTAL A".to_string(),
            target_map: "hall".to_string(),
            target_spawn: "default".to_string(),
        },
    });
    hall_wmap.entities.push(wv_core::wmap::WorldEntityDef {
        id: 902,
        position: Vec3::new(320.0, -160.0, 0.0),
        yaw: std::f32::consts::PI,
        kind: wv_core::wmap::WorldEntityKind::Portal {
            label: "PORTAL B".to_string(),
            target_map: "hall".to_string(),
            target_spawn: "default".to_string(),
        },
    });
    let mut map_ecs = EcsWorld::new();
    hall_wmap.populate_ecs(&mut map_ecs);
    let triggers: Vec<(Vec3, TriggerVolume)> = map_ecs
        .world
        .query::<(&wv_core::ecs::Transform, &TriggerVolume)>()
        .iter()
        .map(|(_, (tf, tv))| (tf.position, tv.clone()))
        .collect();
    assert!(triggers.len() >= 2);
    let hit_portal = resolve_map_trigger_portal(
        triggers.iter().map(|(p, v)| (*p, v)),
        triggers[0].0,
        PLAYER_HULL_MINS,
        PLAYER_HULL_MAXS,
    );
    assert!(hit_portal.is_some());
}

#[test]
fn ecs_step_entities_drives_pool_and_chess_together() {
    let mut ecs = EcsWorld::new_with_scale(UNITS_PER_METRE);
    let _p = ecs.spawn_player(1, Vec3::new(0.0, 0.0, 36.0), 0.0, false);
    let pool_e = ecs.spawn_by_kind(EntityKind::PoolTable, Vec3::new(128.0, 0.0, 0.0), 0.0);
    let chess_e = ecs.spawn_by_kind(EntityKind::ChessBoard, Vec3::new(-128.0, 0.0, 0.0), 0.0);
    {
        let mut tbl = ecs.world.get::<&mut PoolTableState>(pool_e).unwrap();
        tbl.start_match("a", "b").unwrap();
        tbl.shoot(0.0, 0.6).unwrap();
    }

    for _ in 0..30 {
        ecs.step_entities(1.0 / 60.0, &CollisionWorld::Empty);
    }

    let tbl = ecs.world.get::<&PoolTableState>(pool_e).unwrap();
    assert!(tbl.balls.iter().any(|b| b.id != 0 && (b.vx.abs() > 0.0 || b.vz.abs() > 0.0)) || tbl.shot_number > 0);
    let chess = ecs.world.get::<&ChessBoardState>(chess_e).unwrap();
    assert_eq!(chess.legal_moves_lan().len(), 20);
}

#[test]
fn pool_pockets_corner_and_side_via_physics_shot() {
    // 1. Side pocket shot: cue ball hits object ball 1 straight into right side pocket (+0.7025, 0.0)
    let mut side_tbl = PoolTableState::new(10, false);
    side_tbl.start_match("alice", "bob").unwrap();
    side_tbl.balls.retain(|b| b.id == 0 || b.id == 1);
    for b in &mut side_tbl.balls {
        b.pocketed = false;
        b.stage = BallStage::Table;
        b.vx = 0.0;
        b.vz = 0.0;
        if b.id == 0 {
            b.x = 0.0;
            b.z = 0.0;
        } else {
            b.x = 0.35;
            b.z = 0.0;
        }
    }
    side_tbl.shoot(std::f32::consts::FRAC_PI_2, 0.6).unwrap();
    for _ in 0..480 {
        side_tbl.step(1.0 / 60.0);
        if side_tbl.phase != PoolPhase::Rolling && !side_tbl.any_return_ball_active() {
            break;
        }
    }
    let b1 = side_tbl.balls.iter().find(|b| b.id == 1).unwrap();
    assert!(b1.pocketed, "object ball 1 must pocket in side pocket");
    assert_eq!(b1.stage, BallStage::Stored);

    // 2. Corner pocket shot: cue ball drives object ball 2 straight into (+X, +Z) corner pocket (+0.675, +1.31)
    let mut corner_tbl = PoolTableState::new(11, false);
    corner_tbl.start_match("alice", "bob").unwrap();
    corner_tbl.balls.retain(|b| b.id == 0 || b.id == 2);
    let pk = POCKETS[5]; // (+0.675, +1.31)
    let obj_x = 0.30f32;
    let obj_z = 0.92f32;
    let to_pk_x = pk.x - obj_x;
    let to_pk_z = pk.z - obj_z;
    let len = to_pk_x.hypot(to_pk_z);
    let dir_x = to_pk_x / len;
    let dir_z = to_pk_z / len;
    // Place cue ball inline behind ball 2 aimed straight into the corner pocket
    let cue_x = obj_x - dir_x * 0.25;
    let cue_z = obj_z - dir_z * 0.25;
    for b in &mut corner_tbl.balls {
        b.pocketed = false;
        b.stage = BallStage::Table;
        b.vx = 0.0;
        b.vz = 0.0;
        if b.id == 0 {
            b.x = cue_x;
            b.z = cue_z;
        } else {
            b.x = obj_x;
            b.z = obj_z;
        }
    }
    let yaw = dir_x.atan2(dir_z);
    corner_tbl.shoot(yaw, 0.65).unwrap();
    for _ in 0..480 {
        corner_tbl.step(1.0 / 60.0);
        if corner_tbl.phase != PoolPhase::Rolling && !corner_tbl.any_return_ball_active() {
            break;
        }
    }
    let b2 = corner_tbl.balls.iter().find(|b| b.id == 2).unwrap();
    assert!(b2.pocketed, "object ball 2 must pocket in corner pocket");
    assert_eq!(b2.stage, BallStage::Stored);
}

#[test]
fn pool_break_overlap_scratch_headspot_and_nan_raycast() {
    // 1. Power=1.0 break across 11 angles: max ball-ball overlap < 0.5 mm
    let mut max_overlap_m = 0.0f32;
    for step_idx in -5..=5 {
        let yaw = step_idx as f32 * 0.02;
        let mut tbl = PoolTableState::new(20, false);
        tbl.start_match("a", "b").unwrap();
        tbl.shoot(yaw, 1.0).unwrap();
        for _ in 0..180 {
            tbl.step(1.0 / 60.0);
            for i in 0..tbl.balls.len() {
                if tbl.balls[i].pocketed || tbl.balls[i].stage != BallStage::Table {
                    continue;
                }
                for j in (i + 1)..tbl.balls.len() {
                    if tbl.balls[j].pocketed || tbl.balls[j].stage != BallStage::Table {
                        continue;
                    }
                    let d = (tbl.balls[j].x - tbl.balls[i].x)
                        .hypot(tbl.balls[j].z - tbl.balls[i].z);
                    if d < BALL_DIAMETER {
                        max_overlap_m = max_overlap_m.max(BALL_DIAMETER - d);
                    }
                }
            }
            if tbl.phase != PoolPhase::Rolling {
                break;
            }
        }
    }
    assert!(
        max_overlap_m < 0.0005,
        "max ball-ball penetration on power=1.0 breaks must be < 0.5 mm, got {} mm",
        max_overlap_m * 1000.0
    );

    // 2. Occupied head-spot scratch placement + shoot overlap guard
    let mut scratch_tbl = PoolTableState::new(21, false);
    scratch_tbl.start_match("a", "b").unwrap();
    if let Some(b1) = scratch_tbl.balls.iter_mut().find(|b| b.id == 1) {
        b1.x = 0.0;
        b1.z = -TABLE_HALF_LENGTH * 0.5;
    }
    if let Some(cue) = scratch_tbl.balls.iter_mut().find(|b| b.id == 0) {
        cue.pocketed = true;
        cue.stage = BallStage::Stored;
    }
    scratch_tbl.resolve_shot(&ShotResult {
        first_contact: Some(1),
        potted: vec![0],
        rail_after_contact: false,
    });
    assert_eq!(scratch_tbl.phase, PoolPhase::BallInHand);
    let cue = scratch_tbl.balls.iter().find(|b| b.id == 0).unwrap();
    let b1 = scratch_tbl.balls.iter().find(|b| b.id == 1).unwrap();
    let (b1x, b1z) = (b1.x, b1.z);
    let dist = (cue.x - b1x).hypot(cue.z - b1z);
    assert!(
        dist >= BALL_DIAMETER - 1e-4,
        "scratched cue ball must not overlap ball at head spot (dist={dist})"
    );
    assert!(can_place_cue_at(&scratch_tbl.balls, cue.x, cue.z));

    // Direct overlap check blocks shooting if balls overlap
    if let Some(cue_mut) = scratch_tbl.balls.iter_mut().find(|b| b.id == 0) {
        cue_mut.x = b1x;
        cue_mut.z = b1z;
    }
    assert!(scratch_tbl.shoot(0.0, 0.5).is_err());

    // 3. ghost_ball_raycast(NaN / Inf) returns None
    assert!(scratch_tbl.ghost_ball_raycast(f32::NAN).is_none());
    assert!(scratch_tbl.ghost_ball_raycast(f32::INFINITY).is_none());
}

#[test]
fn nan_guards_for_demo_and_burger() {
    // 1. DemoPlayer::sample_at(NaN) returns None
    let mut rec = DemoRecorder::new();
    rec.start("test", "0.1.0", 30.0);
    rec.push_frame(DemoFrame {
        time: 0.0,
        sky_time: 0.2,
        players: Vec::new(),
        bags: Vec::new(),
        events: Vec::new(),
        inputs: Vec::new(),
    });
    rec.push_frame(DemoFrame {
        time: 1.0,
        sky_time: 0.4,
        players: Vec::new(),
        bags: Vec::new(),
        events: Vec::new(),
        inputs: Vec::new(),
    });
    let player = DemoPlayer::new(rec.stop().unwrap());
    assert!(player.sample_at(f32::NAN).is_none());
    assert!(player.sample_at(f32::INFINITY).is_none());

    // 2. BurgerStreetState::move_and_slide(NaN) returns finite result
    let street = BurgerStreetState::new();
    let res = street.move_and_slide(0.0, 2.5, f32::NAN, 0.0, 0.0, 0.1);
    assert!(res.x.is_finite() && res.z.is_finite() && res.vx.is_finite() && res.vz.is_finite());
    let res_pos_nan = street.move_and_slide(f32::NAN, f32::INFINITY, 1.0, 0.0, f32::NAN, f32::NAN);
    assert!(
        res_pos_nan.x.is_finite()
            && res_pos_nan.z.is_finite()
            && res_pos_nan.vx.is_finite()
            && res_pos_nan.vz.is_finite()
    );

    // 3. Wave 2 residual hardening: DemoPlayer::step overflow and FreeCamRig::step NaN
    let mut loop_player = player;
    loop_player.looping = true;
    loop_player.set_speed(2.0);
    let huge_step = loop_player.step(f32::MAX);
    assert!(huge_step.is_some());
    assert!(loop_player.current_time.is_finite());
    assert!(loop_player.current_time >= loop_player.trim_in && loop_player.current_time <= loop_player.trim_out);
    loop_player.trim_in = f32::NAN;
    loop_player.trim_out = f32::INFINITY;
    loop_player.seek_time(0.1);
    let _ = loop_player.step(0.016);
    assert!(loop_player.trim_in.is_finite() && loop_player.trim_out.is_finite());
    assert!(loop_player.current_time.is_finite());

    let mut rig = wv_core::demo::FreeCamRig::default();
    rig.step(f32::NAN, Vec3::new(1.0, 0.0, 0.0), (0.5, 0.5), 1.0, false, false);
    assert!(rig.pos.x.is_finite() && rig.yaw.is_finite());
    rig.step(0.016, Vec3::new(f32::NAN, 1.0, f32::INFINITY), (f32::NAN, f32::INFINITY), f32::NAN, false, false);
    assert!(rig.pos.x.is_finite() && rig.pos.y.is_finite() && rig.pos.z.is_finite());
    assert!(rig.yaw.is_finite() && rig.pitch.is_finite() && rig.roll.is_finite());
}

#[test]
fn pool_rolling_quaternion_aim_guide_cue_and_house_bot() {
    let mut table = PoolTableState::new(77, true);
    table.start_match("alice", "House Bot").unwrap();

    // All balls start with identity orientation quaternion
    for b in &table.balls {
        assert_eq!(b.q, [0.0, 0.0, 0.0, 1.0]);
    }

    // Cut shot aim guide returns ghost impact, target direction, and cue-ball tangent
    table.cue_yaw = 0.022;
    let guide = table.ghost_hit().expect("aim guide hits rack");
    assert_eq!(guide.target_ball_id, Some(1));
    assert!(guide.cue_tangent_dir.is_some(), "cut shot produces cue-ball tangent");

    // Cue visual state elevates cleanly above rail
    let cue_vis = table.cue_visual_state().expect("cue visible while aiming");
    assert!(cue_vis.elevation >= 0.11);
    assert!(cue_vis.butt[1] > cue_vis.tip[1], "cue butt rises above tip");

    // Shoot and verify cue ball orientation rotates and remains normalized
    table.shoot(0.02, 0.85).unwrap();
    assert!((table.strike_anim - 1.0).abs() < 1e-6);
    for _ in 0..30 {
        table.step(1.0 / 60.0);
    }
    let cue = table.balls.iter().find(|b| b.id == 0).unwrap();
    let qlen = (cue.q[0] * cue.q[0] + cue.q[1] * cue.q[1] + cue.q[2] * cue.q[2] + cue.q[3] * cue.q[3]).sqrt();
    assert!((qlen - 1.0).abs() < 1e-4, "quaternion stays normalized");
    assert!((cue.q[3] - 1.0).abs() > 1e-3, "rolling integrates ball orientation");

    // Reset rack & verify house bot takes its turn cleanly
    table.reset_rack();
    assert_eq!(table.phase, PoolPhase::Aiming);
    assert!(table.place_cue_ball(0.0, -0.5));
    table.turn = 1;
    let mut bot_shot = false;
    for _ in 0..90 {
        if table.step_house_bot(1.0 / 60.0) {
            bot_shot = true;
            break;
        }
    }
    assert!(bot_shot, "house bot shoots on its turn");
    assert_eq!(table.phase, PoolPhase::Rolling);
}
