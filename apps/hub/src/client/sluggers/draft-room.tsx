import { tokens } from "@harrhy/ui/theme";
import { clientEntry, css, on, type Handle } from "remix/component";
import {
  CharacterCssBars,
  CharacterMiniStats,
  ChemistryPills,
} from "./character-stats-card.tsx";
import {
  DraftPickFeed,
  DraftTurnQueue,
  PreMoveQueuePanel,
  TeamDugoutBoard,
} from "./draft-subpanels.tsx";
import { DraftTimer } from "./draft-timer.tsx";
import { PlayerAvatar } from "./player-avatar.tsx";
import {
  computeChemistryWithTeam,
  computeSnakeQueue,
  type SluggersDraftState,
  type UserDraftPresence,
} from "./types.ts";

const roomGridStyles = css({
  display: "grid",
  gridTemplateColumns: "minmax(0, 1fr) 23.5rem",
  gap: "1rem",
  alignItems: "start",
  "@media (max-width: 980px)": {
    gridTemplateColumns: "1fr",
  },
});

const colStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "1rem",
  minWidth: 0,
});

const stickyColStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "1rem",
  position: "sticky",
  top: "1rem",
});

const cardStyles = css({
  background: tokens.surface,
  border: `1px solid ${tokens.border}`,
  borderRadius: tokens.panel.radius,
  overflow: "hidden",
});

const cardHeadStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "0.5rem",
  padding: "0.65rem 0.9rem",
  background: tokens.elevated,
  borderBottom: `1px solid ${tokens.border}`,
  fontWeight: 700,
  fontSize: "0.88rem",
});

const searchBarStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "0.5rem",
  alignItems: "center",
  padding: "0.75rem 0.9rem",
  borderBottom: `1px solid ${tokens.border}`,
});

const searchInputStyles = css({
  flex: "1 1 200px",
  padding: "0.5rem 0.75rem",
  borderRadius: tokens.control.radius,
  border: `1px solid ${tokens.border}`,
  background: "rgb(0 0 0 / 0.16)",
  color: tokens.ink,
  fontSize: "0.92rem",
  outline: "none",
  "&::placeholder": {
    color: "rgb(255 255 255 / 0.62)",
  },
});

const pillStyles = css({
  padding: "0.28rem 0.6rem",
  borderRadius: "999px",
  border: `1px solid ${tokens.border}`,
  background: tokens.elevated,
  color: tokens.ink,
  fontSize: "0.76rem",
  fontWeight: 700,
  cursor: "pointer",
});

const pillActiveStyles = css({
  background: tokens.accent,
  color: "#0f172a",
  borderColor: tokens.accent,
});

const faGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fill, minmax(68px, 1fr))",
  gap: "0.45rem",
  padding: "0.8rem",
  maxHeight: "26rem",
  overflowY: "auto",
});

const tileStyles = css({
  position: "relative",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  justifyContent: "center",
  gap: "0.2rem",
  padding: "0.35rem 0.2rem",
  borderRadius: tokens.control.radius,
  border: `2px solid ${tokens.border}`,
  background: tokens.elevated,
  color: tokens.ink,
  cursor: "pointer",
  transition:
    "transform 140ms ease, border-color 140ms ease, box-shadow 140ms ease, background-color 140ms ease",
  "&:hover": {
    transform: "translateY(-2px)",
    borderColor: "rgb(255 255 255 / 0.6)",
    background: "rgb(255 255 255 / 0.14)",
  },
});

const tileSelectedStyles = css({
  borderColor: "#38bdf8",
  background: "rgba(56, 189, 248, 0.2)",
  boxShadow: "0 0 0 2px rgba(56, 189, 248, 0.45)",
});

const tileNameStyles = css({
  fontSize: "0.66rem",
  fontWeight: 700,
  maxWidth: "100%",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  opacity: 0.92,
});

