use std::path::Path;
use wv_core::collision::CollisionWorld;
use wv_core::ecs::EcsWorld;
use wv_core::schmovement::{GoldSrcMovementConfig, GoldSrcMovementInput};
use wv_core::valve_map::ParsedValveMap;
use wv_core::{UNITS_PER_METRE, Vec3};
use wv_net::client::{ClientConnectionState, NetClient};
use wv_net::interpolation::{BagDeadReckoning, InterpolationBuffer, lerp_angle};
use wv_net::prediction::{
    ClientPredictor, MAX_SERVER_INPUT_QUEUE, PHYSICS_DT, ServerInputQueue,
    VISUAL_ERROR_HALF_LIFE_S,
};
use wv_net::probe::SmoothnessProbe;
use wv_net::protocol::{
    Capabilities, ClientPacket, ConnectionQuality, FootAction, InputTick, MAP_VERSION,
    OwnerSnapshot, PROTOCOL_COMPAT_VERSION, ServerPacket, minor_compat_key,
};
use wv_net::server_sim::AuthoritativeWorld;
use wv_net::transport::{ClientTransport, ImpairmentProfile, MemoryNetwork};
use wv_net::wire::{
    BagDelta, MAX_PACKET_BYTES, NetReader, NetWriter, PlayerDelta, PlayerNetSnapshot, WireError,
    pack_chunks, unpack_chunks,
};

fn load_alley_world() -> (EcsWorld, CollisionWorld) {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .parent()
        .unwrap();
    let src = std::fs::read_to_string(root.join("assets/footbag/maps/alley_yard.map")).unwrap();
    let parsed = ParsedValveMap::parse(&src).unwrap();
    let mut ecs = EcsWorld::new();
    parsed.populate_ecs(&mut ecs, UNITS_PER_METRE);
    (ecs, parsed.into_collision_world())
}

