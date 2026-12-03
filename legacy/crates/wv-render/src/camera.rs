//! First-person camera and 90s Plush/Quake render sauce toggles shared across `wv-render`, `wv-app`, and `wv-wasm`.

use wv_core::{Mat4, Vec3};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TexelFilter {
    Nearest,
    Linear,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum RenderResolution {
    Native,
    Retro640x360,
    Retro320x200,
}

impl RenderResolution {
    pub fn label(self) -> &'static str {
        match self {
            Self::Native => "Native",
            Self::Retro640x360 => "640x360",
            Self::Retro320x200 => "320x200",
        }
    }

    pub fn target_size(self, native: (u32, u32)) -> (u32, u32) {
        match self {
            Self::Native => (native.0.max(1), native.1.max(1)),
            Self::Retro640x360 => (640, 360),
            Self::Retro320x200 => (320, 200),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ColorMode {
    TrueColor,
    Rgb565Bayer,
    QuakeBandsBayer,
}

impl ColorMode {
    pub fn label(self) -> &'static str {
        match self {
            Self::TrueColor => "24-bit",
            Self::Rgb565Bayer => "RGB565 + Bayer",
            Self::QuakeBandsBayer => "Quake Bands",
        }
    }

    pub fn as_u32(self) -> u32 {
        match self {
            Self::TrueColor => 0,
            Self::Rgb565Bayer => 1,
            Self::QuakeBandsBayer => 2,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum SkyMode {
    TremorNight,
    DuskGradient,
}

impl SkyMode {
    pub fn label(self) -> &'static str {
        match self {
            Self::TremorNight => "Moon & Stars",
            Self::DuskGradient => "Dusk",
        }
    }

    pub fn as_u32(self) -> u32 {
        match self {
            Self::TremorNight => 0,
            Self::DuskGradient => 1,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct RenderSauce {
    pub texel_filter: TexelFilter,
    pub resolution: RenderResolution,
    pub color_mode: ColorMode,
    pub dark_floor: bool,
    pub sky_mode: SkyMode,
    pub overbright_glow: bool,
    pub liquid_swell: bool,
}

impl Default for RenderSauce {
    fn default() -> Self {
        Self {
            texel_filter: TexelFilter::Nearest,
            resolution: RenderResolution::Native,
            color_mode: ColorMode::QuakeBandsBayer,
            dark_floor: true,
            sky_mode: SkyMode::TremorNight,
            overbright_glow: true,
            liquid_swell: true,
        }
    }
}

impl RenderSauce {
    pub fn to_preset_json(self) -> String {
        format!(
            concat!(
                "{{\n",
                "  \"texel_filter\": \"{}\",\n",
                "  \"resolution\": \"{}\",\n",
                "  \"color_mode\": \"{}\",\n",
                "  \"dark_floor\": {},\n",
                "  \"sky_mode\": \"{}\",\n",
                "  \"overbright_glow\": {},\n",
                "  \"liquid_swell\": {}\n",
                "}}"
            ),
            match self.texel_filter {
                TexelFilter::Nearest => "nearest",
                TexelFilter::Linear => "linear",
            },
            match self.resolution {
                RenderResolution::Native => "native",
                RenderResolution::Retro640x360 => "640x360",
                RenderResolution::Retro320x200 => "320x200",
            },
            match self.color_mode {
                ColorMode::TrueColor => "true_color",
                ColorMode::Rgb565Bayer => "rgb565_bayer",
                ColorMode::QuakeBandsBayer => "quake_bands_bayer",
            },
            self.dark_floor,
            match self.sky_mode {
                SkyMode::TremorNight => "tremor_night",
                SkyMode::DuskGradient => "dusk_gradient",
            },
            self.overbright_glow,
            self.liquid_swell,
        )
    }
}

#[derive(Clone, Copy, Debug)]
pub struct FirstPersonCamera {
    pub eye: Vec3,
    pub yaw: f32,
    pub pitch: f32,
    pub fov_y_rad: f32,
}

impl FirstPersonCamera {
    pub fn new(eye: Vec3, yaw: f32) -> Self {
        Self {
            eye,
            yaw,
            pitch: 0.0,
            fov_y_rad: 78.0f32.to_radians(),
        }
    }

    pub fn forward(&self) -> Vec3 {
        let cp = self.pitch.cos();
        Vec3::new(self.yaw.cos() * cp, self.yaw.sin() * cp, self.pitch.sin()).normalize()
    }

    pub fn right(&self) -> Vec3 {
        Vec3::new(self.yaw.sin(), -self.yaw.cos(), 0.0).normalize()
    }

    pub fn look(&mut self, dx: f32, dy: f32, sensitivity: f32) {
        if !dx.is_finite() || !dy.is_finite() || !sensitivity.is_finite() {
            return;
        }
        let d_yaw = dx * sensitivity;
        let d_pitch = dy * sensitivity;
        if !d_yaw.is_finite() || !d_pitch.is_finite() {
            return;
        }
        self.yaw -= d_yaw;
        self.pitch = (self.pitch - d_pitch).clamp(-1.52, 1.52);
    }

    pub fn proj_matrix(&self, aspect: f32) -> Mat4 {
        Mat4::perspective_rh(self.fov_y_rad, aspect.max(1e-3), 2.0, 12000.0)
    }

    pub fn view_proj(&self, aspect: f32) -> Mat4 {
        let target = self.eye + self.forward();
        let view = Mat4::look_at_rh(self.eye, target, Vec3::UP);
        self.proj_matrix(aspect) * view
    }
}
