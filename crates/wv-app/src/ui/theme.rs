//! Canonical matte obsidian / warm chalk UI tokens mirrored from Footbag's `ui_tokens.gd`:
//! sharp `2px` corners, `1px` crisp chalk hairlines, lowercase labels, and muted earthy accents.
//!
//! Rune renders into an sRGB swapchain expecting linear-light RGBA floats, so every sRGB token
//! from `ui_tokens.gd` is stored in linear space (or converted via [`srgb`]) so obsidian renders as
//! true `#0e0f10` rather than washed-out gamma-lifted grey.

use crate::state::{CoopeditTool, WvAppState};
use rune::{Color, Cursor, El, TextStyle, Tx, el, row, text};

pub const RADIUS: f32 = 2.0;

/// Converts an sRGB `[0..1]` color + alpha into linear RGBA for Rune's sRGB render target.
#[inline]
pub fn srgb(r: f32, g: f32, b: f32, a: f32) -> Color {
    #[inline]
    fn to_lin(c: f32) -> f32 {
        let c = c.clamp(0.0, 1.0);
        if c <= 0.04045 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    }
    Color {
        r: to_lin(r),
        g: to_lin(g),
        b: to_lin(b),
        a: a.clamp(0.0, 1.0),
    }
}

#[inline]
pub const fn rgba(r: f32, g: f32, b: f32, a: f32) -> Color {
    Color { r, g, b, a }
}

#[inline]
pub const fn with_alpha(c: Color, a: f32) -> Color {
    Color {
        r: c.r,
        g: c.g,
        b: c.b,
        a,
    }
}

// --- Matte Obsidian Surfaces (linear values matching exact sRGB tokens in ui_tokens.gd) ---

/// sRGB `rgba(0.055, 0.057, 0.062, 0.90)` -> `#0e0f10`
pub const BG_OBSIDIAN: Color = Color {
    r: 0.0044,
    g: 0.0046,
    b: 0.0051,
    a: 0.90,
};
/// sRGB `rgba(0.075, 0.078, 0.084, 0.88)` -> `#131415`
pub const BG_PANEL: Color = Color {
    r: 0.0066,
    g: 0.0070,
    b: 0.0078,
    a: 0.88,
};
/// sRGB `rgba(0.020, 0.022, 0.026, 0.22)` -> subtle dark scrim
pub const BG_SCRIM: Color = Color {
    r: 0.0015,
    g: 0.0017,
    b: 0.0020,
    a: 0.22,
};
/// sRGB `rgba(0.055, 0.057, 0.062, 0.93)` -> console top drawer
pub const CONSOLE_BG: Color = Color {
    r: 0.0044,
    g: 0.0046,
    b: 0.0051,
    a: 0.93,
};
/// sRGB `rgba(0.055, 0.057, 0.062, 0.96)` -> autocomplete popover
pub const POPOVER_BG: Color = Color {
    r: 0.0044,
    g: 0.0046,
    b: 0.0051,
    a: 0.96,
};
/// sRGB `rgba(0.032, 0.034, 0.038, 0.94)` -> crisp console input well
pub const INPUT_BG: Color = Color {
    r: 0.0025,
    g: 0.0026,
    b: 0.0029,
    a: 0.94,
};

// --- Warm Off-White Chalk Ink ---

/// sRGB `rgb(0.92, 0.92, 0.90)` -> `#eaeae6`
pub const CHALK: Color = Color {
    r: 0.823,
    g: 0.823,
    b: 0.784,
    a: 1.0,
};
pub const CHALK_MUTED: Color = Color {
    r: 0.823,
    g: 0.823,
    b: 0.784,
    a: 0.56,
};
pub const CHALK_SUBTLE: Color = Color {
    r: 0.823,
    g: 0.823,
    b: 0.784,
    a: 0.32,
};
pub const DARK_INK: Color = Color {
    r: 0.0044,
    g: 0.0046,
    b: 0.0051,
    a: 1.0,
};

// --- Subtle Chalk Surface Fills & 1px Crisp Borders ---

pub const FILL_NORMAL: Color = Color {
    r: 0.823,
    g: 0.823,
    b: 0.784,
    a: 0.04,
};
pub const FILL_HOVER: Color = Color {
    r: 0.823,
    g: 0.823,
    b: 0.784,
    a: 0.11,
};
pub const FILL_ACTIVE: Color = Color {
    r: 0.823,
    g: 0.823,
    b: 0.784,
    a: 0.18,
};

pub const BORDER_NORMAL: Color = Color {
    r: 0.823,
    g: 0.823,
    b: 0.784,
    a: 0.14,
};
pub const BORDER_HOVER: Color = Color {
    r: 0.823,
    g: 0.823,
    b: 0.784,
    a: 0.34,
};
pub const BORDER_ACTIVE: Color = Color {
    r: 0.823,
    g: 0.823,
    b: 0.784,
    a: 0.62,
};

// --- Muted Earthy Suede Accents (matching ui_tokens.gd) ---