#[test]
fn netwire_primitives_vel16_surf_headroom_sparse_deltas_and_mtu_chunking() {
    let mut w = NetWriter::new();
    w.write_bool(true);
    w.write_u8(200);
    w.write_i8(-42);
    w.write_u16(51234);
    w.write_u32(0xDEAD_BEEF);
    w.write_f32(12.5);
    w.write_vec3(Vec3::new(100.0, -200.0, 36.0));
    w.write_angle16(2.75);
    // High-speed surf > 328 qu/s (e.g. 2400 qu/s = 75 m/s) must NOT saturate i16!
    let surf_vel = Vec3::new(2400.0, -1600.0, 640.0);
    w.write_vel16_units(surf_vel, UNITS_PER_METRE);
    w.write_string("hello 🌍 world");

    let bytes = w.into_bytes();
    let mut r = NetReader::new(&bytes);
    assert!(r.read_bool().unwrap());
    assert_eq!(r.read_u8().unwrap(), 200);
    assert_eq!(r.read_i8().unwrap(), -42);
    assert_eq!(r.read_u16().unwrap(), 51234);
    assert_eq!(r.read_u32().unwrap(), 0xDEAD_BEEF);
    assert_eq!(r.read_f32("f").unwrap(), 12.5);
    assert_eq!(r.read_vec3("v").unwrap(), Vec3::new(100.0, -200.0, 36.0));
    assert!((r.read_angle16().unwrap() - 2.75).abs() < 1e-3);
    let dec_vel = r.read_vel16_units(UNITS_PER_METRE).unwrap();
    assert!((dec_vel.x - 2400.0).abs() < 1.0);
    assert!((dec_vel.y - (-1600.0)).abs() < 1.0);
    assert!((dec_vel.z - 640.0).abs() < 1.0);
    assert_eq!(r.read_string().unwrap(), "hello 🌍 world");
    assert_eq!(r.remaining(), 0);

    // Reject non-finite float on read
    let nan_bytes = f32::NAN.to_le_bytes();
    let mut bad_r = NetReader::new(&nan_bytes);
    assert_eq!(
        bad_r.read_f32("bad"),
        Err(WireError::NonFiniteFloat("bad"))
    );

    // Sparse PlayerDelta & BagDelta
    let p_prev = PlayerNetSnapshot {
        pos: Vec3::new(0.0, 0.0, 36.0),
        yaw: 0.5,
        pitch: 0.1,
        health: 100,
        teleport_seq: 1,
    };
    let mut p_curr = p_prev;
    p_curr.health = 75;
    let delta = PlayerDelta::diff(42, Some(&p_prev), &p_curr).unwrap();
    assert!(delta.pos.is_none());
    assert!(delta.yaw.is_none());
    assert_eq!(delta.health, Some(75));
    let mut dw = NetWriter::new();
    delta.encode(&mut dw);
    let dbytes = dw.into_bytes();
    assert!(dbytes.len() <= 8); // entity_id(4) + mask(1) + health(1)
    let decoded_delta = PlayerDelta::decode(&mut NetReader::new(&dbytes)).unwrap();
    assert_eq!(decoded_delta, delta);

    let bdelta = BagDelta::diff(
        7,
        Some(Vec3::ZERO),
        Vec3::new(10.0, 0.0, 0.0),
        Some(Vec3::ZERO),
        Vec3::new(1600.0, 0.0, 0.0),
        false,
        UNITS_PER_METRE,
    )
    .unwrap();
    let mut bw = NetWriter::new();
    bdelta.encode(&mut bw, UNITS_PER_METRE);
    let bbytes = bw.into_bytes();
    let dec_bdelta = BagDelta::decode(&mut NetReader::new(&bbytes), UNITS_PER_METRE).unwrap();
    assert!((dec_bdelta.vel.unwrap().x - 1600.0).abs() < 1.0);

    // 980-byte MTU chunking
    let items: Vec<Vec<u8>> = (0..120).map(|i| vec![i as u8; 24]).collect();
    let chunks = pack_chunks(&items, MAX_PACKET_BYTES).unwrap();
    assert!(chunks.len() >= 3);
    let mut recovered = Vec::new();
    for ch in &chunks {
        assert!(ch.len() <= MAX_PACKET_BYTES);
        recovered.extend(unpack_chunks(ch).unwrap());
    }
    assert_eq!(recovered, items);

    // Protocol packet roundtrip & quality tiers
    assert_eq!(minor_compat_key("0.1.5"), "0.1");
    assert_eq!(
        ConnectionQuality::classify(30.0, 5.0, 0.2),
        ConnectionQuality::Amazing
    );
    assert_eq!(
        ConnectionQuality::classify(30.0, 5.0, 12.0),
        ConnectionQuality::ReallyBad
    );

    let cp = ClientPacket::FootAction {
        action: FootAction::ShootRelease,
        aim_dir: Vec3::new(1.0, 0.0, 0.2),
    };
    assert_eq!(ClientPacket::decode(&cp.encode()).unwrap(), cp);

    let sp = ServerPacket::OwnerSnapshot(OwnerSnapshot {
        server_tick: 99,
        server_time: 1.25,
        pos: Vec3::new(10.0, 20.0, 36.0),
        vel: Vec3::new(320.0, 0.0, 0.0),
        yaw: 1.0,
        pitch: -0.2,
        grounded: true,
        health: 95,
        teleport_seq: 2,
    });
    let ServerPacket::OwnerSnapshot(dec_sp) = ServerPacket::decode(&sp.encode()).unwrap() else {
        panic!("expected OwnerSnapshot");
    };
    assert_eq!(dec_sp.server_tick, 99);
    assert_eq!(dec_sp.pos, Vec3::new(10.0, 20.0, 36.0));
    assert_eq!(dec_sp.vel, Vec3::new(320.0, 0.0, 0.0));
    assert!((dec_sp.yaw - 1.0).abs() < 1e-3);
    assert!((dec_sp.pitch - (-0.2)).abs() < 1e-3);
    assert_eq!(dec_sp.health, 95);
    assert_eq!(dec_sp.teleport_seq, 2);
}