const presenceTagStyles = css({
  position: "absolute",
  top: "-7px",
  right: "-5px",
  background: "#facc15",
  color: "#111827",
  borderRadius: "4px",
  fontSize: "0.6rem",
  fontWeight: 800,
  padding: "0.05rem 0.3rem",
  maxWidth: "66px",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const preMoveBadgeStyles = css({
  position: "absolute",
  top: "-7px",
  right: "-5px",
  background: "#0284c7",
  color: "#fff",
  borderRadius: "999px",
  fontSize: "0.6rem",
  fontWeight: 800,
  padding: "0.06rem 0.32rem",
  lineHeight: 1.2,
});

const preMoveActionBtnStyles = css({
  width: "100%",
  padding: "0.52rem 0.85rem",
  borderRadius: "8px",
  border: "1px solid rgba(56, 189, 248, 0.55)",
  background: "rgba(2, 132, 199, 0.25)",
  color: "#e0f2fe",
  fontWeight: 700,
  fontSize: "0.84rem",
  cursor: "pointer",
});

const inspectorStyles = css({
  padding: "0.9rem",
  display: "flex",
  flexDirection: "column",
  gap: "0.7rem",
  height: "26.5rem",
  overflowY: "auto",
  boxSizing: "border-box",
});

const draftBtnStyles = css({
  width: "100%",
  padding: "0.65rem 1rem",
  borderRadius: "8px",
  border: "none",
  background: "#22c55e",
  color: "#052e16",
  fontWeight: 800,
  fontSize: "0.95rem",
  cursor: "pointer",
  "&:disabled": {
    background: "rgba(255, 255, 255, 0.16)",
    color: "rgba(255, 255, 255, 0.55)",
    cursor: "not-allowed",
  },
});

const inspectorBodyStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.7rem",
  animation: "sluggersFadeIn 150ms ease-out",
});

function withViewTransition(run: () => void): void {
  if (
    typeof document !== "undefined" &&
    "startViewTransition" in document &&
    typeof window !== "undefined" &&
    !window.matchMedia("(prefers-reduced-motion: reduce)").matches
  ) {
    (
      document as Document & {
        startViewTransition: (cb: () => void) => unknown;
      }
    ).startViewTransition(run);
    return;
  }
  run();
}

const CLASS_FILTERS = [
  ["all", "All"],
  ["captains", "Captains"],
  ["power", "Power"],
  ["speed", "Speed"],
  ["technique", "Technique"],
  ["balanced", "Balanced"],
] as const;

export interface SluggersDraftRoomProps {
  readonly initial: SluggersDraftState;
}

