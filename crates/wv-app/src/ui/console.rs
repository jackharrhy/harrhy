//! Drop-down `~` console drawer (`h = clamp(vh * 0.34, 200, 340)`) with root-mounted autocomplete popover.

use crate::state::WvAppState;
use crate::ui::theme::{
    AMBER_ACCENT, BONE_INK, BORDER_STRONG, BORDER_SUBTLE, CONSOLE_BG, DANGER_INK, INPUT_BG,
    MINT_ACCENT, MUTED_INK, POPOVER_BG, RADIUS, rgba,
};
use rune::{Cursor, El, Key, KeyEvent, ScrollSpec, TextStyle, Tx, col, el, row, text, text_input};

pub fn drawer_height(vh: f32) -> f32 {
    (vh * 0.34).clamp(200.0, 340.0)
}

fn channel_color(channel: &str, is_error: bool, is_command: bool) -> rune::Color {
    if is_error {
        return DANGER_INK;
    }
    if is_command {
        return AMBER_ACCENT;
    }
    match channel {
        "cvar" | "net" => MINT_ACCENT,
        "map" | "demo" | "spawn" => BONE_INK,
        _ => rgba(0.84, 0.85, 0.86, 0.92),
    }
}

fn handle_console_input_key(s: &mut WvAppState, ev: &KeyEvent, tx: &mut Tx) -> bool {
    match ev.key {
        Key::Escape => {
            s.set_console_open(false);
            tx.instant();
            true
        }
        Key::Text(ref t) if t == "~" || t == "`" => {
            s.set_console_open(false);
            tx.instant();
            true
        }
        Key::Tab => {
            s.console_cycle_completion(ev.mods.shift);
            tx.instant();
            true
        }
        Key::Up => {
            if s.console_tab_active {
                s.console_cycle_completion(true);
            } else {
                s.console_history_step(true);
            }
            tx.instant();
            true
        }
        Key::Down => {
            if s.console_tab_active {
                s.console_cycle_completion(false);
            } else {
                s.console_history_step(false);
            }
            tx.instant();
            true
        }
        Key::Right => {
            let at_end = s.console_input.focus >= s.console_input.text.len();
            if at_end && s.console_accept_ghost() {
                tx.instant();
                true
            } else {
                false
            }
        }
        Key::PageUp => {
            tx.scroll_page("console-log", -1);
            true
        }
        Key::PageDown => {
            tx.scroll_page("console-log", 1);
            true
        }
        Key::Text(ref t) if ev.mods.ctrl && !ev.mods.cmd => match t.as_str() {
            "l" | "L" => {
                s.execute_console_line("clear");
                tx.instant();
                true
            }
            "u" | "U" => {
                s.console_input.replace_text("");
                s.console_tab_active = false;
                tx.instant();
                true
            }
            "w" | "W" => {
                let mut cur = s.console_input.text.trim_end().to_string();
                if let Some(pos) = cur.rfind(char::is_whitespace) {
                    cur.truncate(pos + 1);
                } else {
                    cur.clear();
                }
                s.console_input.replace_text(&cur);
                s.console_tab_active = false;
                tx.instant();
                true
            }
            "a" | "A" => {
                s.console_input.set_caret(0);
                tx.instant();
                true
            }
            "e" | "E" => {
                let n = s.console_input.text.len();
                s.console_input.set_caret(n);
                tx.instant();
                true
            }
            _ => false,
        },
        _ => false,
    }
}