/// sRGB `rgb(0.40, 0.69, 0.67)` -> place / create
pub const TEAL: Color = Color {
    r: 0.133,
    g: 0.434,
    b: 0.407,
    a: 1.0,
};
/// sRGB `rgb(0.82, 0.75, 0.44)` -> pull / modify
pub const OCHRE: Color = Color {
    r: 0.638,
    g: 0.521,
    b: 0.162,
    a: 1.0,
};
/// sRGB `rgb(0.79, 0.37, 0.39)` -> delete / danger
pub const TERRACOTTA: Color = Color {
    r: 0.584,
    g: 0.112,
    b: 0.125,
    a: 1.0,
};
/// sRGB `rgb(0.56, 0.78, 0.58)` -> good / active
pub const SAGE: Color = Color {
    r: 0.275,
    g: 0.565,
    b: 0.296,
    a: 1.0,
};

// --- Compatibility aliases for secondary views (editor, demo_scrubber) ---

pub const SURFACE_DARK: Color = BG_OBSIDIAN;
pub const BONE_INK: Color = CHALK;
pub const MUTED_INK: Color = CHALK_MUTED;
pub const MINT_ACCENT: Color = TEAL;
pub const AMBER_ACCENT: Color = OCHRE;
pub const DANGER_INK: Color = TERRACOTTA;
pub const DANGER_BG: Color = with_alpha(TERRACOTTA, 0.14);
pub const DANGER_BORDER: Color = with_alpha(TERRACOTTA, 0.46);
pub const BORDER_SUBTLE: Color = BORDER_NORMAL;
pub const BORDER_STRONG: Color = BORDER_HOVER;

pub const fn tool_accent(tool: CoopeditTool) -> Color {
    match tool {
        CoopeditTool::Place => TEAL,
        CoopeditTool::FacePull => OCHRE,
        CoopeditTool::Delete => TERRACOTTA,
        CoopeditTool::Move | CoopeditTool::Paint => CHALK,
    }
}

pub fn hairline() -> El {
    el().w_full().h(1.0).fill(BORDER_NORMAL)
}

pub fn section_label(label: &str) -> El {
    text(label)
        .font(TextStyle::new(10.0, 600.0).mono())
        .color(CHALK_SUBTLE)
}

pub fn action_row(
    label: &str,
    shortcut: Option<&str>,
    accent: Option<Color>,
    primary: bool,
    on_press: impl Fn(&mut WvAppState) + 'static,
) -> El {
    let (bg, fg, border) = if let Some(col) = accent {
        (with_alpha(col, 0.12), col, with_alpha(col, 0.42))
    } else if primary {
        (FILL_ACTIVE, CHALK, BORDER_ACTIVE)
    } else {
        (FILL_NORMAL, CHALK, BORDER_NORMAL)
    };

    let mut r = row()
        .w_full()
        .px(10.0)
        .py(7.0)
        .radius(RADIUS)
        .fill(bg)
        .border(1.0, border)
        .cursor(Cursor::Pointer)
        .preserve_focus_on_press(true)
        .on_press_tx(move |s: &mut WvAppState, tx: &mut Tx| {
            on_press(s);
            tx.instant();
        })
        .child(
            text(label)
                .font(TextStyle::new(12.0, if primary { 600.0 } else { 500.0 }).mono())
                .color(fg),
        )
        .child(el().grow(1.0));

    if let Some(key) = shortcut {
        r = r.child(
            text(key)
                .font(TextStyle::new(10.5, 400.0).mono())
                .color(CHALK_SUBTLE),
        );
    }

    r
}

pub fn chip(
    label: &str,
    active: bool,
    accent: Option<Color>,
    on_press: impl Fn(&mut WvAppState) + 'static,
) -> El {
    let (bg, fg, border) = if active {
        let col = accent.unwrap_or(CHALK);
        (with_alpha(col, 0.16), col, with_alpha(col, 0.54))
    } else {
        (FILL_NORMAL, CHALK_MUTED, BORDER_NORMAL)
    };
    el().px(7.0)
        .py(4.0)
        .radius(RADIUS)
        .fill(bg)
        .border(1.0, border)
        .cursor(Cursor::Pointer)
        .preserve_focus_on_press(true)
        .on_press_tx(move |s: &mut WvAppState, tx: &mut Tx| {
            on_press(s);
            tx.instant();
        })
        .child(
            text(label)
                .font(TextStyle::new(10.5, if active { 600.0 } else { 400.0 }).mono())
                .color(fg),
        )
}

pub fn pill(label: &str, active: bool, on_press: impl Fn(&mut WvAppState) + 'static) -> El {
    chip(label, active, None, on_press)
}

pub fn mint_pill(label: &str, active: bool, on_press: impl Fn(&mut WvAppState) + 'static) -> El {
    chip(label, active, Some(TEAL), on_press)
}

pub fn danger_pill(label: &str, on_press: impl Fn(&mut WvAppState) + 'static) -> El {
    el().px(8.0)
        .py(4.0)
        .radius(RADIUS)
        .fill(DANGER_BG)
        .border(1.0, DANGER_BORDER)
        .cursor(Cursor::Pointer)
        .preserve_focus_on_press(true)
        .on_press_tx(move |s: &mut WvAppState, tx: &mut Tx| {
            on_press(s);
            tx.instant();
        })
        .child(
            text(label)
                .font(TextStyle::new(10.5, 600.0).mono())
                .color(TERRACOTTA),
        )
}