#[test]
fn prediction_6tick_redundancy_4step_queue_reconciliation_and_45ms_decay() {
    let (_, collision) = load_alley_world();
    let cfg = GoldSrcMovementConfig::surf();
    let mut predictor = ClientPredictor::new(Vec3::new(0.0, 0.0, 36.0), cfg, UNITS_PER_METRE);
    let mut queue = ServerInputQueue::new();

    // Predict 10 ticks; drop first 4 bundles and send only tick 6 & tick 10 bundles -> redundancy recovers ticks 1..=10!
    let mut bundles = Vec::new();
    for _ in 0..10 {
        let b = predictor.predict_tick(
            GoldSrcMovementInput {
                forward: 1.0,
                side: 0.0,
                yaw: 0.0,
                jump: false,
                speed_scale: 1.0,
            },
            0.0,
            &collision,
        );
        bundles.push(b);
    }
    assert_eq!(bundles[0].len(), 1);
    assert_eq!(bundles[9].len(), 6);

    // Recover ticks 1..=6 from bundle[5] and ticks 5..=10 from bundle[9]
    queue.push_bundle(&bundles[5]);
    queue.push_bundle(&bundles[9]);
    assert_eq!(queue.len(), 10);

    // Drain obeys <=4 steps when len > 2, and 1 step when len <= 2
    let d1 = queue.drain_for_tick();
    assert_eq!(d1.len(), 4);
    assert_eq!(d1[0].tick, 1);
    let d2 = queue.drain_for_tick();
    assert_eq!(d2.len(), 4);
    assert_eq!(d2[0].tick, 5);
    let d3 = queue.drain_for_tick();
    assert_eq!(d3.len(), 1); // len == 2 -> drains 1
    let d4 = queue.drain_for_tick();
    assert_eq!(d4.len(), 1);
    assert!(queue.is_empty());

    // Queue cap at 16 & duplicate rejection
    let flood: Vec<InputTick> = (11..=40)
        .map(|t| InputTick {
            tick: t,
            forward: 1.0,
            side: 0.0,
            jump: false,
            yaw: 0.0,
            pitch: 0.0,
        })
        .collect();
    queue.push_bundle(&flood);
    assert_eq!(queue.len(), MAX_SERVER_INPUT_QUEUE);
    queue.push_bundle(&flood[..5]); // older ticks ignored
    assert_eq!(queue.len(), MAX_SERVER_INPUT_QUEUE);

    // Small error <= 0.03 m does NOT trigger rewind/replay
    let cmd6 = predictor
        .cmd_history
        .iter()
        .find(|c| c.input.tick == 6)
        .unwrap()
        .post_pos;
    let cmd6_vel = predictor
        .cmd_history
        .iter()
        .find(|c| c.input.tick == 6)
        .unwrap()
        .post_vel;
    let small = predictor.reconcile(
        &OwnerSnapshot {
            server_tick: 6,
            server_time: 0.06,
            pos: cmd6 + Vec3::new(0.01 * UNITS_PER_METRE, 0.0, 0.0),
            vel: cmd6_vel,
            yaw: 0.0,
            pitch: 0.0,
            grounded: true,
            health: 100,
            teleport_seq: 0,
        },
        &collision,
    );
    assert!(small.matched_tick);
    assert!(!small.corrected);

    // Large error > 0.03 m triggers rewind/replay + visual error offset that decays with 45ms half-life
    let cmd8_pos = predictor
        .cmd_history
        .iter()
        .find(|c| c.input.tick == 8)
        .unwrap()
        .post_pos;
    let cmd8_vel = predictor
        .cmd_history
        .iter()
        .find(|c| c.input.tick == 8)
        .unwrap()
        .post_vel;
    let big = predictor.reconcile(
        &OwnerSnapshot {
            server_tick: 8,
            server_time: 0.08,
            pos: cmd8_pos + Vec3::new(0.5 * UNITS_PER_METRE, 0.0, 0.0),
            vel: cmd8_vel,
            yaw: 0.0,
            pitch: 0.0,
            grounded: true,
            health: 100,
            teleport_seq: 0,
        },
        &collision,
    );
    assert!(big.corrected);
    let err_before = predictor.visual_error.len();
    assert!(err_before > 0.1);
    predictor.decay_visual_error(VISUAL_ERROR_HALF_LIFE_S);
    let err_after = predictor.visual_error.len();
    assert!((err_after - err_before * 0.5).abs() < 1e-2);
    let _ = PHYSICS_DT;
}

