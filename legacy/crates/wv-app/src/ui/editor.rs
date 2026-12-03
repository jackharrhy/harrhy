//! `F5` Worldview Editor mode: `OrbitCamera` 3D viewport + brutalist `#101113` sidebar + two-file `.map` export.

use crate::compositor::VIEWPORT_MARKS;
use crate::state::WvAppState;
use crate::ui::theme::{
    AMBER_ACCENT, BONE_INK, BORDER_STRONG, BORDER_SUBTLE, DARK_INK, MINT_ACCENT, MUTED_INK,
    RADIUS, SURFACE_DARK, pill, rgba,
};
use rune::{
    Cursor, Drag, El, Phase, PointerButton, TextStyle, Tx, WheelEvent, col, effect, el, row,
    spacer, text,
};

pub fn view(s: &WvAppState) -> El {
    let viewport = effect(VIEWPORT_MARKS[0])
        .key("editor-viewport")
        .grow(1.0)
        .h_full()
        .on_layout(|s: &mut WvAppState, r| s.viewport_rect = r)
        .pointer_buttons([
            PointerButton::Primary,
            PointerButton::Secondary,
            PointerButton::Middle,
        ])
        .on_drag(|s: &mut WvAppState, d: &mut Drag, tx: &mut Tx| match d.phase {
            Phase::Down => {
                s.editor.drag_last = [d.dx, d.dy];
                s.editor.drag_moved = false;
            }
            Phase::Move => {
                let ddx = d.dx - s.editor.drag_last[0];
                let ddy = d.dy - s.editor.drag_last[1];
                s.editor.drag_last = [d.dx, d.dy];
                if d.dx.abs() > 3.0 || d.dy.abs() > 3.0 {
                    s.editor.drag_moved = true;
                }
                if tx.button() == PointerButton::Primary {
                    s.editor.camera.orbit(ddx, ddy);
                } else {
                    s.editor.camera.pan(ddx, ddy);
                }
            }
            Phase::Up => {
                if !s.editor.drag_moved && tx.button() == PointerButton::Primary {
                    s.editor.pick_at(d.x, d.y, s.viewport_rect);
                    tx.instant();
                }
            }
        })
        .on_wheel(|s: &mut WvAppState, e: WheelEvent, _| {
            s.editor.camera.zoom(e.dy);
            true
        });

    let selected_block = if let Some(b) = s.editor.selected_building() {
        col()
            .key("editor-selected-card")
            .gap(8.0)
            .padding(10.0)
            .radius(RADIUS)
            .fill(rgba(0.10, 0.11, 0.13, 0.95))
            .border(1.0, BORDER_SUBTLE)
            .child(
                text(format!("#{} {}", b.id, b.name))
                    .font(TextStyle::new(12.5, 700.0))
                    .color(AMBER_ACCENT),
            )
            .child(
                text(format!(
                    "Height: {:.1} m ({:.0} u)",
                    b.height,
                    b.height * wv_core::UNITS_PER_METRE
                ))
                .font(TextStyle::new(11.5, 500.0).mono())
                .color(BONE_INK),
            )
            .child(
                row()
                    .gap(6.0)
                    .child(pill("- 2m", false, |s| s.editor.adjust_selected_height(-2.0)))
                    .child(pill("+ 2m", false, |s| s.editor.adjust_selected_height(2.0))),
            )
    } else {
        col()
            .key("editor-empty-card")
            .padding(10.0)
            .radius(RADIUS)
            .fill(rgba(0.10, 0.11, 0.13, 0.95))
            .border(1.0, BORDER_SUBTLE)
            .child(
                text("Click a building in 3D to pick it.")
                    .font(TextStyle::new(11.5, 400.0))
                    .color(MUTED_INK)
                    .wrap(),
            )
    };

    let sidebar = col()
        .w(268.0)
        .h_full()
        .padding(14.0)
        .gap(12.0)
        .fill(SURFACE_DARK)
        .border_sides([0.0, 0.0, 0.0, 1.0], BORDER_STRONG)
        .child(
            row()
                .w_full()
                .gap(8.0)
                .child(
                    text("WORLDVIEW EDITOR")
                        .font(TextStyle::new(13.5, 700.0).mono())
                        .color(BONE_INK),
                )
                .child(el().grow(1.0))
                .child(
                    el().px(9.0)
                        .py(5.0)
                        .radius(RADIUS)
                        .fill(MINT_ACCENT)
                        .cursor(Cursor::Pointer)
                        .on_press_tx(|s: &mut WvAppState, tx: &mut Tx| {
                            s.toggle_editor();
                            tx.instant();
                        })
                        .child(
                            text("Play (F5)")
                                .font(TextStyle::new(11.0, 700.0))
                                .color(DARK_INK),
                        ),
                ),
        )
        .child(
            text("QEII 96 m slice · Orbit / Ray-Pick / Valve 220 export")
                .font(TextStyle::new(10.5, 400.0).mono())
                .color(MUTED_INK)
                .wrap(),
        )
        .child(
            row()
                .gap(6.0)
                .child(pill("Terrain", s.editor.show_terrain, |s| {
                    s.editor.show_terrain = !s.editor.show_terrain;
                    s.editor.scene_rev += 1;
                }))
                .child(pill("Buildings", s.editor.show_buildings, |s| {
                    s.editor.show_buildings = !s.editor.show_buildings;
                    s.editor.scene_rev += 1;
                })),
        )
        .child(selected_block)
        .child(
            row()
                .gap(6.0)
                .child(pill("Export .map", true, |s| s.editor.export_maps()))
                .child(pill("Reset Cam", false, |s| {
                    s.editor.camera = wv_render::OrbitCamera::default();
                })),
        )
        .child(spacer())
        .child(
            text(format!(
                "Brushes: {} terrain + {} buildings",
                s.editor.scene.terrain.brush_count(),
                s.editor.scene.buildings.len()
            ))
            .font(TextStyle::new(11.0, 500.0).mono())
            .color(MUTED_INK),
        )
        .child(
            text(&s.editor.status)
                .font(TextStyle::new(11.0, 400.0).mono())
                .color(BONE_INK)
                .wrap(),
        );

    row()
        .w_full()
        .h_full()
        .fill(rgba(0.05, 0.06, 0.08, 1.0))
        .child(viewport)
        .child(sidebar)
}