pub fn view(s: &WvAppState) -> El {
    let vw = s.viewport_rect[2].max(320.0);
    let vh = s.viewport_rect[3].max(240.0);
    let drawer_h = drawer_height(vh);

    let mut log_col = col()
        .key("console-log")
        .w_full()
        .min_h(0.0)
        .grow(1.0)
        .gap(2.0)
        .scroll(ScrollSpec { stick_bottom: true });

    for line in s.console.filtered_lines() {
        let tag = if line.is_command {
            String::new()
        } else {
            format!("[{}]", line.channel)
        };
        let msg_col = channel_color(&line.channel, line.is_error, line.is_command);
        let mut r = row().w_full().gap(6.0);
        if !tag.is_empty() {
            r = r.child(
                text(tag)
                    .font(TextStyle::new(11.5, 500.0).mono())
                    .color(rgba(0.43, 0.44, 0.46, 0.92)),
            );
        }
        r = r.child(
            text(&line.text)
                .font(TextStyle::new(12.0, 400.0).mono())
                .color(msg_col)
                .wrap(),
        );
        log_col = log_col.child(r);
    }

    let ghost = s.console_ghost_suffix();
    let mut prompt_row = row()
        .w_full()
        .h(26.0)
        .px(8.0)
        .gap(6.0)
        .fill(INPUT_BG)
        .border(1.0, BORDER_SUBTLE)
        .radius(RADIUS)
        .child(
            text("]")
                .font(TextStyle::new(13.0, 700.0).mono())
                .color(MINT_ACCENT),
        )
        .child(
            text_input(&s.console_input, TextStyle::new(12.5, 400.0).mono())
                .key("console-input")
                .color(BONE_INK)
                .single_line()
                .grow(1.0)
                .placeholder("type command or cvar · Tab complete · Esc close", MUTED_INK)
                .caret(MINT_ACCENT, rgba(0.451, 0.941, 0.780, 0.28))
                .on_edit(|s: &mut WvAppState| &mut s.console_input)
                .on_submit(|s: &mut WvAppState, tx: &mut Tx| {
                    s.submit_console_input();
                    tx.scroll_to_bottom("console-log");
                    tx.instant();
                })
                .on_input_change(|s: &mut WvAppState, tx: &mut Tx| {
                    s.console_tab_active = false;
                    s.console_completion_idx = 0;
                    tx.instant();
                })
                .on_input_key(handle_console_input_key),
        );

    if let Some(ref g) = ghost {
        prompt_row = prompt_row.child(
            text(format!("tab -> {}{}", s.console_input.text, g))
                .font(TextStyle::new(11.0, 400.0).mono())
                .color(rgba(0.918, 0.918, 0.902, 0.36))
                .truncate(),
        );
    }

    let drawer = col()
        .key("console-drawer")
        .focus_return("world-viewport")
        .absolute(0.0, 0.0)
        .w(vw)
        .h(drawer_h)
        .min_h(0.0)
        .px(10.0)
        .pt(28.0)
        .pb(6.0)
        .gap(4.0)
        .fill(CONSOLE_BG)
        .border_sides([0.0, 0.0, 1.0, 0.0], BORDER_STRONG)
        .child(
            row()
                .w_full()
                .gap(8.0)
                .child(
                    text(format!("CONSOLE · {}", s.level.map_id.slug()))
                        .font(TextStyle::new(10.5, 700.0).mono())
                        .color(MUTED_INK),
                )
                .child(el().grow(1.0))
                .child(
                    text("~ close · PgUp/PgDn scroll · Tab complete")
                        .font(TextStyle::new(10.0, 500.0).mono())
                        .color(rgba(0.918, 0.918, 0.902, 0.40)),
                ),
        )
        .child(log_col)
        .child(prompt_row);

    let mut overlay = el().absolute(0.0, 0.0).size(vw, vh).child(drawer);

    // Mount autocomplete popover in the root overlay layer so it escapes drawer bounds cleanly.
    let typed = s.console_input.text.trim();
    if !typed.is_empty() || s.console_tab_active {
        let completions = s.console_completions();
        if !completions.is_empty() {
            let pop_w = (vw - 36.0).clamp(280.0, 600.0);
            let max_show = 7usize;
            let total = completions.len();
            let active_idx = s.console_completion_idx.min(total - 1);
            let start = if active_idx >= max_show {
                active_idx + 1 - max_show
            } else {
                0
            };
            let end = (start + max_show).min(total);

            let mut pop = col()
                .key("console-popover")
                .absolute(18.0, drawer_h + 2.0)
                .w(pop_w)
                .px(8.0)
                .py(6.0)
                .gap(3.0)
                .radius(RADIUS)
                .fill(POPOVER_BG)
                .border(1.0, BORDER_STRONG)
                .child(
                    row()
                        .w_full()
                        .gap(8.0)
                        .child(
                            text("COMPLETIONS")
                                .font(TextStyle::new(10.0, 700.0).mono())
                                .color(MUTED_INK),
                        )
                        .child(el().grow(1.0))
                        .child(
                            text(format!("{}/{total}", active_idx + 1))
                                .font(TextStyle::new(10.0, 600.0).mono())
                                .color(MINT_ACCENT),
                        ),
                );

            for (idx, comp) in completions[start..end].iter().enumerate() {
                let real_idx = start + idx;
                let selected = s.console_tab_active && real_idx == active_idx;
                let fill_text = comp.text.clone();
                let prefix = if selected { ">" } else { " " };
                pop = pop.child(
                    row()
                        .w_full()
                        .px(6.0)
                        .py(3.0)
                        .gap(10.0)
                        .radius(RADIUS)
                        .fill(if selected {
                            rgba(0.451, 0.941, 0.780, 0.16)
                        } else {
                            rgba(0.0, 0.0, 0.0, 0.0)
                        })
                        .cursor(Cursor::Pointer)
                        .preserve_focus_on_press(true)
                        .on_press_tx(move |s: &mut WvAppState, tx: &mut Tx| {
                            s.console_input.replace_text(&fill_text);
                            s.console_tab_active = false;
                            tx.instant();
                        })
                        .child(
                            text(format!("{prefix} {}", comp.text))
                                .w(200.0)
                                .font(TextStyle::new(11.5, if selected { 700.0 } else { 500.0 }).mono())
                                .color(if selected { MINT_ACCENT } else { BONE_INK })
                                .truncate(),
                        )
                        .child(
                            text(&comp.description)
                                .grow(1.0)
                                .font(TextStyle::new(11.0, 400.0).mono())
                                .color(MUTED_INK)
                                .truncate(),
                        ),
                );
            }

            overlay = overlay.child(pop);
        }
    }

    overlay
}