#[test]
fn interpolation_idle_hold_bag_dead_reckoning_and_smoothness_probe() {
    // 1. Shortest-arc yaw lerp across +-PI
    let mid = lerp_angle(3.0, -3.0, 0.5);
    assert!(mid.abs() > 3.0);

    // 2. InterpolationBuffer bunching + idle gap hold
    let mut buf = InterpolationBuffer::for_remote_player();
    buf.add_server_sample(Vec3::new(0.0, 0.0, 36.0), Vec3::ZERO, 0.0, 0.0, 1.0, 1.0);
    buf.add_server_sample(Vec3::new(64.0, 0.0, 36.0), Vec3::ZERO, 0.5, 0.0, 1.1, 1.1);
    let q = buf.query(1.15).unwrap(); // render_time = 1.05 -> midpoint
    assert!((q.pos.x - 32.0).abs() < 1.0);

    // Large idle gap (> 2*interval + 0.1s) inserts hold sample so resting entity doesn't slowly creep
    buf.add_server_sample(Vec3::new(128.0, 0.0, 36.0), Vec3::ZERO, 1.0, 0.0, 2.0, 2.0);
    let q_idle = buf.query(1.80).unwrap(); // render_time = 1.70 -> before hold_time (2.0 - 0.033 = 1.967)
    assert!((q_idle.pos.x - 64.0).abs() < 1e-3);

    // 3. BagDeadReckoning Z-up gravity only when |vz| > 0.5 m/s
    let (ground_pos, ground_vel) = BagDeadReckoning::ballistic_step(
        Vec3::new(0.0, 0.0, 9.0),
        Vec3::new(320.0, 0.0, 4.0), // vz = 0.125 m/s <= 0.5 m/s
        0.10,
        UNITS_PER_METRE,
    );
    assert_eq!(ground_pos.z, 9.0 + 4.0 * 0.10);
    assert_eq!(ground_vel.z, 4.0);

    let (air_pos, air_vel) = BagDeadReckoning::ballistic_step(
        Vec3::new(0.0, 0.0, 64.0),
        Vec3::new(320.0, 0.0, 200.0), // vz = 6.25 m/s > 0.5 m/s
        0.10,
        UNITS_PER_METRE,
    );
    assert!(air_vel.z < 200.0);
    assert!(air_pos.z < 64.0 + 20.0);

    // 4. SmoothnessProbe detects smooth vs hiccup
    let mut probe = SmoothnessProbe::new();
    for i in 0..60 {
        probe.record_meters("smooth", Vec3::new(i as f32 * 0.1, 0.0, 0.0), 0.016);
    }
    assert_eq!(probe.metrics("smooth").status, "ok");

    for i in 0..60 {
        // Alternate stale (0.0 step) and spike (0.5m step)
        let x = (i / 2) as f32 * 0.5;
        probe.record_meters("jerky", Vec3::new(x, 0.0, 0.0), 0.016);
    }
    assert_eq!(probe.metrics("jerky").status, "HICCUP");
}

#[test]
fn memory_transport_impairment_matrix_lan_nlva_far_awful() {
    for (idx, profile) in [
        ImpairmentProfile::Lan,
        ImpairmentProfile::NlVa,
        ImpairmentProfile::Far,
        ImpairmentProfile::Awful,
    ]
    .into_iter()
    .enumerate()
    {
        let (ecs, collision) = load_alley_world();
        let mut world = AuthoritativeWorld::new("alley_yard", "sandbox", ecs, collision.clone());
        let net = MemoryNetwork::new(1000 + idx as u64);
        let mut srv_transport = net.server();

        let mut t1 = net.create_client(profile);
        let mut t2 = net.create_client(profile);
        let mut c1 = NetClient::new(GoldSrcMovementConfig::surf(), UNITS_PER_METRE);
        let mut c2 = NetClient::new(GoldSrcMovementConfig::surf(), UNITS_PER_METRE);

        let mut now_s = 0.0;
        c1.connect_handshake(&mut t1, "alice", now_s).unwrap();
        c2.connect_handshake(&mut t2, "bob", now_s).unwrap();

        // Run 4.0 seconds at 100 Hz (400 ticks)
        for tick in 0..400 {
            now_s += 0.01;
            let in1 = GoldSrcMovementInput {
                forward: if tick > 80 { 1.0 } else { 0.0 },
                side: 0.0,
                yaw: 0.0,
                jump: tick == 120,
                speed_scale: 1.0,
            };
            let in2 = GoldSrcMovementInput {
                forward: if tick > 80 { 1.0 } else { 0.0 },
                side: 0.0,
                yaw: 1.57,
                jump: false,
                speed_scale: 1.0,
            };
            let _ = c1.step_input_tick(&mut t1, in1, 0.0, &collision, now_s);
            let _ = c2.step_input_tick(&mut t2, in2, 0.0, &collision, now_s);
            world.step_tick(0.01, &mut srv_transport, now_s);
            c1.poll(&mut t1, &collision, now_s, 0.01);
            c2.poll(&mut t2, &collision, now_s, 0.01);
        }

        assert_eq!(
            c1.state,
            ClientConnectionState::Connected,
            "c1 must connect under {profile:?}"
        );
        assert_eq!(
            c2.state,
            ClientConnectionState::Connected,
            "c2 must connect under {profile:?}"
        );
        assert!(!c1.remote_players.is_empty(), "c1 sees c2 under {profile:?}");
        assert!(!c2.remote_players.is_empty(), "c2 sees c1 under {profile:?}");
        assert!(!c1.bags.is_empty(), "c1 sees footbag under {profile:?}");
        assert!(c1.predictor.sim_state.origin.x.is_finite());
        assert!(c1.probe.overall_hiccup_pct().is_finite());
    }
}

