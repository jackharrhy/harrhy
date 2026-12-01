use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};

use wv_core::collision::CollisionMask;
use wv_core::ecs::{
    BurgerOverview, ChessBoard, EcsWorld, LightEmitter, PoolTable, SpawnPoint, TriggerKind,
    TriggerVolume,
};
use wv_core::kv3::{self, KvDocument, KvValue};
use wv_core::schmovement::{
    GoldSrcMovementConfig, GoldSrcMovementInput, GoldSrcMovementState, step_goldsrc_player,
};
use wv_core::wmap::{
    BrushOp, BrushShape, CardinalDir, CoopeditHistory, SkyMode, WorldBrush, WorldEntityKind,
    WorldMap,
};
use wv_core::wmat::{MaterialRegistry, ProceduralPattern, WorldMaterial};
use wv_core::wpak;
use wv_core::Vec3;

fn workspace_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .and_then(Path::parent)
        .expect("workspace root")
        .to_path_buf()
}

#[test]
fn kv3_parse_and_pretty_print_roundtrip_is_identical() {
    let input = r#"// world format:map version:1
// leading comment
{
	name = "test_room",
	enabled = true,
	count = 42,
	ratio = 0.75,
	empty = null,
	pos = vec3(12, -34.5, 64),
	tint = color(#ffd29c),
	alpha_tint = color(#47d1ff80),
	list = [1, 2, 3,], /* trailing comma + block comment */
	nested = {
		label = "line1\nline2\t\"quoted\""
	},
}
"#;

    let doc1 = kv3::parse_document(input).expect("initial KV3 parse should succeed");
    assert_eq!(doc1.format, "map");
    assert_eq!(doc1.version, 1);
    assert_eq!(doc1.root.get("name").and_then(KvValue::as_str), Some("test_room"));
    assert_eq!(doc1.root.get("enabled").and_then(KvValue::as_bool), Some(true));
    assert_eq!(doc1.root.get("count").and_then(KvValue::as_i64), Some(42));
    assert_eq!(doc1.root.get("pos").and_then(KvValue::as_vec3), Some([12.0, -34.5, 64.0]));
    assert!(doc1.root.get("empty") == Some(&KvValue::Null));

    let printed1 = doc1.to_kv3_string();
    let doc2 = KvDocument::parse(&printed1).expect("re-parse of pretty-printed KV3");
    let printed2 = doc2.to_kv3_string();

    assert_eq!(doc1, doc2, "parsed AST must match after roundtrip");
    assert_eq!(printed1, printed2, "pretty-printed KV3 must be deterministic");
}

#[test]
fn wpak_encode_decode_roundtrip_and_crc_validation() {
    let raw = b"repeated_aaaaaaaabbbbbbbbcccccccc_world_payload_1234567890";
    let packed_raw = wpak::encode_bytes("bin", 2, raw, false).expect("raw encode");
    assert!(wpak::is_wpak(&packed_raw));
    let decoded_raw = wpak::decode_bytes(&packed_raw).expect("raw decode");
    assert_eq!(decoded_raw.format, "bin");
    assert_eq!(decoded_raw.version, 2);
    assert_eq!(decoded_raw.payload, raw);

    let big_rep = vec![b'Z'; 512];
    let packed_rle = wpak::encode_bytes("map", 1, &big_rep, true).expect("rle encode");
    assert!(packed_rle.len() < big_rep.len(), "RLE should shrink repetitive payloads");
    let decoded_rle = wpak::decode_bytes(&packed_rle).expect("rle decode");
    assert_eq!(decoded_rle.flags, wpak::FLAG_RLE);
    assert_eq!(decoded_rle.payload, big_rep);

    // Corrupt a payload byte and confirm CRC32 rejects it
    let mut corrupted = packed_raw.clone();
    let last = corrupted.len() - 1;
    corrupted[last] ^= 0xFF;
    let err = wpak::decode_bytes(&corrupted).expect_err("corrupted WPAK must fail CRC32");
    assert!(err.0.contains("CRC32"));

    // KvDocument roundtrip through WPAK
    let doc = KvDocument::new(
        "mat",
        1,
        KvValue::object(vec![
            ("id", KvValue::Str("brick".into())),
            ("roughness", KvValue::Float(0.88)),
        ]),
    );
    let packed_kv = wpak::encode_kv3(&doc, true).expect("encode_kv3");
    let decoded_kv = wpak::decode_kv3(&packed_kv).expect("decode_kv3");
    assert_eq!(decoded_kv, doc);
}

#[test]
fn wmat_registry_loads_all_11_world_materials() {
    let dir = workspace_root().join("assets/world/materials");
    let mut reg = MaterialRegistry::empty();
    let count = reg.load_dir(&dir).expect("load_dir on assets/world/materials");
    assert_eq!(count, 11, "expected 11 .wmat material files");

    let expected = [
        ("asphalt", ProceduralPattern::Asphalt),
        ("brick", ProceduralPattern::Brick),
        ("concrete", ProceduralPattern::Concrete),
        ("felt", ProceduralPattern::Felt),
        ("lamp_warm", ProceduralPattern::Solid),
        ("portal_glow", ProceduralPattern::Glass),
        ("steel", ProceduralPattern::Steel),
        ("wainscot", ProceduralPattern::Wainscot),
        ("water", ProceduralPattern::Water),
        ("wood_ceiling", ProceduralPattern::WoodPlanks),
        ("wood_floor", ProceduralPattern::WoodPlanks),
    ];

    for (id, pattern) in expected {
        assert!(reg.contains(id), "missing material `{id}`");
        let mat = reg.get(id);
        assert_eq!(mat.procedural_pattern, pattern);

        // Verify KV3 roundtrip per material
        let serialized = mat.to_kv3_string();
        let reparsed = WorldMaterial::from_kv3_str(&serialized, id).expect("roundtrip .wmat");
        assert_eq!(reparsed.id, mat.id);
        assert_eq!(reparsed.procedural_pattern, mat.procedural_pattern);
        assert_eq!(reparsed.collision_mask, mat.collision_mask);
    }

    assert_eq!(reg.get("water").collision_mask, CollisionMask::NONE);
    assert_eq!(reg.get("portal_glow").collision_mask, CollisionMask::NONE);
    assert!(reg.get("lamp_warm").emissive[0] > 1.0, "lamp_warm should be HDR emissive");
}

fn load_world_room(name: &str) -> WorldMap {
    let path = workspace_root().join(format!("assets/world/maps/{name}.wmap"));
    let text = std::fs::read_to_string(&path)
        .unwrap_or_else(|e| panic!("failed to read {}: {e}", path.display()));
    WorldMap::from_kv3_str(&text)
        .unwrap_or_else(|e| panic!("failed to parse {}: {e}", path.display()))
}

#[test]
fn load_all_three_rooms_and_verify_bidirectional_portals_and_ecs() {
    let mut reg = MaterialRegistry::empty();
    reg.load_dir(&workspace_root().join("assets/world/materials"))
        .expect("load materials");

    let room_names = ["hall", "surf", "systems-garden"];
    let mut rooms: BTreeMap<String, WorldMap> = BTreeMap::new();
    for name in room_names {
        let map = load_world_room(name);
        assert_eq!(map.name, name);
        assert!(!map.brushes.is_empty(), "{name} should have brushes");
        assert!(!map.lights.is_empty(), "{name} should have lights");
        assert!(map.first_player_spawn().is_some(), "{name} should have a player spawn");

        // KV3 roundtrip check
        let serialized = map.to_kv3_string();
        let reparsed = WorldMap::from_kv3_str(&serialized).expect("reparse .wmap");
        assert_eq!(reparsed.name, map.name);
        assert_eq!(reparsed.brushes.len(), map.brushes.len());
        assert_eq!(reparsed.lights.len(), map.lights.len());
        assert_eq!(reparsed.entities.len(), map.entities.len());

        // Triplanar mesh build check
        let mesh = map.build_triplanar_mesh(&reg);
        assert!(!mesh.vertices.is_empty(), "{name} mesh should have vertices");
        assert_eq!(mesh.indices.len() % 3, 0, "{name} mesh indices must be triangles");

        rooms.insert(name.to_string(), map);
    }

    // Verify every pair of rooms has bidirectional portals!
    let mut edges: BTreeSet<(String, String)> = BTreeSet::new();
    for (src, map) in &rooms {
        for ent in &map.entities {
            if let WorldEntityKind::Portal { target_map, .. } = &ent.kind {
                assert!(
                    rooms.contains_key(target_map),
                    "portal in `{src}` points to unknown room `{target_map}`"
                );
                edges.insert((src.clone(), target_map.clone()));
            }
        }
    }
    for a in room_names {
        for b in room_names {
            if a != b {
                assert!(
                    edges.contains(&(a.to_string(), b.to_string())),
                    "missing portal from `{a}` to `{b}`"
                );
            }
        }
    }

    // Verify ECS population for Pool Hall (2 Pool tables, 2 Chess boards, 2 Portals, 6 Lights)
    let hall = &rooms["hall"];
    assert_eq!(hall.sky_mode, SkyMode::Indoor);
    let mut hall_ecs = EcsWorld::new();
    hall.populate_ecs(&mut hall_ecs);
    assert_eq!(hall_ecs.world.query::<&PoolTable>().iter().count(), 2);
    assert_eq!(hall_ecs.world.query::<&ChessBoard>().iter().count(), 2);
    assert_eq!(hall_ecs.world.query::<&SpawnPoint>().iter().count(), 1);
    assert_eq!(hall_ecs.world.query::<&LightEmitter>().iter().count(), 6);
    let hall_portals: Vec<String> = hall_ecs
        .world
        .query::<&TriggerVolume>()
        .iter()
        .filter_map(|(_, tv)| match &tv.kind {
            TriggerKind::Portal { target_map, .. } => Some(target_map.clone()),
            _ => None,
        })
        .collect();
    assert_eq!(hall_portals.len(), 2);

    // Verify ECS population for Systems Garden (Burger Overview + Portals + Lights)
    let garden = &rooms["systems-garden"];
    assert_eq!(garden.sky_mode, SkyMode::Night);
    let mut garden_ecs = EcsWorld::new();
    garden.populate_ecs(&mut garden_ecs);
    assert_eq!(garden_ecs.world.query::<&BurgerOverview>().iter().count(), 1);
    assert_eq!(garden_ecs.world.query::<&TriggerVolume>().iter().count(), 2);
}

#[test]
fn schmovement_walking_and_surfing_across_all_three_rooms() {
    let dt = 1.0 / 60.0;

    // 1. Hall: spawn lands cleanly on wood floor and walks North toward Chess room
    let hall = load_world_room("hall");
    let hall_col = hall.to_collision_world();
    let (spawn_pos, spawn_yaw) = hall.first_player_spawn().expect("hall spawn");
    let mut state = GoldSrcMovementState::new(spawn_pos);
    let cfg = GoldSrcMovementConfig::default();
    for _ in 0..45 {
        state = step_goldsrc_player(
            |s, e| hall_col.trace_player(s, e),
            state,
            GoldSrcMovementInput {
                forward: 1.0,
                side: 0.0,
                yaw: spawn_yaw,
                jump: false,
                speed_scale: 1.0,
            },
            dt,
            &cfg,
        );
    }
    assert!(state.on_ground, "player should be grounded on hall floor");
    assert!(
        (state.origin.z - 36.0).abs() < 1.0,
        "player standing center should be ~36u above z=0 floor, got {}",
        state.origin.z
    );
    assert!(
        state.origin.y > spawn_pos.y + 120.0,
        "player should walk North in hall (y={} -> {})",
        spawn_pos.y,
        state.origin.y
    );

    // 2. Surf: player slides along the banked ~51 deg surf wedge without getting stuck on_ground
    let surf = load_world_room("surf");
    let surf_col = surf.to_collision_world();
    // Drop onto the left banked wedge (id 4: x in -128..0, y in -224..352, z in 96..256, rising East)
    let mut surf_state = GoldSrcMovementState::new(Vec3::new(-80.0, -160.0, 240.0));
    surf_state.velocity = Vec3::new(0.0, 380.0, -40.0);
    let surf_cfg = GoldSrcMovementConfig::surf();
    for _ in 0..40 {
        surf_state = step_goldsrc_player(
            |s, e| surf_col.trace_player(s, e),
            surf_state,
            GoldSrcMovementInput {
                forward: 0.0,
                side: 1.0, // strafe right into the East-rising ramp
                yaw: std::f32::consts::FRAC_PI_2,
                jump: false,
                speed_scale: 1.0,
            },
            dt,
            &surf_cfg,
        );
    }
    assert!(
        !surf_state.on_ground,
        "banked 51-deg surf wedge must stay non-walkable (surfable)"
    );
    assert!(
        surf_state.origin.y > 0.0,
        "player should surf forward along the ramp, got y={}",
        surf_state.origin.y
    );

    // 3. Systems Garden: player walks smoothly up the North stairs onto the z=128 upper terrace
    let garden = load_world_room("systems-garden");
    let garden_col = garden.to_collision_world();
    let mut garden_state = GoldSrcMovementState::new(Vec3::new(0.0, 280.0, 40.0));
    for _ in 0..90 {
        garden_state = step_goldsrc_player(
            |s, e| garden_col.trace_player(s, e),
            garden_state,
            GoldSrcMovementInput {
                forward: 1.0,
                side: 0.0,
                yaw: std::f32::consts::FRAC_PI_2,
                jump: false,
                speed_scale: 1.0,
            },
            dt,
            &cfg,
        );
    }
    assert!(garden_state.on_ground, "player should remain grounded on stairs/terrace");
    assert!(
        garden_state.origin.z > 150.0,
        "player should climb stairs onto z=128 terrace (center ~164u), got z={}",
        garden_state.origin.z
    );
}

#[test]
fn coopedit_ops_undo_redo_and_raycast_brush_face() {
    let mut map = WorldMap::default();
    let mut history = CoopeditHistory::new();

    // 1. Place a brush
    let b1 = WorldBrush {
        id: 1,
        shape: BrushShape::Ramp {
            dir: CardinalDir::North,
        },
        mins: Vec3::new(0.0, 0.0, 0.0),
        maxs: Vec3::new(64.0, 128.0, 64.0),
        material: "concrete".into(),
        tint: [1.0, 1.0, 1.0, 1.0],
        collision_mask: CollisionMask::ALL,
    };
    history.apply(&mut map, BrushOp::Place(b1.clone())).expect("place");
    assert_eq!(map.brushes.len(), 1);

    // Raycast against the box/ramp faces
    let hit_west = map
        .raycast_brush_face(Vec3::new(-64.0, 96.0, 16.0), Vec3::new(1.0, 0.0, 0.0), 256.0)
        .expect("should hit -X face of ramp");
    assert_eq!(hit_west.brush_id, 1);
    assert_eq!(hit_west.face, 0); // -X

    let hit_slope = map
        .raycast_brush_face(Vec3::new(32.0, 64.0, 128.0), Vec3::new(0.0, 0.0, -1.0), 256.0)
        .expect("should hit sloped top face of ramp");
    assert_eq!(hit_slope.brush_id, 1);
    assert!(hit_slope.normal.z > 0.5 && hit_slope.normal.y < -0.1);

    // 2. FacePull (+X by +32)
    history
        .apply(
            &mut map,
            BrushOp::FacePull {
                id: 1,
                face: 1,
                delta: 32.0,
            },
        )
        .expect("face pull");
    assert_eq!(map.brush(1).unwrap().maxs.x, 96.0);

    // 3. Move
    history
        .apply(
            &mut map,
            BrushOp::Move {
                id: 1,
                delta: Vec3::new(16.0, 0.0, 0.0),
            },
        )
        .expect("move");
    assert_eq!(map.brush(1).unwrap().mins.x, 16.0);
    assert_eq!(map.brush(1).unwrap().maxs.x, 112.0);

    // 4. Paint
    history
        .apply(
            &mut map,
            BrushOp::Paint {
                id: 1,
                material: "brick".into(),
            },
        )
        .expect("paint");
    assert_eq!(map.brush(1).unwrap().material, "brick");

    // 5. Rotate (90 deg CW: North -> East, XY extents swap)
    history.apply(&mut map, BrushOp::Rotate { id: 1 }).expect("rotate");
    assert_eq!(
        map.brush(1).unwrap().shape,
        BrushShape::Ramp {
            dir: CardinalDir::East
        }
    );

    // 6. Delete
    history.apply(&mut map, BrushOp::Delete { id: 1 }).expect("delete");
    assert!(map.brushes.is_empty());
    assert_eq!(history.undo_len(), 6);

    // Undo Delete -> brush returns rotated & painted
    history.undo(&mut map).expect("undo delete");
    assert_eq!(map.brushes.len(), 1);
    assert_eq!(map.brush(1).unwrap().material, "brick");
    assert_eq!(
        map.brush(1).unwrap().shape,
        BrushShape::Ramp {
            dir: CardinalDir::East
        }
    );

    // Undo Rotate, Paint, Move, FacePull -> matches original b1
    for _ in 0..4 {
        history.undo(&mut map).expect("undo");
    }
    assert_eq!(map.brush(1).unwrap(), &b1);

    // Undo Place -> empty
    history.undo(&mut map).expect("undo place");
    assert!(map.brushes.is_empty());
    assert!(!history.can_undo());
    assert_eq!(history.redo_len(), 6);

    // Redo all 5 ops up to Rotate
    for _ in 0..5 {
        history.redo(&mut map).expect("redo");
    }
    assert_eq!(map.brush(1).unwrap().material, "brick");
    assert_eq!(
        map.brush(1).unwrap().shape,
        BrushShape::Ramp {
            dir: CardinalDir::East
        }
    );
}
