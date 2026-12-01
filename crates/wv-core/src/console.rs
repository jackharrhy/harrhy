//! Typed Quake/Source `~` Console & CVar registry modeled on `footbag/core/console/console.gd`.
//! Pure Rust, zero platform dependencies, deterministic, and `wasm32`-compatible.

use crate::ecs::EntityKind;
use crate::Vec3;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, VecDeque};

pub const MAX_EXEC_DEPTH: usize = 4;
pub const MAX_HISTORY: usize = 80;
pub const MAX_LOG_LINES: usize = 512;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct CVarFlags(pub u8);

impl CVarFlags {
    pub const NONE: Self = Self(0);
    pub const CLIENT: Self = Self(1 << 0);
    pub const REPLICATED: Self = Self(1 << 1);
    pub const CHEAT: Self = Self(1 << 2);
    pub const ADMIN: Self = Self(1 << 3);
    pub const SAVED: Self = Self(1 << 4);

    pub const fn contains(self, other: Self) -> bool {
        (self.0 & other.0) == other.0
    }
}

impl std::ops::BitOr for CVarFlags {
    type Output = Self;
    fn bitor(self, rhs: Self) -> Self {
        Self(self.0 | rhs.0)
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub enum CVarValue {
    Bool(bool),
    Int {
        value: i32,
        min: i32,
        max: i32,
    },
    Float {
        value: f32,
        min: f32,
        max: f32,
    },
    Enum {
        value: String,
        variants: Vec<String>,
    },
    String(String),
}

impl CVarValue {
    pub fn as_bool(&self) -> Option<bool> {
        match self {
            Self::Bool(b) => Some(*b),
            Self::Int { value, .. } => Some(*value != 0),
            _ => None,
        }
    }

    pub fn as_i32(&self) -> Option<i32> {
        match self {
            Self::Int { value, .. } => Some(*value),
            Self::Float { value, .. } => Some(*value as i32),
            Self::Bool(b) => Some(i32::from(*b)),
            _ => None,
        }
    }

    pub fn as_f32(&self) -> Option<f32> {
        match self {
            Self::Float { value, .. } => Some(*value),
            Self::Int { value, .. } => Some(*value as f32),
            _ => None,
        }
    }

    pub fn as_str(&self) -> Option<&str> {
        match self {
            Self::Enum { value, .. } | Self::String(value) => Some(value.as_str()),
            _ => None,
        }
    }

    pub fn display(&self) -> String {
        match self {
            Self::Bool(b) => if *b { "1" } else { "0" }.to_string(),
            Self::Int { value, .. } => value.to_string(),
            Self::Float { value, .. } => {
                if (value - value.round()).abs() < 1e-4 {
                    format!("{value:.1}")
                } else {
                    format!("{value:.3}")
                        .trim_end_matches('0')
                        .trim_end_matches('.')
                        .to_string()
                }
            }
            Self::Enum { value, .. } | Self::String(value) => value.clone(),
        }
    }

    pub fn parse_and_assign(&mut self, raw: &str) -> Result<(), String> {
        let trimmed = raw.trim();
        match self {
            Self::Bool(b) => {
                let parsed = match trimmed.to_ascii_lowercase().as_str() {
                    "1" | "true" | "on" | "yes" => true,
                    "0" | "false" | "off" | "no" => false,
                    _ => return Err(format!("expected bool (1/0/true/false), got `{trimmed}`")),
                };
                *b = parsed;
                Ok(())
            }
            Self::Int { value, min, max } => {
                let parsed = trimmed
                    .parse::<i32>()
                    .map_err(|_| format!("expected integer, got `{trimmed}`"))?;
                *value = parsed.clamp(*min, *max);
                Ok(())
            }
            Self::Float { value, min, max } => {
                let parsed = trimmed
                    .parse::<f32>()
                    .map_err(|_| format!("expected float, got `{trimmed}`"))?;
                if !parsed.is_finite() {
                    return Err("expected finite float".to_string());
                }
                *value = parsed.clamp(*min, *max);
                Ok(())
            }
            Self::Enum { value, variants } => {
                if let Some(found) = variants
                    .iter()
                    .find(|v| v.eq_ignore_ascii_case(trimmed))
                    .cloned()
                {
                    *value = found;
                    Ok(())
                } else {
                    Err(format!(
                        "invalid value `{trimmed}`; expected one of: {}",
                        variants.join(", ")
                    ))
                }
            }
            Self::String(s) => {
                *s = trimmed.to_string();
                Ok(())
            }
        }
    }
}

#[derive(Clone, Debug)]
pub struct CVar {
    pub name: String,
    pub description: String,
    pub flags: CVarFlags,
    pub default: CVarValue,
    pub value: CVarValue,
    pub is_secret: bool,
}

impl CVar {
    pub fn display_value(&self) -> String {
        if self.is_secret {
            let len = self.value.display().chars().count();
            if len == 0 {
                "(empty)".to_string()
            } else {
                "•".repeat(len.min(12))
            }
        } else {
            self.value.display()
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ArgHint {
    None,
    Bool,
    EntityKind,
    MapName,
    DemoName,
    CVarName,
    Secret,
    Target,
}

#[derive(Clone, Debug)]
pub struct CommandDef {
    pub name: String,
    pub description: String,
    pub usage: String,
    pub arg_hint: ArgHint,
    pub secret_args: bool,
}

#[derive(Clone, Debug, PartialEq)]
pub enum ConsoleAction {
    Map(String),
    Spawn { kind: String, pos: Option<Vec3> },
    Record(String),
    StopDemo,
    PlayDemo(String),
    Connect(String),
    Disconnect,
    Respawn,
    Rcon(String),
    Exec(String),
    Quit,
    Custom { name: String, args: Vec<String> },
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ConsoleLine {
    pub channel: String,
    pub text: String,
    pub is_error: bool,
    pub is_command: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Completion {
    pub text: String,
    pub description: String,
    pub is_cvar: bool,
}

pub struct Console {
    cvars: BTreeMap<String, CVar>,
    commands: BTreeMap<String, CommandDef>,
    lines: VecDeque<ConsoleLine>,
    history: Vec<String>,
    pub target: Option<String>,
    pub available_maps: Vec<String>,
    pub available_demos: Vec<String>,
}

impl Default for Console {
    fn default() -> Self {
        Self::new()
    }
}

impl Console {
    pub fn new() -> Self {
        let mut c = Self {
            cvars: BTreeMap::new(),
            commands: BTreeMap::new(),
            lines: VecDeque::with_capacity(MAX_LOG_LINES),
            history: Vec::with_capacity(MAX_HISTORY),
            target: None,
            available_maps: vec![
                "hall".into(),
                "surf".into(),
                "systems-garden".into(),
                "alley_yard".into(),
                "arena_test".into(),
                "dev_map".into(),
            ],
            available_demos: Vec::new(),
        };
        c.register_default_cvars();
        c.register_default_commands();
        c
    }

    pub fn register_cvar(
        &mut self,
        name: &str,
        default: CVarValue,
        flags: CVarFlags,
        description: &str,
        is_secret: bool,
    ) {
        self.cvars.insert(
            name.to_string(),
            CVar {
                name: name.to_string(),
                description: description.to_string(),
                flags,
                default: default.clone(),
                value: default,
                is_secret,
            },
        );
    }

    pub fn register_command(&mut self, def: CommandDef) {
        self.commands.insert(def.name.clone(), def);
    }

    fn register_default_cvars(&mut self) {
        use CVarFlags as F;
        use CVarValue as V;

        let rep_admin = F::REPLICATED | F::ADMIN;
        let rep_cheat = F::REPLICATED | F::CHEAT;
        let cli_saved = F::CLIENT | F::SAVED;

        // Server / simulation
        self.register_cvar("sv_cheats", V::Bool(false), rep_admin, "Allow cheat CVars and commands", false);
        self.register_cvar(
            "sv_gamemode",
            V::Enum {
                value: "sandbox".into(),
                variants: vec!["sandbox".into(), "elimination".into()],
            },
            rep_admin,
            "Active server game mode",
            false,
        );
        self.register_cvar("sv_gravity", V::Float { value: 800.0, min: 50.0, max: 2400.0 }, rep_cheat, "World gravity (Quake u/s^2)", false);
        self.register_cvar("sv_speed", V::Float { value: 320.0, min: 50.0, max: 1500.0 }, rep_cheat, "Player max ground speed (u/s)", false);
        self.register_cvar("sv_airaccelerate", V::Float { value: 100.0, min: 1.0, max: 2000.0 }, rep_cheat, "GoldSrc air strafe acceleration", false);
        self.register_cvar("sv_accelerate", V::Float { value: 10.0, min: 1.0, max: 50.0 }, rep_cheat, "Ground acceleration", false);
        self.register_cvar("sv_friction", V::Float { value: 4.0, min: 0.0, max: 20.0 }, rep_cheat, "Ground friction", false);
        self.register_cvar("sv_jump", V::Float { value: 302.0, min: 50.0, max: 1200.0 }, rep_cheat, "Jump upward impulse (u/s)", false);
        self.register_cvar("sv_timescale", V::Float { value: 1.0, min: 0.1, max: 3.0 }, rep_cheat, "Simulation timescale", false);
        self.register_cvar("noclip", V::Bool(false), F::CLIENT | F::CHEAT, "Fly without collision", false);

        // 90s render sauce + HDR/EDR
        self.register_cvar(
            "r_sauce_texel",
            V::Enum { value: "nearest".into(), variants: vec!["nearest".into(), "linear".into()] },
            cli_saved,
            "Texture filter mode",
            false,
        );
        self.register_cvar(
            "r_sauce_res",
            V::Enum { value: "native".into(), variants: vec!["native".into(), "640x360".into(), "320x200".into()] },
            cli_saved,
            "Internal render resolution",
            false,
        );
        self.register_cvar(
            "r_sauce_color",
            V::Enum {
                value: "quake_bands_bayer".into(),
                variants: vec!["true_color".into(), "rgb565_bayer".into(), "quake_bands_bayer".into()],
            },
            cli_saved,
            "Color quantization & dithering mode",
            false,
        );
        self.register_cvar("r_sauce_dark_floor", V::Bool(true), cli_saved, "Darker ambient floor contrast", false);
        self.register_cvar(
            "r_sauce_sky",
            V::Enum {
                value: "tremor_night".into(),
                variants: vec!["tremor_night".into(), "dusk_gradient".into(), "footbag_stylized".into()],
            },
            cli_saved,
            "Sky rendering style",
            false,
        );
        self.register_cvar("r_sauce_overbright", V::Bool(true), cli_saved, "Overbright lightmap bloom glow", false);
        self.register_cvar("r_sauce_liquid", V::Bool(true), cli_saved, "Quake liquid warp swell", false);
        self.register_cvar("r_hdr_headroom", V::Float { value: 1.0, min: 1.0, max: 16.0 }, cli_saved, "EDR/HDR peak luminance headroom multiplier", false);
        self.register_cvar("r_bloom", V::Bool(true), cli_saved, "Enable multi-pass HDR emissive bloom", false);

        // Client & sky
        self.register_cvar("cl_fov", V::Float { value: 78.0, min: 60.0, max: 120.0 }, cli_saved, "Vertical field of view (degrees)", false);
        self.register_cvar("cl_sens", V::Float { value: 0.08, min: 0.01, max: 2.0 }, cli_saved, "Mouse look sensitivity", false);
        self.register_cvar("sky_time", V::Float { value: 0.17, min: 0.0, max: 1.0 }, rep_cheat, "Normalized time of day (0..1)", false);
        self.register_cvar("sky_clouds", V::Float { value: 0.56, min: 0.0, max: 1.0 }, rep_cheat, "Cloud coverage (0..1)", false);

        // Footbag gameplay
        self.register_cvar("bag_scale", V::Float { value: 1.0, min: 0.2, max: 8.0 }, rep_cheat, "Footbag size multiplier", false);
        self.register_cvar("bag_gravity", V::Float { value: 1.0, min: 0.0, max: 4.0 }, rep_cheat, "Footbag gravity multiplier", false);
        self.register_cvar("bag_bounce", V::Float { value: 0.1, min: 0.0, max: 1.0 }, rep_cheat, "Footbag restitution bounce", false);
        self.register_cvar("bag_kick", V::Float { value: 18.0, min: 4.0, max: 80.0 }, rep_cheat, "Base kick speed (m/s)", false);
        self.register_cvar("bag_combo", V::Float { value: 3.0, min: 0.0, max: 20.0 }, rep_cheat, "Bonus speed per juggle combo (m/s)", false);
        self.register_cvar("bag_juggle_speed", V::Float { value: 100.0, min: 20.0, max: 300.0 }, rep_cheat, "Juggle rhythm bar speed (u/s)", false);

        // Console / admin
        self.register_cvar("con_filter", V::String(String::new()), F::CLIENT, "Filter console log channel", false);
        self.register_cvar("rcon_password", V::String(String::new()), F::CLIENT, "Remote console secret", true);
    }

    fn register_default_commands(&mut self) {
        let cmds = [
            ("help", "List commands or inspect a command/CVar", "help [name]", ArgHint::CVarName, false),
            ("clear", "Clear console output buffer", "clear", ArgHint::None, false),
            ("cvarlist", "List registered CVars and current values", "cvarlist [prefix]", ArgHint::CVarName, false),
            ("reset_cvars", "Reset all CVars to defaults", "reset_cvars", ArgHint::None, false),
            ("exec", "Execute a .cfg script", "exec <script.cfg>", ArgHint::None, false),
            ("target", "Set or inspect $target substitution token", "target [id|clear]", ArgHint::Target, false),
            ("map", "Load a .map or .bsp level", "map <name>", ArgHint::MapName, false),
            ("spawn", "Spawn an ECS entity in front of player", "spawn <kind> [x y z]", ArgHint::EntityKind, false),
            ("record", "Start recording a demo", "record <name>", ArgHint::DemoName, false),
            ("stop", "Stop active demo recording", "stop", ArgHint::None, false),
            ("stopdemo", "Stop active demo recording", "stopdemo", ArgHint::None, false),
            ("playdemo", "Play back a recorded demo", "playdemo <name>", ArgHint::DemoName, false),
            ("connect", "Connect to a multiplayer server", "connect <host:port>", ArgHint::None, false),
            ("disconnect", "Disconnect from current server", "disconnect", ArgHint::None, false),
            ("respawn", "Respawn at level start", "respawn", ArgHint::None, false),
            ("rcon", "Send an authenticated rcon command", "rcon <token>", ArgHint::Secret, true),
            ("echo", "Print a message to the console", "echo <text...>", ArgHint::None, false),
            ("status", "Show engine/console summary", "status", ArgHint::None, false),
            ("quit", "Exit application", "quit", ArgHint::None, false),
        ];
        for (name, desc, usage, hint, secret) in cmds {
            self.register_command(CommandDef {
                name: name.to_string(),
                description: desc.to_string(),
                usage: usage.to_string(),
                arg_hint: hint,
                secret_args: secret,
            });
        }
    }

    pub fn cvar(&self, name: &str) -> Option<&CVar> {
        self.cvars.get(name)
    }

    pub fn get_bool(&self, name: &str) -> Option<bool> {
        self.cvars.get(name).and_then(|c| c.value.as_bool())
    }

    pub fn get_f32(&self, name: &str) -> Option<f32> {
        self.cvars.get(name).and_then(|c| c.value.as_f32())
    }

    pub fn get_str(&self, name: &str) -> Option<&str> {
        self.cvars.get(name).and_then(|c| c.value.as_str())
    }

    pub fn cheats_enabled(&self) -> bool {
        self.get_bool("sv_cheats").unwrap_or(false)
    }

    pub fn set_cvar(&mut self, name: &str, raw: &str, bypass_cheats: bool) -> Result<String, String> {
        let cheats_ok = bypass_cheats || self.cheats_enabled();
        let cvar = self
            .cvars
            .get_mut(name)
            .ok_or_else(|| format!("unknown cvar `{name}`"))?;
        if cvar.flags.contains(CVarFlags::CHEAT) && !cheats_ok {
            return Err(format!("`{name}` is cheat-protected (set `sv_cheats 1` first)"));
        }
        cvar.value.parse_and_assign(raw)?;
        Ok(cvar.display_value())
    }

    pub fn log(&mut self, channel: &str, text: impl Into<String>) {
        self.push_line(ConsoleLine {
            channel: channel.to_string(),
            text: text.into(),
            is_error: false,
            is_command: false,
        });
    }

    pub fn log_error(&mut self, channel: &str, text: impl Into<String>) {
        self.push_line(ConsoleLine {
            channel: channel.to_string(),
            text: text.into(),
            is_error: true,
            is_command: false,
        });
    }

    fn push_line(&mut self, line: ConsoleLine) {
        if self.lines.len() >= MAX_LOG_LINES {
            self.lines.pop_front();
        }
        self.lines.push_back(line);
    }

    pub fn lines(&self) -> &VecDeque<ConsoleLine> {
        &self.lines
    }

    pub fn filtered_lines(&self) -> Vec<&ConsoleLine> {
        let filter = self.get_str("con_filter").unwrap_or("").trim();
        self.lines
            .iter()
            .filter(|l| filter.is_empty() || l.is_error || l.is_command || l.channel.eq_ignore_ascii_case(filter))
            .collect()
    }

    pub fn history(&self) -> &[String] {
        &self.history
    }

    fn is_secret_head(&self, head_lower: &str) -> bool {
        self.commands
            .get(head_lower)
            .is_some_and(|c| c.secret_args)
            || self
                .cvars
                .get(head_lower)
                .is_some_and(|c| c.is_secret)
    }

    fn record_history(&mut self, line: &str) {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            return;
        }
        // Never persist secret commands or secret CVars into command history (including via $target).
        let mut sim_target = self.target.clone();
        let contains_secret = split_statements(trimmed).into_iter().any(|stmt| {
            let mut tokens = tokenize_statement(&stmt);
            if tokens.is_empty() {
                return false;
            }
            expand_tokens_with_target(&mut tokens, sim_target.as_deref());
            let head_lower = tokens[0].to_ascii_lowercase();
            if self.is_secret_head(&head_lower) {
                return true;
            }
            update_target_from_tokens(&mut sim_target, &head_lower, &tokens[1..]);
            false
        });
        if contains_secret {
            return;
        }
        if self.history.last().is_some_and(|last| last == trimmed) {
            return;
        }
        if self.history.len() >= MAX_HISTORY {
            self.history.remove(0);
        }
        self.history.push(trimmed.to_string());
    }

    /// Executes a console input line (supports `;`-chaining, comments, `$target`, secret masking).
    pub fn submit(&mut self, line: &str) -> Vec<ConsoleAction> {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            return Vec::new();
        }
        self.record_history(trimmed);
        let masked_echo = self.mask_secrets_for_echo(trimmed);
        self.push_line(ConsoleLine {
            channel: "cmd".to_string(),
            text: format!("> {masked_echo}"),
            is_error: false,
            is_command: true,
        });
        self.execute_line_internal(trimmed, false)
    }

    /// Executes a `.cfg` script with nested `exec` support up to `MAX_EXEC_DEPTH` (4).
    pub fn exec_script(
        &mut self,
        script_name: &str,
        script_body: &str,
        loader: &dyn Fn(&str) -> Option<String>,
    ) -> Result<Vec<ConsoleAction>, String> {
        let mut actions = Vec::new();
        self.exec_script_depth(script_name, script_body, loader, 1, &mut actions)?;
        Ok(actions)
    }

    fn exec_script_depth(
        &mut self,
        script_name: &str,
        script_body: &str,
        loader: &dyn Fn(&str) -> Option<String>,
        depth: usize,
        out_actions: &mut Vec<ConsoleAction>,
    ) -> Result<(), String> {
        if depth > MAX_EXEC_DEPTH {
            let msg = format!(
                "exec depth limit ({MAX_EXEC_DEPTH}) exceeded while running `{script_name}`"
            );
            self.log_error("cfg", msg.clone());
            return Err(msg);
        }
        self.log("cfg", format!("executing `{script_name}` (depth {depth})"));
        for raw_line in script_body.lines() {
            let actions = self.execute_line_internal(raw_line, false);
            for act in actions {
                if let ConsoleAction::Exec(ref child) = act {
                    let Some(child_body) = loader(child) else {
                        let msg = format!("cannot exec `{child}`: script not found");
                        self.log_error("cfg", msg.clone());
                        return Err(msg);
                    };
                    self.exec_script_depth(child, &child_body, loader, depth + 1, out_actions)?;
                } else {
                    out_actions.push(act);
                }
            }
        }
        Ok(())
    }

    fn execute_line_internal(&mut self, line: &str, bypass_cheats: bool) -> Vec<ConsoleAction> {
        let mut actions = Vec::new();
        for stmt in split_statements(line) {
            let mut tokens = tokenize_statement(&stmt);
            if tokens.is_empty() {
                continue;
            }
            if let Some(ref tgt) = self.target {
                for tok in &mut tokens {
                    if tok.contains("$target") {
                        *tok = tok.replace("$target", tgt);
                    }
                }
            }
            let head = tokens[0].to_ascii_lowercase();
            let args = &tokens[1..];

            if self.cvars.contains_key(&head) {
                if args.is_empty() {
                    let c = &self.cvars[&head];
                    self.log(
                        "cvar",
                        format!(
                            "{} = {} (default: {}) — {}",
                            c.name,
                            c.display_value(),
                            if c.is_secret {
                                "••••".to_string()
                            } else {
                                c.default.display()
                            },
                            c.description
                        ),
                    );
                } else {
                    let val = args.join(" ");
                    match self.set_cvar(&head, &val, bypass_cheats) {
                        Ok(new_disp) => self.log("cvar", format!("{head} = {new_disp}")),
                        Err(e) => self.log_error("cvar", e),
                    }
                }
                continue;
            }

            if let Some(action) = self.run_command(&head, args) {
                actions.push(action);
            }
        }
        actions
    }

    fn run_command(&mut self, name: &str, args: &[String]) -> Option<ConsoleAction> {
        match name {
            "help" => {
                if let Some(topic) = args.first() {
                    if let Some(c) = self.cvars.get(topic) {
                        self.log("general", format!("cvar {}: {}", c.name, c.description));
                    } else if let Some(cmd) = self.commands.get(topic) {
                        self.log(
                            "general",
                            format!("{} — {} (usage: {})", cmd.name, cmd.description, cmd.usage),
                        );
                    } else {
                        self.log_error("general", format!("no help topic for `{topic}`"));
                    }
                } else {
                    let names: Vec<&str> = self.commands.keys().map(String::as_str).collect();
                    self.log("general", format!("commands: {}", names.join(", ")));
                }
                None
            }
            "clear" => {
                self.lines.clear();
                None
            }
            "cvarlist" => {
                let prefix = args.first().map(|s| s.to_ascii_lowercase()).unwrap_or_default();
                let mut rows = Vec::new();
                for (k, v) in &self.cvars {
                    if k.starts_with(&prefix) {
                        rows.push(format!("{k} = {}", v.display_value()));
                    }
                }
                self.log("cvar", format!("{} cvars:\n{}", rows.len(), rows.join("\n")));
                None
            }
            "reset_cvars" => {
                for cvar in self.cvars.values_mut() {
                    cvar.value = cvar.default.clone();
                }
                self.log("cvar", "all cvars reset to defaults");
                None
            }
            "echo" => {
                self.log("general", args.join(" "));
                None
            }
            "target" => {
                match args.first().map(String::as_str) {
                    None => match &self.target {
                        Some(t) => self.log("general", format!("target = {t}")),
                        None => self.log("general", "target = (none)"),
                    },
                    Some(v) if v.eq_ignore_ascii_case("clear") || v.eq_ignore_ascii_case("none") => {
                        self.target = None;
                        self.log("general", "target cleared");
                    }
                    Some(v) => {
                        self.target = Some(v.to_string());
                        self.log("general", format!("target = {v}"));
                    }
                }
                None
            }
            "exec" => {
                let Some(path) = args.first() else {
                    self.log_error("cfg", "usage: exec <script.cfg>");
                    return None;
                };
                Some(ConsoleAction::Exec(path.clone()))
            }
            "map" => {
                let Some(m) = args.first() else {
                    self.log_error("general", "usage: map <name>");
                    return None;
                };
                Some(ConsoleAction::Map(m.clone()))
            }
            "spawn" => {
                let Some(kind) = args.first() else {
                    self.log_error(
                        "general",
                        format!("usage: spawn <{}> [x y z]", EntityKind::all_spawn_names().join("|")),
                    );
                    return None;
                };
                let pos = if args.len() >= 4 {
                    match (
                        args[1].parse::<f32>(),
                        args[2].parse::<f32>(),
                        args[3].parse::<f32>(),
                    ) {
                        (Ok(x), Ok(y), Ok(z)) => Some(Vec3::new(x, y, z)),
                        _ => None,
                    }
                } else {
                    None
                };
                Some(ConsoleAction::Spawn {
                    kind: kind.clone(),
                    pos,
                })
            }
            "record" => {
                let Some(demo) = args.first() else {
                    self.log_error("general", "usage: record <demo_name>");
                    return None;
                };
                Some(ConsoleAction::Record(demo.clone()))
            }
            "stop" | "stopdemo" => Some(ConsoleAction::StopDemo),
            "playdemo" => {
                let Some(demo) = args.first() else {
                    self.log_error("general", "usage: playdemo <demo_name>");
                    return None;
                };
                Some(ConsoleAction::PlayDemo(demo.clone()))
            }
            "connect" => {
                let Some(addr) = args.first() else {
                    self.log_error("net", "usage: connect <host:port>");
                    return None;
                };
                Some(ConsoleAction::Connect(addr.clone()))
            }
            "disconnect" => Some(ConsoleAction::Disconnect),
            "respawn" => Some(ConsoleAction::Respawn),
            "rcon" => {
                if args.is_empty() {
                    self.log_error("net", "usage: rcon <token/command>");
                    return None;
                }
                Some(ConsoleAction::Rcon(args.join(" ")))
            }
            "status" => {
                self.log(
                    "general",
                    format!(
                        "cvars={} cmds={} cheats={} mode={}",
                        self.cvars.len(),
                        self.commands.len(),
                        self.cheats_enabled(),
                        self.get_str("sv_gamemode").unwrap_or("sandbox")
                    ),
                );
                None
            }
            "quit" => Some(ConsoleAction::Quit),
            other => {
                if self.commands.contains_key(other) {
                    Some(ConsoleAction::Custom {
                        name: other.to_string(),
                        args: args.to_vec(),
                    })
                } else {
                    self.log_error("general", format!("unknown command `{other}`"));
                    None
                }
            }
        }
    }

    fn mask_secrets_for_echo(&self, line: &str) -> String {
        let mut out_stmts = Vec::new();
        let mut sim_target = self.target.clone();
        for stmt in split_statements(line) {
            let raw_tokens = tokenize_statement(&stmt);
            let mut expanded = raw_tokens.clone();
            expand_tokens_with_target(&mut expanded, sim_target.as_deref());
            if let Some(head_exp) = expanded.first() {
                let lower = head_exp.to_ascii_lowercase();
                if self.is_secret_head(&lower) && expanded.len() > 1 {
                    let masked_args = expanded[1..]
                        .iter()
                        .map(|t| "•".repeat(t.chars().count().clamp(4, 12)))
                        .collect::<Vec<_>>()
                        .join(" ");
                    out_stmts.push(format!("{} {masked_args}", raw_tokens[0]));
                    continue;
                }
                update_target_from_tokens(&mut sim_target, &lower, &expanded[1..]);
            }
            out_stmts.push(stmt.trim().to_string());
        }
        out_stmts.join("; ")
    }

    /// Returns sorted prefix completions for commands, CVars, or typed first arguments.
    pub fn complete(&self, input: &str) -> Vec<Completion> {
        let stmt = last_unquoted_statement(input);
        let trailing_space = stmt.ends_with(' ');
        let tokens = tokenize_statement(stmt);

        if tokens.is_empty() || (tokens.len() == 1 && !trailing_space) {
            let prefix = tokens
                .first()
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();
            let mut out = Vec::new();
            for (name, cmd) in &self.commands {
                if name.starts_with(&prefix) {
                    out.push(Completion {
                        text: name.clone(),
                        description: cmd.description.clone(),
                        is_cvar: false,
                    });
                }
            }
            for (name, cvar) in &self.cvars {
                if name.starts_with(&prefix) {
                    out.push(Completion {
                        text: name.clone(),
                        description: format!("{} = {}", cvar.description, cvar.display_value()),
                        is_cvar: true,
                    });
                }
            }
            out.sort_by(|a, b| a.text.cmp(&b.text));
            return out;
        }

        // Argument completion for second token
        let head = tokens[0].to_ascii_lowercase();
        let arg_prefix = if trailing_space {
            String::new()
        } else {
            tokens.last().cloned().unwrap_or_default().to_ascii_lowercase()
        };

        if let Some(cvar) = self.cvars.get(&head) {
            let candidates: Vec<String> = match &cvar.value {
                CVarValue::Bool(_) => vec!["0".into(), "1".into()],
                CVarValue::Enum { variants, .. } => variants.clone(),
                _ => Vec::new(),
            };
            return candidates
                .into_iter()
                .filter(|v| v.to_ascii_lowercase().starts_with(&arg_prefix))
                .map(|v| Completion {
                    text: format!("{head} {v}"),
                    description: cvar.description.clone(),
                    is_cvar: true,
                })
                .collect();
        }

        if let Some(cmd) = self.commands.get(&head) {
            let candidates: Vec<String> = match cmd.arg_hint {
                ArgHint::EntityKind => EntityKind::all_spawn_names()
                    .iter()
                    .map(|s| (*s).to_string())
                    .collect(),
                ArgHint::MapName => self.available_maps.clone(),
                ArgHint::DemoName => self.available_demos.clone(),
                ArgHint::CVarName => self.cvars.keys().cloned().collect(),
                ArgHint::Bool => vec!["0".into(), "1".into()],
                ArgHint::Target => {
                    let mut v = vec!["me".into(), "all".into(), "bots".into(), "clear".into()];
                    if let Some(t) = &self.target {
                        v.push(t.clone());
                    }
                    v
                }
                ArgHint::None | ArgHint::Secret => Vec::new(),
            };
            return candidates
                .into_iter()
                .filter(|v| v.to_ascii_lowercase().starts_with(&arg_prefix))
                .map(|v| Completion {
                    text: format!("{head} {v}"),
                    description: cmd.description.clone(),
                    is_cvar: false,
                })
                .collect();
        }

        Vec::new()
    }

    /// Returns inline ghost suffix to complete `input` if a unique/first completion extends it.
    pub fn inline_ghost(&self, input: &str) -> Option<String> {
        let trimmed = last_unquoted_statement(input).trim_start();
        if trimmed.is_empty() {
            return None;
        }
        let first = self.complete(trimmed).into_iter().next()?;
        let t_len = trimmed.len();
        if first.text.len() > t_len
            && first.text.is_char_boundary(t_len)
            && first.text[..t_len].eq_ignore_ascii_case(trimmed)
        {
            Some(first.text[t_len..].to_string())
        } else {
            None
        }
    }
}

fn expand_tokens_with_target(tokens: &mut [String], target: Option<&str>) {
    if let Some(tgt) = target {
        for tok in tokens {
            if tok.contains("$target") {
                *tok = tok.replace("$target", tgt);
            }
        }
    }
}

fn update_target_from_tokens(sim_target: &mut Option<String>, head_lower: &str, args: &[String]) {
    if head_lower == "target" {
        match args.first().map(String::as_str) {
            None => {}
            Some("clear") | Some("none") => *sim_target = None,
            Some(v) => *sim_target = Some(v.to_string()),
        }
    }
}

fn last_unquoted_statement(input: &str) -> &str {
    let mut in_quotes = false;
    let mut last_start = 0usize;
    let mut chars = input.char_indices().peekable();
    while let Some((idx, c)) = chars.next() {
        if c == '\\' && in_quotes {
            let _ = chars.next();
            continue;
        }
        if c == '"' {
            in_quotes = !in_quotes;
            continue;
        }
        if !in_quotes && c == ';' {
            last_start = idx + c.len_utf8();
        }
    }
    &input[last_start..]
}

fn split_statements(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut in_quotes = false;
    let chars: Vec<char> = line.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        let c = chars[i];
        if c == '\\' && in_quotes && i + 1 < chars.len() {
            cur.push(c);
            cur.push(chars[i + 1]);
            i += 2;
            continue;
        }
        if c == '"' {
            in_quotes = !in_quotes;
            cur.push(c);
            i += 1;
            continue;
        }
        if !in_quotes {
            if c == '#' || (c == '/' && i + 1 < chars.len() && chars[i + 1] == '/') {
                break;
            }
            if c == ';' {
                if !cur.trim().is_empty() {
                    out.push(std::mem::take(&mut cur));
                } else {
                    cur.clear();
                }
                i += 1;
                continue;
            }
        }
        cur.push(c);
        i += 1;
    }
    if !cur.trim().is_empty() {
        out.push(cur);
    }
    out
}

fn tokenize_statement(stmt: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut cur = String::new();
    let mut in_token = false;
    let mut in_quotes = false;
    let chars: Vec<char> = stmt.chars().collect();
    let mut i = 0usize;
    while i < chars.len() {
        let c = chars[i];
        if in_quotes {
            if c == '\\' && i + 1 < chars.len() {
                cur.push(chars[i + 1]);
                i += 2;
                continue;
            }
            if c == '"' {
                in_quotes = false;
            } else {
                cur.push(c);
            }
            i += 1;
            continue;
        }
        if c == '"' {
            in_quotes = true;
            in_token = true;
            i += 1;
            continue;
        }
        if c.is_whitespace() {
            if in_token {
                tokens.push(std::mem::take(&mut cur));
                in_token = false;
            }
            i += 1;
            continue;
        }
        cur.push(c);
        in_token = true;
        i += 1;
    }
    if in_token {
        tokens.push(cur);
    }
    tokens
}
