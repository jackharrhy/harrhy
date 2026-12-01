//! Brutalist dark theme tokens (`#101113`, `#eaeae6`, `#73f0c7`, `#ffc247`, `2px` sharp corners).

use crate::state::WvAppState;
use rune::{Color, Cursor, El, TextStyle, Tx, el, text};

pub const RADIUS: f32 = 2.0;

pub const SURFACE_DARK: Color = Color {
    r: 0.062,
    g: 0.064,
    b: 0.068,
    a: 0.94,
};
pub const SURFACE_COMPACT: Color = Color {
    r: 0.062,
    g: 0.064,
    b: 0.068,
    a: 0.96,
};
pub const CONSOLE_BG: Color = Color {
    r: 0.048,
    g: 0.050,
    b: 0.054,
    a: 0.90,
};
pub const POPOVER_BG: Color = Color {
    r: 0.048,
    g: 0.050,
    b: 0.054,
    a: 0.96,
};
pub const SCRIM_BG: Color = Color {
    r: 0.040,
    g: 0.042,
    b: 0.046,
    a: 0.76,
};
pub const INPUT_BG: Color = Color {
    r: 0.028,
    g: 0.030,
    b: 0.034,
    a: 0.88,
};

pub const BONE_INK: Color = Color {
    r: 0.918,
    g: 0.918,
    b: 0.902,
    a: 1.0,
};
pub const DARK_INK: Color = Color {
    r: 0.060,
    g: 0.062,
    b: 0.066,
    a: 1.0,
};
pub const MUTED_INK: Color = Color {
    r: 0.918,
    g: 0.918,
    b: 0.902,
    a: 0.56,
};
pub const MINT_ACCENT: Color = Color {
    r: 0.451,
    g: 0.941,
    b: 0.780,
    a: 0.96,
};
pub const AMBER_ACCENT: Color = Color {
    r: 1.0,
    g: 0.761,
    b: 0.278,
    a: 0.98,
};
pub const DANGER_INK: Color = Color {
    r: 1.0,
    g: 0.420,
    b: 0.380,
    a: 0.98,
};
pub const DANGER_BG: Color = Color {
    r: 0.620,
    g: 0.240,
    b: 0.240,
    a: 0.24,
};
pub const DANGER_BORDER: Color = Color {
    r: 0.720,
    g: 0.340,
    b: 0.340,
    a: 0.54,
};

pub const BORDER_SUBTLE: Color = Color {
    r: 0.918,
    g: 0.918,
    b: 0.902,
    a: 0.16,
};
pub const BORDER_STRONG: Color = Color {
    r: 0.918,
    g: 0.918,
    b: 0.902,
    a: 0.28,
};

pub const fn rgba(r: f32, g: f32, b: f32, a: f32) -> Color {
    Color { r, g, b, a }
}

pub fn section_label(label: &str) -> El {
    text(label)
        .font(TextStyle::new(10.5, 700.0))
        .color(MUTED_INK)
}

pub fn pill(label: &str, active: bool, on_press: impl Fn(&mut WvAppState) + 'static) -> El {
    let (bg, fg, border) = if active {
        (BONE_INK, DARK_INK, BONE_INK)
    } else {
        (rgba(0.11, 0.12, 0.14, 0.95), BONE_INK, BORDER_SUBTLE)
    };
    el().px(9.0)
        .py(5.0)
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
                .font(TextStyle::new(11.5, 600.0))
                .color(fg),
        )
}

pub fn mint_pill(label: &str, active: bool, on_press: impl Fn(&mut WvAppState) + 'static) -> El {
    let (bg, fg, border) = if active {
        (rgba(0.451, 0.941, 0.780, 0.20), MINT_ACCENT, MINT_ACCENT)
    } else {
        (rgba(0.11, 0.12, 0.14, 0.95), BONE_INK, BORDER_SUBTLE)
    };
    el().px(9.0)
        .py(5.0)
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
                .font(TextStyle::new(11.5, 600.0))
                .color(fg),
        )
}

pub fn danger_pill(label: &str, on_press: impl Fn(&mut WvAppState) + 'static) -> El {
    el().px(9.0)
        .py(5.0)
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
                .font(TextStyle::new(11.5, 600.0))
                .color(DANGER_INK),
        )
}