#[test]
fn version_mismatch_sends_reject_version() {
    let (ecs, collision) = load_alley_world();
    let mut world = AuthoritativeWorld::new("alley_yard", "sandbox", ecs, collision.clone());
    let net = MemoryNetwork::new(77);
    let mut srv = net.server();
    let mut cli = net.create_client(ImpairmentProfile::None);

    let bad = ClientPacket::Handshake {
        client_version: "9.9".to_string(),
        capabilities: Capabilities::ALL,
        map_version: MAP_VERSION.to_string(),
        player_name: "old_client".to_string(),
    };
    cli.send(bad.channel(), bad.encode(), 0.0).unwrap();

    for i in 1..=10 {
        let t = i as f64 * 0.01;
        world.step_tick(0.01, &mut srv, t);
        let frames = cli.poll_recv(t);
        for (_, bytes) in frames {
            if let Ok(ServerPacket::RejectVersion { server_version, .. }) =
                ServerPacket::decode(&bytes)
            {
                assert_eq!(server_version, PROTOCOL_COMPAT_VERSION);
                return;
            }
        }
    }
    panic!("expected RejectVersion packet");
}

#[test]
fn regression_input_queue_u32_max_out_of_order_and_reconcile_fallback() {
    let (_, collision) = load_alley_world();
    let cfg = GoldSrcMovementConfig::surf();

    // 1. Spoofed u32::MAX must NOT lock subsequent normal ticks 1..=5
    let mut q = ServerInputQueue::new();
    let mk_tick = |tick: u32| InputTick {
        tick,
        forward: 1.0,
        side: 0.0,
        jump: false,
        yaw: 0.0,
        pitch: 0.0,
    };
    q.push_bundle(&[mk_tick(u32::MAX)]);
    assert_eq!(q.len(), 0);
    assert_eq!(q.last_server_tick, 0);
    assert!(q.drain_for_tick().is_empty());

    let normal: Vec<InputTick> = (1..=5).map(mk_tick).collect();
    q.push_bundle(&normal);
    assert_eq!(q.len(), 5);
    let d1 = q.drain_for_tick();
    assert_eq!(d1.iter().map(|t| t.tick).collect::<Vec<_>>(), vec![1, 2, 3, 4]);
    let d2 = q.drain_for_tick();
    assert_eq!(d2.iter().map(|t| t.tick).collect::<Vec<_>>(), vec![5]);
    assert_eq!(q.last_server_tick, 5);

    // 2. Out-of-order bundle [10, 8, 9] inserts all 3 in sorted tick order
    let mut q_ooo = ServerInputQueue::new();
    q_ooo.push_bundle(&[mk_tick(10), mk_tick(8), mk_tick(9)]);
    assert_eq!(q_ooo.len(), 3);
    assert_eq!(
        q_ooo.queue.iter().map(|t| t.tick).collect::<Vec<_>>(),
        vec![8, 9, 10]
    );
    let mut drained = Vec::new();
    while !q_ooo.is_empty() {
        drained.extend(q_ooo.drain_for_tick().into_iter().map(|t| t.tick));
    }
    assert_eq!(drained, vec![8, 9, 10]);

    // 3. Legitimate u32::MAX -> 1 wraparound inside lookahead window
    let mut q_wrap = ServerInputQueue {
        last_server_tick: u32::MAX - 2,
        highest_enqueued_tick: u32::MAX - 2,
        ..ServerInputQueue::new()
    };
    q_wrap.push_bundle(&[mk_tick(u32::MAX - 1), mk_tick(u32::MAX), mk_tick(1), mk_tick(2)]);
    assert_eq!(q_wrap.len(), 4);
    let mut wrapped_ticks = Vec::new();
    while !q_wrap.is_empty() {
        wrapped_ticks.extend(q_wrap.drain_for_tick().into_iter().map(|t| t.tick));
    }
    assert_eq!(wrapped_ticks, vec![u32::MAX - 1, u32::MAX, 1, 2]);
    assert_eq!(q_wrap.last_server_tick, 2);

    // 4. ClientPredictor::reconcile falls back to snap when server_tick is unmatched & diverged
    let origin = Vec3::new(-640.0, 0.0, 36.0);
    let mut predictor = ClientPredictor::new(origin, cfg, UNITS_PER_METRE);
    for _ in 0..40 {
        predictor.predict_tick(
            GoldSrcMovementInput {
                forward: 1.0,
                side: 0.0,
                yaw: 0.0,
                jump: false,
                speed_scale: 1.0,
            },
            0.0,
            &collision,
        );
    }
    assert!((predictor.sim_state.origin - origin).len() > 50.0);

    let outcome = predictor.reconcile(
        &OwnerSnapshot {
            server_tick: u32::MAX,
            server_time: 0.4,
            pos: origin,
            vel: Vec3::ZERO,
            yaw: 0.0,
            pitch: 0.0,
            grounded: true,
            health: 100,
            teleport_seq: 0,
        },
        &collision,
    );
    assert!(outcome.corrected);
    assert!(!outcome.matched_tick);
    assert!(predictor.reconcile_count >= 1);
    assert!((predictor.sim_state.origin - origin).len() < 1e-3);
}

