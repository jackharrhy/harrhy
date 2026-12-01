//! Footbag gameplay simulation: ball ballistics, parry/catch/juggle rhythm,
//! parabolic held arc, aim hold & kick, combo 20+ hitscan, knockback, health regen,
//! and aim-arc / indicator ring visual data.

use crate::collision::{CollisionMask, CollisionWorld};
use crate::ecs::{FootbagBall, FootbagState};
use crate::Vec3;
use serde::{Deserialize, Serialize};

pub const FOOTBAG_RADIUS_M: f32 = 0.28;
pub const FOOTBAG_HITBOX_RADIUS_M: f32 = 0.45;
pub const FOOTBAG_BOUNCE: f32 = 0.1;
pub const FOOTBAG_LINEAR_DAMP: f32 = 0.25;
pub const FOOTBAG_GRAVITY_MPS2: f32 = 9.8;
pub const SELF_HIT_GRACE_S: f32 = 0.2;
pub const SETTLE_SPEED_SQ_MPS2: f32 = 0.08;
pub const SETTLE_VERTICAL_MPS: f32 = 0.15;
pub const SETTLE_TIME_S: f32 = 0.25;

pub const PARRY_WINDOW_S: f32 = 0.25;
pub const PARRY_COOLDOWN_S: f32 = 0.10;
pub const PARRY_AREA_RADIUS_M: f32 = 1.1;
pub const PARRY_AREA_HEIGHT_M: f32 = 2.75;
pub const PARRY_AREA_CENTER_Z_M: f32 = 1.25;
pub const EASY_PICKUP_RADIUS_M: f32 = 2.1;
pub const EASY_PICKUP_MAX_SPEED_MPS: f32 = 5.5;
pub const PLAYER_CATCH_CENTER_Z_M: f32 = 0.9;

pub const JUGGLE_RANGE_BEGIN: f32 = 64.0;
pub const JUGGLE_RANGE_END: f32 = -64.0;
pub const JUGGLE_BAR_SPEED: f32 = -100.0;
pub const PERFECT_JUGGLE_RADIUS: f32 = 8.5;
pub const IMPERFECT_JUGGLE_RADIUS: f32 = 32.0;

pub const KICK_BASE_SPEED_MPS: f32 = 18.0;
pub const KICK_COMBO_BONUS_MPS: f32 = 3.0;
pub const MAX_SCALED_COMBO: u16 = 19;
pub const KICK_UP_BOOST_MPS: f32 = 2.5;
pub const HITSCAN_COMBO: u16 = 20;
pub const HITSCAN_RANGE_M: f32 = 1000.0;
pub const HITSCAN_PREVIEW_RANGE_M: f32 = 180.0;
pub const HITSCAN_RADIUS_M: f32 = 0.7;
pub const HITSCAN_BODY_HEIGHT_M: f32 = 2.25;
pub const INSTAKILL_DAMAGE: f32 = 1000.0;

pub const MIN_DAMAGE_SPEED_MPS: f32 = 6.0;
pub const MIN_SHOT_DAMAGE: f32 = 20.0;
pub const MAX_SHOT_DAMAGE: f32 = 90.0;

pub const REGEN_DELAY_S: f32 = 4.0;
pub const REGEN_RATE_PER_S: f32 = 28.0;
pub const MAX_HEALTH: f32 = 100.0;
pub const DEATH_RESPAWN_TIME_S: f32 = 1.65;