export const SluggersDraftRoom = clientEntry(
  "/assets/sluggers-client.js#SluggersDraftRoom",
  function SluggersDraftRoom(handle: Handle<SluggersDraftRoomProps>) {
    let state: SluggersDraftState = handle.props.initial;
    let searchQuery = "";
    let classFilter: (typeof CLASS_FILTERS)[number][0] = "all";
    let selectedId: number | null = null;
    let hoveredId: number | null = null;
    let luckySelected = false;
    let busy = false;
    let statusMsg = "";
    let statusTone: "ok" | "error" = "ok";
    const clockOffset = Date.now() - state.serverNow;
    let presenceTimer: ReturnType<typeof setTimeout> | null = null;
    let connected = false;

    function isMyTurn(): boolean {
      return (
        state.actorUserId !== null &&
        state.season.current_drafting_user_id === state.actorUserId
      );
    }

    function canPickNow(): boolean {
      return (
        state.season.state === "drafting" &&
        (isMyTurn() || state.isCommissioner)
      );
    }

    function computeRemainingSec(): number {
      const dur = state.season.draft_timer_duration || 120;
      if (!state.season.draft_timer_started_at) return dur;
      const startMs = Date.parse(state.season.draft_timer_started_at);
      const refMs = state.season.draft_timer_paused_at
        ? Date.parse(state.season.draft_timer_paused_at)
        : Date.now() - clockOffset;
      const elapsed = Math.max(0, Math.floor((refMs - startMs) / 1000));
      return Math.max(0, dur - elapsed);
    }

    function showStatus(msg: string, tone: "ok" | "error"): void {
      statusMsg = msg;
      statusTone = tone;
      handle.update();
      setTimeout(() => {
        if (statusMsg === msg) {
          statusMsg = "";
          handle.update();
        }
      }, 3500);
    }

    function sendPresence(
      kind: "hover" | "select",
      playerId: number | null,
    ): void {
      if (state.actorUserId === null || typeof fetch === "undefined") return;
      if (presenceTimer) clearTimeout(presenceTimer);
      presenceTimer = setTimeout(
        () => {
          fetch(`${state.basePath}/draft/presence`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ kind, player_id: playerId }),
          }).catch(() => {});
        },
        kind === "hover" && playerId !== null ? 90 : 0,
      );
    }

    async function refreshState(): Promise<void> {
      try {
        const res = await fetch(`${state.basePath}/draft/state`, {
          headers: { Accept: "application/json" },
        });
        if (!res.ok) return;
        const next = (await res.json()) as SluggersDraftState;
        if (!next?.season) return;
        const picksChanged = state.picks.length !== next.picks.length;
        const apply = () => {
          state = next;
          if (picksChanged) {
            if (
              selectedId !== null &&
              !state.players.some(
                (p) => p.id === selectedId && p.team_id === null,
              )
            ) {
              selectedId = null;
            }
            if (
              hoveredId !== null &&
              !state.players.some(
                (p) => p.id === hoveredId && p.team_id === null,
              )
            ) {
              hoveredId = null;
            }
            luckySelected = false;
          }
          handle.update();
        };
        if (picksChanged) withViewTransition(apply);
        else apply();
      } catch {}
    }

    async function draftPlayer(playerId: number): Promise<void> {
      if (busy) return;
      busy = true;
      handle.update();
      try {
        const res = await fetch(`${state.basePath}/draft/pick`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            season_id: state.season.id,
            player_id: playerId,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          pick_number?: number;
        };
        if (!res.ok) {
          showStatus(data.error ?? "Draft pick failed", "error");
        } else {
          selectedId = null;
          luckySelected = false;
          showStatus(`Pick #${data.pick_number ?? ""} recorded!`, "ok");
          await refreshState();
        }
      } finally {
        busy = false;
        handle.update();
      }
    }

    async function undoPick(): Promise<void> {
      if (busy) return;
      busy = true;
      handle.update();
      try {
        const res = await fetch(`${state.basePath}/draft/undo`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ season_id: state.season.id }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          undone_pick_number?: number;
        };
        if (!res.ok) showStatus(data.error ?? "Undo failed", "error");
        else {
          showStatus(`Undid pick #${data.undone_pick_number ?? ""}`, "ok");
          await refreshState();
        }
      } finally {
        busy = false;
        handle.update();
      }
    }

    async function timerAction(
      action: "pause" | "resume" | "reset",
    ): Promise<void> {
      await fetch(`${state.basePath}/draft/timer`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ season_id: state.season.id, action }),
      }).catch(() => {});
      await refreshState();
    }

    async function toggleStar(playerId: number): Promise<void> {
      await fetch(`${state.basePath}/draft/star`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
        },
        body: JSON.stringify({ player_id: playerId }),
      }).catch(() => {});
      await refreshState();
    }

    async function savePreMoves(nextIds: readonly number[]): Promise<void> {
      const prev = state.myPreMoves;
      withViewTransition(() => {
        state = { ...state, myPreMoves: nextIds };
        handle.update();
      });
      try {
        const res = await fetch(`${state.basePath}/draft/pre-moves`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            season_id: state.season.id,
            player_ids: [...nextIds],
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          pre_moves?: number[];
          error?: string;
        };
        if (!res.ok) {
          state = { ...state, myPreMoves: prev };
          showStatus(data.error ?? "Could not update pre-moves", "error");
        } else if (Array.isArray(data.pre_moves)) {
          state = { ...state, myPreMoves: data.pre_moves };
          handle.update();
        }
      } catch {
        state = { ...state, myPreMoves: prev };
        handle.update();
      }
    }

    // Start live timer tick + SSE stream once in the browser
    if (typeof window !== "undefined" && !connected) {
      connected = true;
      const tickId = window.setInterval(() => handle.update(), 1000);
      const pollId = window.setInterval(() => void refreshState(), 4000);
      let es: EventSource | null = null;
      try {
        es = new EventSource(`${state.basePath}/draft/stream`);
        es.addEventListener("draft-update", () => void refreshState());
        es.addEventListener("timer-update", () => void refreshState());
        es.addEventListener("presence", (ev) => {
          try {
            const p = JSON.parse(
              (ev as MessageEvent).data,
            ) as UserDraftPresence[];
            if (Array.isArray(p)) {
              state = { ...state, presence: p };
              handle.update();
            }
          } catch {}
        });
      } catch {}
      handle.signal.addEventListener("abort", () => {
        window.clearInterval(tickId);
        window.clearInterval(pollId);
        es?.close();
      });
    }

    return () => {
      const freeAgents = state.players.filter((p) => p.team_id === null);
      const q = searchQuery.trim().toLowerCase();
      const filtered = freeAgents.filter((p) => {
        const st = p.stats_character
          ? state.statsByChar[p.stats_character]
          : null;
        if (classFilter === "captains" && (!st || st.captain !== 1))
          return false;
        if (classFilter !== "all" && classFilter !== "captains") {
          if (!st || st.character_class.toLowerCase() !== classFilter)
            return false;
        }
        if (!q) return true;
        return (
          p.name.toLowerCase().includes(q) ||
          (p.stats_character?.toLowerCase().includes(q) ?? false) ||
          (st?.character_class.toLowerCase().includes(q) ?? false) ||
          (st?.ability.toLowerCase().includes(q) ?? false)
        );
      });

      const onClockUser = state.users.find(
        (u) => u.id === state.season.current_drafting_user_id,
      );
      const activePid = selectedId ?? hoveredId;
      const inspected = activePid
        ? (state.players.find((p) => p.id === activePid) ?? null)
        : null;
      const inspectedStats = inspected?.stats_character
        ? (state.statsByChar[inspected.stats_character] ?? null)
        : null;
      const myTeam =
        state.teams.find((t) => t.user_id === state.actorUserId) ??
        state.teams.find(
          (t) => t.user_id === state.season.current_drafting_user_id,
        ) ??
        null;
      const willBeCaptain =
        Boolean(myTeam && myTeam.captain_id === null) &&
        inspectedStats?.captain === 1;
      const chem =
        myTeam && inspected
          ? computeChemistryWithTeam(
              inspected.stats_character,
              state.players.filter((p) => p.team_id === myTeam.id),
              state.chemistry,
            )
          : { positive: [], negative: [] };
      const queue = computeSnakeQueue(
        state.draftOrder,
        state.picks.length,
        state.season.current_drafting_user_id,
      );

      return (
        <div mix={roomGridStyles}>
          <div mix={colStyles}>
            <div mix={cardStyles}>
              <div mix={cardHeadStyles}>
                <span>Character Select</span>
                <span style="opacity:0.8">
                  {filtered.length} / {freeAgents.length}
                </span>
              </div>
              <div mix={searchBarStyles}>
                <input
                  type="search"
                  value={searchQuery}
                  placeholder="Search players by name, class, or ability..."
                  mix={[
                    searchInputStyles,
                    on("input", (e) => {
                      searchQuery = (e.target as HTMLInputElement).value;
                      handle.update();
                    }),
                  ]}
                />
                <div style="display:flex;flex-wrap:wrap;gap:0.35rem">
                  {CLASS_FILTERS.map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      mix={[
                        classFilter === key
                          ? [pillStyles, pillActiveStyles]
                          : pillStyles,
                        on("click", () => {
                          withViewTransition(() => {
                            classFilter = key;
                            handle.update();
                          });
                        }),
                      ]}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div
                mix={[
                  faGridStyles,
                  on("mouseleave", () => {
                    if (hoveredId !== null) {
                      hoveredId = null;
                      sendPresence("hover", null);
                      handle.update();
                    }
                  }),
                ]}
              >
                <button
                  type="button"
                  title="Draft a random available player"
                  mix={[
                    luckySelected
                      ? [tileStyles, tileSelectedStyles]
                      : tileStyles,
                    on("click", () => {
                      luckySelected = !luckySelected;
                      selectedId = null;
                      sendPresence("select", null);
                      handle.update();
                    }),
                  ]}
                >
                  <PlayerAvatar size="lg" isQuestionMark />
                  <span mix={tileNameStyles}>Lucky</span>
                </button>

                {filtered.map((p) => {
                  const st = p.stats_character
                    ? state.statsByChar[p.stats_character]
                    : null;
                  const isSel = !luckySelected && selectedId === p.id;
                  const preMoveIdx = state.myPreMoves.indexOf(p.id);
                  const othersHere = state.presence.filter(
                    (u) =>
                      u.userId !== state.actorUserId &&
                      (u.selectPlayerId === p.id || u.hoverPlayerId === p.id),
                  );
                  const primaryOther =
                    othersHere.find(
                      (u) =>
                        u.userId === state.season.current_drafting_user_id &&
                        u.selectPlayerId === p.id,
                    ) ??
                    othersHere.find(
                      (u) => u.userId === state.season.current_drafting_user_id,
                    ) ??
                    othersHere.find((u) => u.selectPlayerId === p.id) ??
                    othersHere[0] ??
                    null;
                  const otherIsActiveDrafter =
                    primaryOther !== null &&
                    primaryOther.userId ===
                      state.season.current_drafting_user_id;
                  const otherIsSelecting =
                    primaryOther !== null &&
                    primaryOther.selectPlayerId === p.id;
                  const otherColor = otherIsActiveDrafter
                    ? "#facc15"
                    : (primaryOther?.color ?? "#a78bfa");
                  const tileInlineStyle = [
                    `view-transition-name:sluggers-p-${p.id}`,
                    !isSel && primaryOther
                      ? `border-color:${otherColor};box-shadow:0 0 0 ${otherIsSelecting ? "2px" : "1px"} ${otherColor}`
                      : "",
                  ]
                    .filter(Boolean)
                    .join(";");
                  return (
                    <button
                      key={p.id}
                      type="button"
                      title={p.name}
                      style={tileInlineStyle}
                      mix={[
                        tileStyles,
                        isSel
                          ? tileSelectedStyles
                          : preMoveIdx >= 0 && !primaryOther
                            ? tileSelectedStyles
                            : undefined,
                        on("mouseenter", () => {
                          if (hoveredId !== p.id) {
                            hoveredId = p.id;
                            sendPresence("hover", p.id);
                            handle.update();
                          }
                        }),
                        on("click", () => {
                          luckySelected = false;
                          selectedId = selectedId === p.id ? null : p.id;
                          sendPresence("select", selectedId);
                          handle.update();
                        }),
                      ]}
                    >
                      {primaryOther ? (
                        <span
                          mix={presenceTagStyles}
                          style={`background:${otherColor};color:${otherIsActiveDrafter ? "#111827" : "#fff"}`}
                        >
                          {primaryOther.userName}
                          {othersHere.length > 1
                            ? ` +${othersHere.length - 1}`
                            : ""}
                        </span>
                      ) : preMoveIdx >= 0 ? (
                        <span mix={preMoveBadgeStyles}>#{preMoveIdx + 1}</span>
                      ) : null}
                      <PlayerAvatar
                        name={p.name}
                        imageUrl={p.image_url}
                        size="lg"
                        isCaptain={st?.captain === 1}
                      />
                      <span mix={tileNameStyles}>{p.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div mix={cardStyles}>
              <div mix={cardHeadStyles}>
                <span>Teams ({state.teams.length})</span>
              </div>
              <TeamDugoutBoard
                basePath={state.basePath}
                teams={state.teams}
                players={state.players}
                starredPlayerIds={state.starredPlayerIds}
                currentDraftingUserId={state.season.current_drafting_user_id}
                actorUserId={state.actorUserId}
                isCommissioner={state.isCommissioner}
                onToggleStar={(pid) => void toggleStar(pid)}
              />
            </div>
          </div>

          <div mix={stickyColStyles}>
            <div mix={cardStyles}>
              <DraftTimer
                remainingSec={computeRemainingSec()}
                isPaused={Boolean(state.season.draft_timer_paused_at)}
                onClockName={onClockUser?.name ?? "Unassigned"}
                isCommissioner={state.isCommissioner}
                onAction={(action) => void timerAction(action)}
              />

              <div mix={inspectorStyles}>
                {statusMsg ? (
                  <div
                    style={`padding:0.45rem 0.65rem;border-radius:7px;font-size:0.8rem;font-weight:700;background:${
                      statusTone === "error"
                        ? "rgba(239,68,68,0.22);color:#fecaca"
                        : "rgba(34,197,94,0.22);color:#bbf7d0"
                    }`}
                  >
                    {statusMsg}
                  </div>
                ) : null}

                {luckySelected ? (
                  <div key="lucky" mix={inspectorBodyStyles}>
                    <div style="display:flex;align-items:center;gap:0.8rem">
                      <PlayerAvatar size="xl" isQuestionMark />
                      <div>
                        <div style="font-size:1.1rem;font-weight:900">
                          I'm Feeling Lucky
                        </div>
                        <div style="font-size:0.8rem;opacity:0.78">
                          Draft a random available player ({freeAgents.length}{" "}
                          left)
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={
                        !canPickNow() || freeAgents.length === 0 || busy
                      }
                      mix={[
                        draftBtnStyles,
                        on("click", () => {
                          if (freeAgents.length === 0) return;
                          const pick =
                            freeAgents[
                              Math.floor(Math.random() * freeAgents.length)
                            ]!;
                          void draftPlayer(pick.id);
                        }),
                      ]}
                    >
                      {busy
                        ? "Drafting..."
                        : canPickNow()
                          ? "Draft Random Player"
                          : "Waiting for your turn"}
                    </button>
                  </div>
                ) : inspected ? (
                  <div key="player" mix={inspectorBodyStyles}>
                    <div style="display:flex;align-items:center;gap:0.8rem">
                      <PlayerAvatar
                        name={inspected.name}
                        imageUrl={inspected.image_url}
                        size="xl"
                        isCaptain={inspectedStats?.captain === 1}
                        animateImage
                      />
                      <div style="min-width:0;flex:1">
                        <div style="font-size:1.1rem;font-weight:900;line-height:1.15">
                          {inspected.name}
                        </div>
                        <div style="font-size:0.78rem;opacity:0.85;margin-top:0.2rem">
                          {inspectedStats
                            ? `${inspectedStats.character_class}${inspectedStats.captain === 1 ? " / Captain" : ""} / ${inspectedStats.ability || "No ability"}`
                            : "Custom / No stat card"}
                        </div>
                        {inspectedStats ? (
                          <div style="font-size:0.72rem;opacity:0.72;margin-top:0.15rem">
                            Throws {inspectedStats.throwing_arm}, Bats{" "}
                            {inspectedStats.batting_stance},{" "}
                            {inspectedStats.hitting_trajectory}
                          </div>
                        ) : null}
                      </div>
                    </div>

                    {selectedId === inspected.id &&
                    inspected.team_id === null ? (
                      <div style="display:flex;flex-direction:column;gap:0.45rem">
                        {canPickNow() ? (
                          <button
                            type="button"
                            disabled={busy}
                            mix={[
                              draftBtnStyles,
                              on("click", () => void draftPlayer(inspected.id)),
                            ]}
                          >
                            {busy
                              ? "Drafting..."
                              : willBeCaptain
                                ? `Draft ${inspected.name} as Captain`
                                : `Draft ${inspected.name}`}
                          </button>
                        ) : null}
                        {state.actorUserId !== null
                          ? (() => {
                              const qIdx = state.myPreMoves.indexOf(
                                inspected.id,
                              );
                              return (
                                <button
                                  type="button"
                                  mix={[
                                    preMoveActionBtnStyles,
                                    on("click", () => {
                                      const next =
                                        qIdx >= 0
                                          ? state.myPreMoves.filter(
                                              (id) => id !== inspected.id,
                                            )
                                          : [...state.myPreMoves, inspected.id];
                                      void savePreMoves(next);
                                    }),
                                  ]}
                                >
                                  {qIdx >= 0
                                    ? `Remove Pre-Move #${qIdx + 1}`
                                    : `Queue Pre-Move #${state.myPreMoves.length + 1}`}
                                </button>
                              );
                            })()
                          : null}
                      </div>
                    ) : null}

                    {inspectedStats ? (
                      <>
                        <CharacterCssBars stats={inspectedStats} />
                        <CharacterMiniStats stats={inspectedStats} />
                      </>
                    ) : null}

                    {myTeam ? (
                      <ChemistryPills
                        teamName={myTeam.name}
                        positive={chem.positive}
                        negative={chem.negative}
                      />
                    ) : null}
                  </div>
                ) : null}
              </div>
            </div>

            {state.actorUserId !== null ? (
              <div mix={cardStyles}>
                <div mix={cardHeadStyles}>
                  <span>Your Pre-Moves ({state.myPreMoves.length})</span>
                  {state.myPreMoves.length > 0 ? (
                    <button
                      type="button"
                      mix={[
                        pillStyles,
                        on("click", () => void savePreMoves([])),
                      ]}
                    >
                      Clear
                    </button>
                  ) : (
                    <span style="font-size:0.7rem;opacity:0.65">Private</span>
                  )}
                </div>
                <PreMoveQueuePanel
                  preMoves={state.myPreMoves}
                  players={state.players}
                  onReorder={(next) => void savePreMoves(next)}
                />
              </div>
            ) : null}

            <div mix={cardStyles}>
              <div mix={cardHeadStyles}>
                <span>Draft Order</span>
                {state.isCommissioner ? (
                  <button
                    type="button"
                    mix={[pillStyles, on("click", () => void undoPick())]}
                  >
                    Undo Last Pick
                  </button>
                ) : null}
              </div>
              <DraftTurnQueue queue={queue} />
            </div>

            <div mix={cardStyles}>
              <div mix={cardHeadStyles}>
                <span>Draft Picks</span>
                <span>{state.picks.length} picks</span>
              </div>
              <DraftPickFeed
                picks={state.picks}
                players={state.players}
                teams={state.teams}
              />
            </div>
          </div>
        </div>
      );
    };
  },
);