#[test]
fn regression_interpolation_and_dead_reckoning_reject_nan_inf() {
    let mut buf = InterpolationBuffer::for_remote_player();
    buf.add_server_sample(
        Vec3::new(10.0, 20.0, 36.0),
        Vec3::ZERO,
        0.0,
        0.0,
        1.0,
        1.0,
    );
    // Non-finite pos/vel samples must be ignored
    buf.add_server_sample(
        Vec3::new(f32::NAN, 1.0, 2.0),
        Vec3::new(f32::INFINITY, 0.0, 0.0),
        0.0,
        0.0,
        2.05,
        2.05,
    );
    buf.add_server_sample(
        Vec3::new(0.0, f32::NEG_INFINITY, 0.0),
        Vec3::ZERO,
        0.0,
        0.0,
        2.10,
        2.10,
    );
    let q = buf.query(2.125).unwrap();
    assert!(q.pos.x.is_finite() && q.pos.y.is_finite() && q.pos.z.is_finite());
    assert!(q.vel.x.is_finite() && q.vel.y.is_finite() && q.vel.z.is_finite());

    let mut dr = BagDeadReckoning::new();
    dr.on_ownership_world(Vec3::new(0.0, 0.0, 36.0), Vec3::new(32.0, 0.0, 0.0), 1.0);
    dr.on_ownership_world(
        Vec3::new(f32::NAN, 0.0, 0.0),
        Vec3::new(0.0, f32::INFINITY, 0.0),
        1.02,
    );
    dr.on_snap(Vec3::new(f32::INFINITY, 0.0, 0.0));
    dr.add_sample(
        Vec3::new(f32::NAN, 0.0, 0.0),
        Vec3::new(0.0, f32::NEG_INFINITY, 0.0),
        1.05,
        1.05,
    );
    let (s_pos, s_vel) = dr.sample(1.05, 0.016, UNITS_PER_METRE).unwrap();
    assert!(s_pos.x.is_finite() && s_pos.y.is_finite() && s_pos.z.is_finite());
    assert!(s_vel.x.is_finite() && s_vel.y.is_finite() && s_vel.z.is_finite());

    let (b_pos, b_vel) = BagDeadReckoning::ballistic_step(
        Vec3::new(f32::NAN, 0.0, 0.0),
        Vec3::new(0.0, f32::INFINITY, 0.0),
        f64::NAN,
        f32::NAN,
    );
    assert!(b_pos.x.is_finite() && b_pos.y.is_finite() && b_pos.z.is_finite());
    assert!(b_vel.x.is_finite() && b_vel.y.is_finite() && b_vel.z.is_finite());
}