pub const AIM_STEP_DT: f32 = 0.025;
pub const AIM_MAX_STEPS: usize = 72;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum FootSide {
    Right,
    Left,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub enum JuggleOutcome {
    Perfect,
    Imperfect,
    Fumbled,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum KickOutcome {
    Projectile {
        velocity: Vec3,
        combo: u16,
    },
    Hitscan {
        origin: Vec3,
        dir: Vec3,
        range_units: f32,
        damage: f32,
        combo: u16,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct FootbagController {
    pub parry_timer: f32,
    pub parry_cooldown: f32,
    pub holding_bag_net_id: Option<u32>,
    pub foot_side: FootSide,
    pub foot_swap_blend: f32,
    pub jug_progress: f32,
    pub jug_zone_position: f32,
    pub jug_bar_speed: f32,
    pub aiming: bool,
    pub aim_hold_time: f32,
    pub held_arc_t: f32,
    pub last_outcome: Option<JuggleOutcome>,
}

impl Default for FootbagController {
    fn default() -> Self {
        Self {
            parry_timer: 0.0,
            parry_cooldown: 0.0,
            holding_bag_net_id: None,
            foot_side: FootSide::Right,
            foot_swap_blend: 1.0,
            jug_progress: JUGGLE_RANGE_BEGIN,
            jug_zone_position: 0.0,
            jug_bar_speed: JUGGLE_BAR_SPEED,
            aiming: false,
            aim_hold_time: 0.0,
            held_arc_t: 0.5,
            last_outcome: None,
        }
    }
}

impl FootbagController {
    pub fn parry_active(&self) -> bool {
        self.parry_timer > 0.0
    }

    pub fn trigger_parry(&mut self) -> bool {
        if self.holding_bag_net_id.is_some() || self.parry_timer > 0.0 || self.parry_cooldown > 0.0 {
            return false;
        }
        self.parry_timer = PARRY_WINDOW_S;
        true
    }

    pub fn swap_foot(&mut self) {
        self.foot_side = match self.foot_side {
            FootSide::Right => FootSide::Left,
            FootSide::Left => FootSide::Right,
        };
    }

    #[allow(clippy::too_many_arguments)]
    pub fn can_catch_bag(
        &self,
        player_feet_pos: Vec3,
        player_yaw: f32,
        bag: &FootbagBall,
        bag_pos: Vec3,
        bag_vel: Vec3,
        player_peer_id: u32,
        units_per_metre: f32,
    ) -> bool {
        if self.holding_bag_net_id.is_some() || bag.state != FootbagState::World {
            return false;
        }
        if !player_feet_pos.x.is_finite()
            || !player_feet_pos.y.is_finite()
            || !player_feet_pos.z.is_finite()
            || !player_yaw.is_finite()
            || !bag_pos.x.is_finite()
            || !bag_pos.y.is_finite()
            || !bag_pos.z.is_finite()
            || !bag_vel.x.is_finite()
            || !bag_vel.y.is_finite()
            || !bag_vel.z.is_finite()
            || !units_per_metre.is_finite()
        {
            return false;
        }
        if bag.self_hit_grace > 0.0 && bag.last_carrier_id == Some(player_peer_id) {
            return false;
        }
        let upm = units_per_metre.max(1.0);
        let bag_speed_mps = bag_vel.len() / upm;
        let to_bag = bag_pos - player_feet_pos;
        let horiz_dist_m = (to_bag.x * to_bag.x + to_bag.y * to_bag.y).sqrt() / upm;
        let z_rel_m = to_bag.z / upm;

        // 1. Easy pickup sphere (2.1m around player center +0.9m) for slow bags (<= 5.5 m/s)
        let center = player_feet_pos + Vec3::new(0.0, 0.0, PLAYER_CATCH_CENTER_Z_M * upm);
        let center_dist_m = (bag_pos - center).len() / upm;
        if bag_speed_mps <= EASY_PICKUP_MAX_SPEED_MPS
            && center_dist_m <= EASY_PICKUP_RADIUS_M + FOOTBAG_HITBOX_RADIUS_M
        {
            return true;
        }

        // 2. ParryArea cylinder (1.1m radius, 2.75m tall centered at +1.25m) while parry active
        if self.parry_active() {
            let half_h = PARRY_AREA_HEIGHT_M * 0.5;
            let in_cylinder = horiz_dist_m <= PARRY_AREA_RADIUS_M + FOOTBAG_HITBOX_RADIUS_M
                && (z_rel_m - PARRY_AREA_CENTER_Z_M).abs() <= half_h + FOOTBAG_HITBOX_RADIUS_M;
            if in_cylinder {
                let fwd = Vec3::new(player_yaw.cos(), player_yaw.sin(), 0.0);
                let in_front = to_bag.x * fwd.x + to_bag.y * fwd.y >= 0.0;
                if in_front || bag_speed_mps <= EASY_PICKUP_MAX_SPEED_MPS {
                    return true;
                }
            }
        }
        false
    }

    pub fn catch_bag(&mut self, bag_net_id: u32, bag: &mut FootbagBall, carrier_peer_id: u32) {
        self.holding_bag_net_id = Some(bag_net_id);
        self.parry_timer = 0.0;
        self.parry_cooldown = 0.0;
        self.aiming = false;
        self.aim_hold_time = 0.0;
        self.jug_progress = JUGGLE_RANGE_BEGIN;
        self.jug_zone_position = 0.0;
        self.held_arc_t = 0.0;
        bag.state = FootbagState::Held;
        bag.owner_peer_id = Some(carrier_peer_id);
        bag.last_carrier_id = Some(carrier_peer_id);
        bag.is_shot = false;
        bag.sleeping = false;
        bag.fumbled_by_id = None;
    }

    /// Evaluates juggle rhythm hit: sweet-spot (`+-8.5`), imperfect (`+-32.0`), or fumble.
    pub fn trigger_juggle(&mut self, bag: &mut FootbagBall) -> JuggleOutcome {
        let delta = (self.jug_progress - self.jug_zone_position).abs();
        let outcome = if delta < PERFECT_JUGGLE_RADIUS {
            self.jug_zone_position = 0.0;
            self.jug_progress = JUGGLE_RANGE_BEGIN;
            self.held_arc_t = 0.0;
            bag.combo = bag.combo.saturating_add(1);
            self.swap_foot();
            JuggleOutcome::Perfect
        } else if delta < IMPERFECT_JUGGLE_RADIUS {
            self.jug_zone_position = self.jug_progress;
            self.jug_progress = JUGGLE_RANGE_BEGIN;
            self.held_arc_t = 0.0;
            bag.combo = bag.combo.saturating_add(1);
            self.swap_foot();
            JuggleOutcome::Imperfect
        } else {
            self.fumble_drop(bag);
            JuggleOutcome::Fumbled
        };
        self.last_outcome = Some(outcome);
        outcome
    }

    pub fn fumble_drop(&mut self, bag: &mut FootbagBall) {
        let prev_owner = bag.owner_peer_id;
        self.holding_bag_net_id = None;
        self.aiming = false;
        self.aim_hold_time = 0.0;
        bag.state = FootbagState::World;
        bag.owner_peer_id = None;
        bag.fumbled_by_id = prev_owner;
        bag.self_hit_grace = SELF_HIT_GRACE_S;
        bag.combo = 0;
        bag.is_shot = false;
        bag.sleeping = false;
    }

    pub fn begin_aim(&mut self) {
        if self.holding_bag_net_id.is_some() {
            self.aiming = true;
        }
    }

    pub fn release_kick(
        &mut self,
        bag: &mut FootbagBall,
        origin: Vec3,
        aim_dir: Vec3,
        carrier_vel: Vec3,
        units_per_metre: f32,
    ) -> Option<KickOutcome> {
        self.holding_bag_net_id?;
        let upm = if units_per_metre.is_finite() {
            units_per_metre.max(1.0)
        } else {
            crate::UNITS_PER_METRE
        };
        let origin = if origin.x.is_finite() && origin.y.is_finite() && origin.z.is_finite() {
            origin
        } else {
            Vec3::ZERO
        };
        let carrier_vel = if carrier_vel.x.is_finite()
            && carrier_vel.y.is_finite()
            && carrier_vel.z.is_finite()
        {
            carrier_vel
        } else {
            Vec3::ZERO
        };
        let raw_dir = if aim_dir.x.is_finite() && aim_dir.y.is_finite() && aim_dir.z.is_finite() {
            aim_dir
        } else {
            Vec3::new(1.0, 0.0, 0.0)
        };
        let dir = {
            let d = raw_dir.normalize();
            if d.len() < 1e-5 {
                Vec3::new(1.0, 0.0, 0.0)
            } else {
                d
            }
        };
        let combo = bag.combo;
        self.holding_bag_net_id = None;
        self.aiming = false;
        self.aim_hold_time = 0.0;
        bag.state = FootbagState::World;
        bag.owner_peer_id = None;
        bag.self_hit_grace = SELF_HIT_GRACE_S;
        bag.sleeping = false;
        bag.is_shot = true;

        if combo >= HITSCAN_COMBO {
            Some(KickOutcome::Hitscan {
                origin,
                dir,
                range_units: HITSCAN_RANGE_M * upm,
                damage: INSTAKILL_DAMAGE,
                combo,
            })
        } else {
            let speed_mps = kick_speed_mps(combo);
            let velocity = carrier_vel
                + dir.scale(speed_mps * upm)
                + Vec3::new(0.0, 0.0, KICK_UP_BOOST_MPS * upm);
            Some(KickOutcome::Projectile { velocity, combo })
        }
    }

    /// Advances parry/cooldown timers and juggle rhythm bar (`-100 u/s` from `+64` to `-64`).
    /// Returns `Some(JuggleOutcome::Fumbled)` if the bar passed the catch window without a juggle.
    pub fn step(&mut self, dt: f32, held_bag: Option<&mut FootbagBall>) -> Option<JuggleOutcome> {
        if !dt.is_finite() || dt <= 0.0 {
            return None;
        }
        if self.parry_timer > 0.0 {
            self.parry_timer -= dt;
            if self.parry_timer <= 0.0 {
                self.parry_timer = 0.0;
                self.parry_cooldown = PARRY_COOLDOWN_S;
            }
        } else if self.parry_cooldown > 0.0 {
            self.parry_cooldown = (self.parry_cooldown - dt).max(0.0);
        }

        let target_blend = match self.foot_side {
            FootSide::Right => 1.0,
            FootSide::Left => -1.0,
        };
        let blend_alpha = (dt * 12.0).clamp(0.0, 1.0);
        self.foot_swap_blend += (target_blend - self.foot_swap_blend) * blend_alpha;

        let bag = held_bag?;

        if self.aiming {
            self.aim_hold_time += dt;
            return None;
        }

        self.jug_progress += self.jug_bar_speed * dt;
        let span = (JUGGLE_RANGE_BEGIN - JUGGLE_RANGE_END).max(1.0);
        self.held_arc_t = ((JUGGLE_RANGE_BEGIN - self.jug_progress) / span).clamp(0.0, 1.0);

        let fumble_edge = (self.jug_zone_position - IMPERFECT_JUGGLE_RADIUS).max(JUGGLE_RANGE_END);
        if self.jug_progress < fumble_edge {
            self.fumble_drop(bag);
            self.last_outcome = Some(JuggleOutcome::Fumbled);
            return Some(JuggleOutcome::Fumbled);
        }
        None
    }

    /// Parabolic held bag position in Z-up world space (between right/left foot offsets).
    pub fn held_bag_position(
        &self,
        player_feet_pos: Vec3,
        player_yaw: f32,
        units_per_metre: f32,
    ) -> Vec3 {
        if !player_feet_pos.x.is_finite()
            || !player_feet_pos.y.is_finite()
            || !player_feet_pos.z.is_finite()
        {
            return Vec3::ZERO;
        }
        let yaw = if player_yaw.is_finite() {
            player_yaw
        } else {
            0.0
        };
        let upm = if units_per_metre.is_finite() {
            units_per_metre.max(1.0)
        } else {
            crate::UNITS_PER_METRE
        };
        let fwd = Vec3::new(yaw.cos(), yaw.sin(), 0.0);
        let right = Vec3::new(yaw.sin(), -yaw.cos(), 0.0);
        let t = if self.held_arc_t.is_finite() {
            self.held_arc_t.clamp(0.0, 1.0)
        } else {
            0.5
        };
        let swap_blend = if self.foot_swap_blend.is_finite() {
            self.foot_swap_blend.clamp(-1.0, 1.0)
        } else {
            1.0
        };
        let zone_pos = if self.jug_zone_position.is_finite() {
            self.jug_zone_position
        } else {
            0.0
        };
        let side_m = 0.88 * swap_blend;
        let fwd_m = 1.55;
        let apex_m = 1.0 + (zone_pos.abs() / IMPERFECT_JUGGLE_RADIUS).clamp(0.0, 1.0);
        let base_z_m = 0.70;
        let arc_z_m = base_z_m + (apex_m - base_z_m) * 4.0 * t * (1.0 - t);

        player_feet_pos
            + fwd.scale(fwd_m * upm)
            + right.scale(side_m * upm)
            + Vec3::new(0.0, 0.0, arc_z_m * upm)
    }

    /// Visual indicator ring + combo glow data (HDR `> 1.0` when catch-ready or high combo).
    pub fn indicator_data(&self, bag: Option<&FootbagBall>) -> FootbagIndicatorData {
        let combo = bag.map_or(0, |b| b.combo);
        let in_sweet_spot = self.holding_bag_net_id.is_some()
            && (self.jug_progress - self.jug_zone_position).abs() < PERFECT_JUGGLE_RADIUS;
        let catch_ready = self.parry_active() || in_sweet_spot;
        let ring_color = if catch_ready {
            [0.35, 0.96, 0.68]
        } else {
            [0.92, 0.84, 0.68]
        };
        let combo_boost = (combo as f32 * 0.08).min(2.0);
        let emissive_intensity = if catch_ready {
            2.1 + combo_boost
        } else {
            1.15 + combo_boost * 0.6
        };
        FootbagIndicatorData {
            ring_radius_m: FOOTBAG_HITBOX_RADIUS_M,
            emissive_color: ring_color,
            emissive_intensity,
            combo,
            catch_ready,
            in_sweet_spot,
            jug_progress: self.jug_progress,
            jug_zone_position: self.jug_zone_position,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct FootbagCombatState {
    pub health: f32,
    pub max_health: f32,
    pub dead: bool,
    pub respawn_timer: f32,
    pub time_since_damage: f32,
    pub kills: u32,
    pub deaths: u32,
}

impl Default for FootbagCombatState {
    fn default() -> Self {
        Self {
            health: MAX_HEALTH,
            max_health: MAX_HEALTH,
            dead: false,
            respawn_timer: 0.0,
            time_since_damage: REGEN_DELAY_S,
            kills: 0,
            deaths: 0,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct HitImpactResult {
    pub applied_damage: f32,
    pub knockback_velocity: Vec3,
    pub killed: bool,
    pub parried: bool,
}

impl FootbagCombatState {
    pub fn apply_projectile_hit(
        &mut self,
        combo: u16,
        impact_vel: Vec3,
        damage_scale: f32,
        knockback_scale: f32,
        parry_active: bool,
        units_per_metre: f32,
    ) -> HitImpactResult {
        if self.dead {
            return HitImpactResult {
                applied_damage: 0.0,
                knockback_velocity: Vec3::ZERO,
                killed: false,
                parried: false,
            };
        }
        if !impact_vel.x.is_finite()
            || !impact_vel.y.is_finite()
            || !impact_vel.z.is_finite()
            || !damage_scale.is_finite()
            || !knockback_scale.is_finite()
            || !units_per_metre.is_finite()
        {
            return HitImpactResult {
                applied_damage: 0.0,
                knockback_velocity: Vec3::ZERO,
                killed: false,
                parried: false,
            };
        }
        if parry_active {
            return HitImpactResult {
                applied_damage: 0.0,
                knockback_velocity: Vec3::ZERO,
                killed: false,
                parried: true,
            };
        }
        let upm = units_per_metre.max(1.0);
        let speed_mps = impact_vel.len() / upm;
        if !speed_mps.is_finite() || speed_mps < MIN_DAMAGE_SPEED_MPS {
            return HitImpactResult {
                applied_damage: 0.0,
                knockback_velocity: Vec3::ZERO,
                killed: false,
                parried: false,
            };
        }
        let dmg_scale = damage_scale.clamp(0.0, 100.0);
        let kb_scale = knockback_scale.clamp(0.0, 100.0);
        let dmg = shot_damage(combo, dmg_scale);
        let horiz = Vec3::new(impact_vel.x, impact_vel.y, 0.0).normalize();
        let kb_horiz = (speed_mps * 0.4).clamp(3.0, 11.0);
        let knockback_velocity = (horiz.scale(kb_horiz * upm) + Vec3::new(0.0, 0.0, 2.2 * upm))
            .scale(kb_scale);

        self.apply_raw_damage(dmg, knockback_velocity)
    }

    pub fn apply_hitscan_hit(
        &mut self,
        shooter_pos: Vec3,
        target_pos: Vec3,
        target_yaw: f32,
        parry_active: bool,
        units_per_metre: f32,
    ) -> HitImpactResult {
        if self.dead
            || !shooter_pos.x.is_finite()
            || !shooter_pos.y.is_finite()
            || !shooter_pos.z.is_finite()
            || !target_pos.x.is_finite()
            || !target_pos.y.is_finite()
            || !target_pos.z.is_finite()
            || !target_yaw.is_finite()
            || !units_per_metre.is_finite()
        {
            return HitImpactResult {
                applied_damage: 0.0,
                knockback_velocity: Vec3::ZERO,
                killed: false,
                parried: false,
            };
        }
        let target_fwd = Vec3::new(target_yaw.cos(), target_yaw.sin(), 0.0);
        let to_shooter = shooter_pos - target_pos;
        let facing_shooter = to_shooter.x * target_fwd.x + to_shooter.y * target_fwd.y >= 0.0;
        if parry_active && facing_shooter {
            return HitImpactResult {
                applied_damage: 0.0,
                knockback_velocity: Vec3::ZERO,
                killed: false,
                parried: true,
            };
        }
        let upm = units_per_metre.max(1.0);
        let dir = Vec3::new(target_pos.x - shooter_pos.x, target_pos.y - shooter_pos.y, 0.0).normalize();
        let kb = dir.scale(11.0 * upm) + Vec3::new(0.0, 0.0, 2.2 * upm);
        self.apply_raw_damage(INSTAKILL_DAMAGE, kb)
    }

    fn apply_raw_damage(&mut self, dmg: f32, knockback_velocity: Vec3) -> HitImpactResult {
        self.health = (self.health - dmg).max(0.0);
        self.time_since_damage = 0.0;
        let killed = self.health <= 0.0;
        if killed {
            self.dead = true;
            self.deaths += 1;
            self.respawn_timer = DEATH_RESPAWN_TIME_S;
        }
        HitImpactResult {
            applied_damage: dmg,
            knockback_velocity,
            killed,
            parried: false,
        }
    }

    /// Steps regen (`28/s` after `4s`) and respawn countdown (`1.65s`). Returns `true` on respawn.
    pub fn step(&mut self, dt: f32) -> bool {
        if !dt.is_finite() || dt <= 0.0 {
            return false;
        }
        if self.dead {
            self.respawn_timer -= dt;
            if self.respawn_timer <= 0.0 {
                self.dead = false;
                self.respawn_timer = 0.0;
                self.health = self.max_health;
                self.time_since_damage = REGEN_DELAY_S;
                return true;
            }
            return false;
        }

        self.time_since_damage += dt;
        if self.time_since_damage > REGEN_DELAY_S && self.health < self.max_health {
            let regen_dt = (self.time_since_damage - REGEN_DELAY_S).min(dt);
            self.health = (self.health + REGEN_RATE_PER_S * regen_dt).min(self.max_health);
        }
        false
    }
}

#[inline]
pub fn kick_speed_mps(combo: u16) -> f32 {
    KICK_BASE_SPEED_MPS + (combo.min(MAX_SCALED_COMBO) as f32) * KICK_COMBO_BONUS_MPS
}

#[inline]
pub fn shot_damage(combo: u16, damage_scale: f32) -> f32 {
    if !damage_scale.is_finite() {
        return 0.0;
    }
    let t = (combo.min(MAX_SCALED_COMBO) as f32) / (MAX_SCALED_COMBO as f32);
    (MIN_SHOT_DAMAGE + t * (MAX_SHOT_DAMAGE - MIN_SHOT_DAMAGE)) * damage_scale.max(0.0)
}

/// Swept cylinder check for `combo >= 20` 1000m hitscan shot against a standing player cylinder.
pub fn swept_hitscan_intersects_player(
    ray_origin: Vec3,
    ray_dir: Vec3,
    range_units: f32,
    player_feet_pos: Vec3,
    player_scale: f32,
    units_per_metre: f32,
) -> Option<f32> {
    if !ray_origin.x.is_finite()
        || !ray_origin.y.is_finite()
        || !ray_origin.z.is_finite()
        || !ray_dir.x.is_finite()
        || !ray_dir.y.is_finite()
        || !ray_dir.z.is_finite()
        || !range_units.is_finite()
        || !player_feet_pos.x.is_finite()
        || !player_feet_pos.y.is_finite()
        || !player_feet_pos.z.is_finite()
        || !player_scale.is_finite()
        || !units_per_metre.is_finite()
    {
        return None;
    }
    let dir = ray_dir.normalize();
    if dir.len() < 1e-5 {
        return None;
    }
    let upm = units_per_metre.max(1.0);
    let r = HITSCAN_RADIUS_M * player_scale * upm;
    let h = HITSCAN_BODY_HEIGHT_M * player_scale * upm;

    // 2D ray-circle intersection in XY plane, then verify Z overlap along [feet.z, feet.z + h].
    let ox = ray_origin.x - player_feet_pos.x;
    let oy = ray_origin.y - player_feet_pos.y;
    let dx = dir.x;
    let dy = dir.y;
    let a = dx * dx + dy * dy;

    let (t_min, t_max) = if a < 1e-8 {
        if ox * ox + oy * oy <= r * r {
            (0.0, range_units)
        } else {
            return None;
        }
    } else {
        let b = 2.0 * (ox * dx + oy * dy);
        let c = ox * ox + oy * oy - r * r;
        let disc = b * b - 4.0 * a * c;
        if disc < 0.0 {
            return None;
        }
        let sq = disc.sqrt();
        let t0 = (-b - sq) / (2.0 * a);
        let t1 = (-b + sq) / (2.0 * a);
        (t0.max(0.0), t1.min(range_units))
    };

    if t_max < t_min {
        return None;
    }
    let z_lo = player_feet_pos.z;
    let z_hi = player_feet_pos.z + h;
    // Check Z segment over [t_min, t_max]
    let z0 = ray_origin.z + dir.z * t_min;
    let z1 = ray_origin.z + dir.z * t_max;
    let seg_min = z0.min(z1);
    let seg_max = z0.max(z1);
    if seg_max < z_lo || seg_min > z_hi {
        return None;
    }
    // Find earliest t inside both XY cylinder and Z range
    let t_hit = if dir.z.abs() < 1e-8 {
        t_min
    } else {
        let tz0 = (z_lo - ray_origin.z) / dir.z;
        let tz1 = (z_hi - ray_origin.z) / dir.z;
        let tz_enter = tz0.min(tz1);
        t_min.max(tz_enter).clamp(t_min, t_max)
    };
    Some(t_hit)
}

/// Steps a free `FootbagState::World` ball with gravity (`9.8 m/s^2`), linear damping (`0.25`),
/// `CollisionMask::BAG` bounce (`0.1`), ground reset (`combo = 0`, `is_shot = false`),
/// self-hit grace countdown (`0.2s`), and sleep settle (`0.25s`).
pub fn step_footbag_ball(
    ball: &mut FootbagBall,
    pos: &mut Vec3,
    vel: &mut Vec3,
    dt: f32,
    collision: &CollisionWorld,
    units_per_metre: f32,
) {
    if !dt.is_finite() || dt <= 0.0 {
        return;
    }
    if !pos.x.is_finite() || !pos.y.is_finite() || !pos.z.is_finite() {
        return;
    }
    if !vel.x.is_finite() || !vel.y.is_finite() || !vel.z.is_finite() {
        *vel = Vec3::ZERO;
        return;
    }
    if !ball.spin_angle.is_finite() {
        ball.spin_angle = 0.0;
    }
    if !ball.self_hit_grace.is_finite() {
        ball.self_hit_grace = 0.0;
    }
    if !ball.settle_timer.is_finite() {
        ball.settle_timer = 0.0;
    }
    if !ball.bounce.is_finite() {
        ball.bounce = FOOTBAG_BOUNCE;
    }
    let dt = dt.clamp(0.0, 0.1);
    ball.self_hit_grace = (ball.self_hit_grace - dt).max(0.0);

    if ball.state != FootbagState::World || ball.sleeping {
        return;
    }

    let upm = if units_per_metre.is_finite() {
        units_per_metre.max(1.0)
    } else {
        crate::UNITS_PER_METRE
    };
    let r = if ball.radius.is_finite() {
        ball.radius.max(0.05 * upm)
    } else {
        FOOTBAG_RADIUS_M * upm
    };
    let mins = Vec3::new(-r, -r, -r);
    let maxs = Vec3::new(r, r, r);

    vel.z -= FOOTBAG_GRAVITY_MPS2 * upm * dt;
    let damp = (1.0 - FOOTBAG_LINEAR_DAMP * dt).max(0.0);
    *vel = vel.scale(damp);

    let mut remaining = dt;
    let mut grounded = false;
    for _ in 0..4 {
        if remaining <= 1e-5 {
            break;
        }
        let end = *pos + vel.scale(remaining);
        let trace = collision.trace_hull(*pos, end, mins, maxs, CollisionMask::BAG);
        if trace.all_solid {
            *vel = Vec3::ZERO;
            break;
        }
        *pos = trace.end_position;
        if trace.fraction >= 1.0 - 1e-5 {
            break;
        }

        let n = trace.plane_normal.normalize();
        if n.z >= 0.7 {
            grounded = true;
            ball.combo = 0;
            ball.is_shot = false;
            ball.fumbled_by_id = None;
        }

        let vn = vel.dot(n);
        if vn < 0.0 {
            let bounce = if ball.bounce.is_finite() {
                ball.bounce.clamp(0.0, 1.0)
            } else {
                FOOTBAG_BOUNCE
            };
            *vel = *vel - n.scale((1.0 + bounce) * vn);
        }
        remaining *= 1.0 - trace.fraction;
    }

    if grounded {
        let ground_damp = (1.0 - 3.5 * dt).max(0.0);
        vel.x *= ground_damp;
        vel.y *= ground_damp;
    }

    let speed_mps = vel.len() / upm;
    let horiz_mps = (vel.x * vel.x + vel.y * vel.y).sqrt() / upm;
    let spin_rate = (horiz_mps * 1.5).clamp(-4.0, 4.0);
    ball.spin_angle = (ball.spin_angle + spin_rate * dt) % std::f32::consts::TAU;

    let vz_mps = vel.z.abs() / upm;
    if grounded && speed_mps * speed_mps < SETTLE_SPEED_SQ_MPS2 && vz_mps < SETTLE_VERTICAL_MPS {
        ball.settle_timer += dt;
        if ball.settle_timer >= SETTLE_TIME_S {
            *vel = Vec3::ZERO;
            ball.sleeping = true;
        }
    } else {
        ball.settle_timer = 0.0;
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct FootbagIndicatorData {
    pub ring_radius_m: f32,
    pub emissive_color: [f32; 3],
    pub emissive_intensity: f32,
    pub combo: u16,
    pub catch_ready: bool,
    pub in_sweet_spot: bool,
    pub jug_progress: f32,
    pub jug_zone_position: f32,
}

#[derive(Clone, Debug, PartialEq)]
pub struct AimPreviewData {
    pub arc_points: Vec<Vec3>,
    pub impact_pos: Option<Vec3>,
    pub impact_normal: Option<Vec3>,
    pub hits_player: bool,
    pub is_hitscan: bool,
    pub color: [f32; 4],
    pub emissive_boost: f32,
}

pub fn compute_aim_preview(
    origin: Vec3,
    aim_dir: Vec3,
    carrier_vel: Vec3,
    combo: u16,
    collision: &CollisionWorld,
    player_targets: &[(u32, Vec3)],
    units_per_metre: f32,
) -> AimPreviewData {
    let upm = if units_per_metre.is_finite() {
        units_per_metre.max(1.0)
    } else {
        crate::UNITS_PER_METRE
    };
    let origin = if origin.x.is_finite() && origin.y.is_finite() && origin.z.is_finite() {
        origin
    } else {
        Vec3::ZERO
    };
    let carrier_vel = if carrier_vel.x.is_finite()
        && carrier_vel.y.is_finite()
        && carrier_vel.z.is_finite()
    {
        carrier_vel
    } else {
        Vec3::ZERO
    };
    let raw_dir = if aim_dir.x.is_finite() && aim_dir.y.is_finite() && aim_dir.z.is_finite() {
        aim_dir
    } else {
        Vec3::new(1.0, 0.0, 0.0)
    };
    let dir = {
        let d = raw_dir.normalize();
        if d.len() < 1e-5 {
            Vec3::new(1.0, 0.0, 0.0)
        } else {
            d
        }
    };
    let is_hitscan = combo >= HITSCAN_COMBO;

    if is_hitscan {
        let end = origin + dir.scale(HITSCAN_PREVIEW_RANGE_M * upm);
        let trace = collision.trace_bag(origin, end);
        let mut best_t = trace.fraction * HITSCAN_PREVIEW_RANGE_M * upm;
        let mut hits_player = false;
        for &(_, ppos) in player_targets {
            if let Some(t_p) = swept_hitscan_intersects_player(origin, dir, best_t, ppos, 1.0, upm) {
                best_t = t_p;
                hits_player = true;
            }
        }
        let hit_pt = origin + dir.scale(best_t);
        let normal = if hits_player {
            dir.scale(-1.0)
        } else if trace.fraction < 1.0 {
            trace.plane_normal
        } else {
            Vec3::UP
        };
        return AimPreviewData {
            arc_points: vec![origin, hit_pt],
            impact_pos: Some(hit_pt),
            impact_normal: Some(normal),
            hits_player,
            is_hitscan: true,
            color: [1.0, 0.95, 0.72, 0.98],
            emissive_boost: 2.4,
        };
    }

    let speed_mps = kick_speed_mps(combo);
    let mut vel = carrier_vel
        + dir.scale(speed_mps * upm)
        + Vec3::new(0.0, 0.0, KICK_UP_BOOST_MPS * upm);
    let mut pos = origin;
    let mut arc_points = Vec::with_capacity(AIM_MAX_STEPS + 1);
    arc_points.push(pos);

    let r = FOOTBAG_RADIUS_M * upm;
    let mins = Vec3::new(-r, -r, -r);
    let maxs = Vec3::new(r, r, r);
    let mut impact_pos = None;
    let mut impact_normal = None;
    let mut hits_player = false;

    for _ in 0..AIM_MAX_STEPS {
        vel.z -= FOOTBAG_GRAVITY_MPS2 * upm * AIM_STEP_DT;
        let damp = (1.0 - FOOTBAG_LINEAR_DAMP * AIM_STEP_DT).max(0.0);
        vel = vel.scale(damp);
        let next = pos + vel.scale(AIM_STEP_DT);

        let seg = next - pos;
        let seg_len = seg.len();
        if seg_len > 1e-4 {
            for &(_, ppos) in player_targets {
                if swept_hitscan_intersects_player(pos, seg, seg_len, ppos, 1.0, upm).is_some() {
                    hits_player = true;
                    impact_pos = Some(next);
                    impact_normal = Some(seg.normalize().scale(-1.0));
                    arc_points.push(next);
                    break;
                }
            }
            if hits_player {
                break;
            }
        }

        let trace = collision.trace_hull(pos, next, mins, maxs, CollisionMask::BAG);
        arc_points.push(trace.end_position);
        if trace.fraction < 1.0 {
            impact_pos = Some(trace.end_position);
            impact_normal = Some(trace.plane_normal);
            break;
        }
        pos = trace.end_position;
    }

    let color = if hits_player {
        [1.0, 0.76, 0.28, 0.98]
    } else {
        [0.94, 0.94, 0.90, 0.90]
    };
    let emissive_boost = if hits_player { 1.85 } else { 1.35 };

    AimPreviewData {
        arc_points,
        impact_pos,
        impact_normal,
        hits_player,
        is_hitscan: false,
        color,
        emissive_boost,
    }
}