#[test]
fn regression_awful_loss_converges_after_idle_across_60_seeds() {
    let (ecs_base, collision) = load_alley_world();
    drop(ecs_base);
    for seed in 1..=60u64 {
        let (ecs, _) = load_alley_world();
        let mut world = AuthoritativeWorld::new("alley_yard", "sandbox", ecs, collision.clone());
        let net = MemoryNetwork::new(seed);
        let mut srv_transport = net.server();

        let mut t1 = net.create_client(ImpairmentProfile::Awful);
        let mut t2 = net.create_client(ImpairmentProfile::Awful);
        let mut c1 = NetClient::new(GoldSrcMovementConfig::surf(), UNITS_PER_METRE);
        let mut c2 = NetClient::new(GoldSrcMovementConfig::surf(), UNITS_PER_METRE);

        let mut now_s = 0.0;
        c1.connect_handshake(&mut t1, "alice", now_s).unwrap();
        c2.connect_handshake(&mut t2, "bob", now_s).unwrap();

        // Ticks 0..100: settle handshake; 100..200: move c1; 200..400: 2.0s idle
        for tick in 0..400 {
            now_s += 0.01;
            let in1 = GoldSrcMovementInput {
                forward: if (100..200).contains(&tick) { 1.0 } else { 0.0 },
                side: 0.0,
                yaw: 0.0,
                jump: false,
                speed_scale: 1.0,
            };
            let in2 = GoldSrcMovementInput {
                forward: 0.0,
                side: 0.0,
                yaw: 0.0,
                jump: false,
                speed_scale: 1.0,
            };
            let _ = c1.step_input_tick(&mut t1, in1, 0.0, &collision, now_s);
            let _ = c2.step_input_tick(&mut t2, in2, 0.0, &collision, now_s);
            world.step_tick(0.01, &mut srv_transport, now_s);
            c1.poll(&mut t1, &collision, now_s, 0.01);
            c2.poll(&mut t2, &collision, now_s, 0.01);
        }

        let p1_id = c1.local_peer_id.expect("c1 peer id");
        let c1_pos = c1.predictor.sim_state.origin;
        let c2_remote_pos = c2.remote_players.get(&p1_id).expect("c2 sees c1").pos;
        let err_m = (c1_pos - c2_remote_pos).len() / UNITS_PER_METRE;
        assert!(
            err_m <= 0.05,
            "seed {seed}: remote pos error {err_m:.4}m exceeds 0.05m (c1={c1_pos:?}, c2_remote={c2_remote_pos:?})"
        );
    }
}

#[test]
fn regression_pack_chunks_oversized_and_trailing_bytes() {
    assert_eq!(
        pack_chunks(&[vec![0xAB; 980]], 980),
        Err(WireError::ChunkItemTooLarge(980))
    );
    assert_eq!(
        pack_chunks(&[vec![0xCD; 1500]], 980),
        Err(WireError::ChunkItemTooLarge(1500))
    );
    assert_eq!(
        pack_chunks(&[vec![0xEF; 70_000]], 100_000),
        Err(WireError::ChunkItemTooLarge(70_000))
    );
    assert_eq!(pack_chunks(&[], 980).unwrap(), Vec::<Vec<u8>>::new());
    let exact = pack_chunks(&[vec![0x42; 978]], 980).unwrap();
    assert_eq!(exact.len(), 1);
    assert_eq!(exact[0].len(), 980);
    assert_eq!(unpack_chunks(&exact[0]).unwrap(), vec![vec![0x42; 978]]);

    // Trailing bytes rejected on ClientPacket::decode and ServerPacket::decode
    let mut ping_bytes = ClientPacket::Ping {
        seq: 1,
        client_time_s: 0.5,
    }
    .encode();
    ping_bytes.push(0x99);
    assert_eq!(
        ClientPacket::decode(&ping_bytes),
        Err(WireError::TrailingBytes(1))
    );

    let mut pong_bytes = ServerPacket::Pong {
        seq: 1,
        client_time_s: 0.5,
        server_time_s: 0.6,
    }
    .encode();
    pong_bytes.extend_from_slice(&[1, 2]);
    assert_eq!(
        ServerPacket::decode(&pong_bytes),
        Err(WireError::TrailingBytes(2))
    );
}

#[test]
fn regression_hitscan_kick_damages_bot_not_shooter() {
    use wv_core::ecs::PlayerPawn;
    use wv_core::entities::footbag::{FootbagCombatState, FootbagController};

    let (mut ecs, collision) = load_alley_world();
    let bot_pos = Vec3::new(-448.0, 0.0, 36.0);
    let bot_ent = ecs.spawn_player(9001, bot_pos, 0.0, true);
    let bag_id = ecs
        .world
        .query::<(&wv_core::ecs::NetReplicated, &wv_core::ecs::FootbagBall)>()
        .iter()
        .map(|(_, (n, _))| n.net_id)
        .next()
        .unwrap();

    let mut world = AuthoritativeWorld::new("alley_yard", "sandbox", ecs, collision.clone());
    let net = MemoryNetwork::new(55);
    let mut srv = net.server();
    let mut cli = net.create_client(ImpairmentProfile::None);
    let mut client = NetClient::new(GoldSrcMovementConfig::surf(), UNITS_PER_METRE);
    client.connect_handshake(&mut cli, "kicker", 0.0).unwrap();

    for i in 1..=5 {
        let t = i as f64 * 0.01;
        world.step_tick(0.01, &mut srv, t);
        client.poll(&mut cli, &collision, t, 0.01);
    }
    assert_eq!(client.state, ClientConnectionState::Connected);

    let shooter_id = client.local_peer_id.unwrap();
    let shooter_ent = world
        .ecs
        .world
        .query::<&PlayerPawn>()
        .iter()
        .find_map(|(e, p)| (p.peer_id == shooter_id).then_some(e))
        .unwrap();

    // Place shooter facing bot and holding bag at combo 25 (triggers hitscan kick)
    let shooter_pos = Vec3::new(-544.0, 0.0, 36.0);
    if let Ok(mut tf) = world.ecs.world.get::<&mut wv_core::ecs::Transform>(shooter_ent) {
        tf.position = shooter_pos;
        tf.yaw = 0.0;
    }
    if let Ok(mut mov) = world
        .ecs
        .world
        .get::<&mut wv_core::ecs::PlayerMovement>(shooter_ent)
    {
        mov.0.origin = shooter_pos;
    }
    let bag_ent = world
        .ecs
        .world
        .query::<(&wv_core::ecs::NetReplicated, &wv_core::ecs::FootbagBall)>()
        .iter()
        .find_map(|(e, (n, _))| (n.net_id == bag_id).then_some(e));
    if let Some(bag_ent) = bag_ent {
        let mut ctrl = world
            .ecs
            .world
            .get::<&mut FootbagController>(shooter_ent)
            .unwrap();
        let mut ball = world
            .ecs
            .world
            .get::<&mut wv_core::ecs::FootbagBall>(bag_ent)
            .unwrap();
        ctrl.catch_bag(bag_id, &mut ball, shooter_id);
        ball.combo = 25;
    }

    client
        .send_action(&mut cli, FootAction::ShootRelease, Vec3::new(1.0, 0.0, 0.0), 0.10)
        .unwrap();
    for i in 11..=15 {
        let t = i as f64 * 0.01;
        world.step_tick(0.01, &mut srv, t);
    }

    let bot_hp = world
        .ecs
        .world
        .get::<&FootbagCombatState>(bot_ent)
        .unwrap()
        .health;
    let shooter_hp = world
        .ecs
        .world
        .get::<&FootbagCombatState>(shooter_ent)
        .unwrap()
        .health;
    assert!(bot_hp < 100.0, "bot must take hitscan damage (hp={bot_hp})");
    assert_eq!(shooter_hp, 100.0, "shooter must not take self-damage");
}
