import { tokens } from "@harrhy/ui/theme";
import { css, on, type Handle } from "remix/component";
import { PlayerAvatar } from "./player-avatar.tsx";
import type {
  DraftOrderEntry,
  DraftPickItem,
  DraftPlayer,
  DraftTeam,
} from "./types.ts";

const teamsListStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.55rem",
  padding: "0.8rem",
});

const teamRowStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.65rem",
  padding: "0.55rem 0.7rem",
  borderRadius: tokens.control.radius,
  background: tokens.elevated,
  border: `1px solid ${tokens.border}`,
  flexWrap: "wrap",
});

const teamRowOnClockStyles = css({
  borderColor: tokens.accent,
  boxShadow: `0 0 0 1px ${tokens.accent}`,
});

const teamMetaStyles = css({
  width: "9.5rem",
  flexShrink: 0,
  display: "flex",
  flexDirection: "column",
  gap: "0.1rem",
});

const slotsWrapStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "0.35rem",
  flex: 1,
  minWidth: 0,
});

const slotStyles = css({
  width: "44px",
  height: "44px",
  borderRadius: tokens.control.radius,
  border: `1px solid ${tokens.border}`,
  background: tokens.surface,
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  padding: 0,
  color: tokens.ink,
  textDecoration: "none",
});

const emptySlotStyles = css({
  borderStyle: "dashed",
  opacity: 0.35,
});

const queueStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.35rem",
  padding: "0.7rem",
  maxHeight: "14rem",
  overflowY: "auto",
});

const queueItemStyles = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  padding: "0.4rem 0.65rem",
  borderRadius: tokens.control.radius,
  fontSize: "0.82rem",
  background: tokens.elevated,
  border: `1px solid ${tokens.border}`,
});

const queueCurrentStyles = css({
  background: tokens.elevated,
  borderColor: tokens.accent,
  boxShadow: `0 0 0 1px ${tokens.accent}`,
  fontWeight: 800,
  fontSize: "0.9rem",
});

const feedStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.35rem",
  padding: "0.7rem",
  maxHeight: "15rem",
  overflowY: "auto",
  fontSize: "0.8rem",
});

const feedRowStyles = css({
  display: "flex",
  alignItems: "center",
  gap: "0.45rem",
  padding: "0.3rem 0.45rem",
  borderRadius: tokens.control.radius,
  background: tokens.elevated,
});

export function TeamDugoutBoard(
  handle: Handle<{
    readonly basePath: string;
    readonly teams: readonly DraftTeam[];
    readonly players: readonly DraftPlayer[];
    readonly starredPlayerIds: readonly number[];
    readonly currentDraftingUserId: number | null;
    readonly actorUserId: number | null;
    readonly isCommissioner: boolean;
    readonly onToggleStar: (playerId: number) => void;
  }>,
) {
  return () => {
    const {
      basePath,
      teams,
      players,
      starredPlayerIds,
      currentDraftingUserId,
      actorUserId,
      isCommissioner,
      onToggleStar,
    } = handle.props;
    const starred = new Set(starredPlayerIds);

    return (
      <div mix={teamsListStyles}>
        {teams.map((t) => {
          const roster = players.filter((p) => p.team_id === t.id);
          const onClock = t.user_id === currentDraftingUserId;
          const canStar =
            isCommissioner ||
            (actorUserId !== null && t.user_id === actorUserId);
          const slotCount = Math.max(12, roster.length);

          return (
            <div
              key={t.id}
              mix={
                onClock ? [teamRowStyles, teamRowOnClockStyles] : teamRowStyles
              }
            >
              <div mix={teamMetaStyles}>
                <a
                  href={`${basePath}/teams/${t.id}`}
                  style="display:inline-flex;align-items:center;gap:0.4rem;color:#fff;font-weight:800;font-size:0.86rem;text-decoration:none"
                >
                  {t.color ? (
                    <span
                      style={`width:9px;height:9px;border-radius:999px;background:${t.color};flex-shrink:0`}
                    />
                  ) : null}
                  <span>{t.name}</span>
                </a>
                <span style="font-size:0.72rem;opacity:0.72">
                  {roster.length} drafted{onClock ? " (On Clock)" : ""}
                </span>
              </div>
              <div mix={slotsWrapStyles}>
                {Array.from({ length: slotCount }, (_, idx) => {
                  const p = roster[idx];
                  if (!p) {
                    return (
                      <div
                        key={`empty-${idx}`}
                        mix={[slotStyles, emptySlotStyles]}
                      />
                    );
                  }
                  const isStar = starred.has(p.id);
                  const isCap = t.captain_id === p.id;
                  if (canStar) {
                    return (
                      <button
                        key={p.id}
                        type="button"
                        title={`${p.name} (click to toggle star)`}
                        mix={[
                          slotStyles,
                          on("click", () => onToggleStar(p.id)),
                        ]}
                        style={`cursor:pointer;view-transition-name:sluggers-p-${p.id}`}
                      >
                        <PlayerAvatar
                          name={p.name}
                          imageUrl={p.image_url}
                          size="md"
                          isCaptain={isCap}
                          isStarred={isStar}
                        />
                      </button>
                    );
                  }
                  return (
                    <a
                      key={p.id}
                      href={`${basePath}/players/${p.id}`}
                      title={p.name}
                      mix={slotStyles}
                      style={`view-transition-name:sluggers-p-${p.id}`}
                    >
                      <PlayerAvatar
                        name={p.name}
                        imageUrl={p.image_url}
                        size="md"
                        isCaptain={isCap}
                        isStarred={isStar}
                      />
                    </a>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  };
}

export function DraftTurnQueue(
  handle: Handle<{
    readonly queue: ReadonlyArray<
      DraftOrderEntry & {
        readonly pickNumber: number;
        readonly isCurrent: boolean;
      }
    >;
  }>,
) {
  return () => {
    const { queue } = handle.props;
    return (
      <div mix={queueStyles}>
        {queue.length === 0 ? (
          <div style="opacity:0.55;font-size:0.8rem">No draft order</div>
        ) : (
          queue.map((item) => (
            <div
              key={`${item.user_id}-${item.pickNumber}`}
              mix={
                item.isCurrent
                  ? [queueItemStyles, queueCurrentStyles]
                  : queueItemStyles
              }
            >
              <span>
                {item.isCurrent ? "Drafting: " : "Up next: "}
                {item.user_name}
              </span>
              <span style="opacity:0.7;font-size:0.74rem">
                #{item.pickNumber}
              </span>
            </div>
          ))
        )}
      </div>
    );
  };
}

export function DraftPickFeed(
  handle: Handle<{
    readonly picks: readonly DraftPickItem[];
    readonly players: readonly DraftPlayer[];
    readonly teams: readonly DraftTeam[];
  }>,
) {
  return () => {
    const { picks, players, teams } = handle.props;
    const playerById = new Map(players.map((p) => [p.id, p]));
    const teamById = new Map(teams.map((t) => [t.id, t]));

    return (
      <div mix={feedStyles}>
        {picks.length === 0 ? (
          <div style="opacity:0.55;font-size:0.8rem">No picks</div>
        ) : (
          picks.slice(0, 50).map((pk) => {
            const p = playerById.get(pk.player_id);
            const t = teamById.get(pk.team_id);
            return (
              <div key={pk.id} mix={feedRowStyles}>
                <strong style="min-width:2rem;color:#facc15">
                  #{pk.pick_number}
                </strong>
                {p ? (
                  <PlayerAvatar
                    name={p.name}
                    imageUrl={p.image_url}
                    size="sm"
                  />
                ) : null}
                <span style="font-weight:700">
                  {p?.name ?? `#${pk.player_id}`}
                </span>
                <span style="opacity:0.65">→</span>
                <span style="opacity:0.9">{t?.name ?? `#${pk.team_id}`}</span>
              </div>
            );
          })
        )}
      </div>
    );
  };
}

const preMoveBtnStyles = css({
  padding: "0.15rem 0.42rem",
  borderRadius: "5px",
  border: "1px solid rgba(255, 255, 255, 0.2)",
  background: "rgba(255, 255, 255, 0.08)",
  color: "#f8fafc",
  fontSize: "0.7rem",
  fontWeight: 700,
  cursor: "pointer",
  "&:disabled": {
    opacity: 0.35,
    cursor: "not-allowed",
  },
});

export function PreMoveQueuePanel(
  handle: Handle<{
    readonly preMoves: readonly number[];
    readonly players: readonly DraftPlayer[];
    readonly onReorder: (nextIds: readonly number[]) => void;
  }>,
) {
  return () => {
    const { preMoves, players, onReorder } = handle.props;
    const playerById = new Map(players.map((p) => [p.id, p]));

    const move = (idx: number, delta: -1 | 1) => {
      const target = idx + delta;
      if (target < 0 || target >= preMoves.length) return;
      const next = [...preMoves];
      const [item] = next.splice(idx, 1);
      next.splice(target, 0, item!);
      onReorder(next);
    };

    const remove = (pid: number) => {
      onReorder(preMoves.filter((id) => id !== pid));
    };

    return (
      <div mix={queueStyles}>
        {preMoves.length === 0 ? (
          <div style="opacity:0.55;font-size:0.8rem">Empty</div>
        ) : (
          preMoves.map((pid, idx) => {
            const p = playerById.get(pid);
            return (
              <div
                key={pid}
                mix={feedRowStyles}
                style={`view-transition-name:sluggers-pm-${pid}`}
              >
                <strong style="min-width:1.6rem;color:#38bdf8">
                  #{idx + 1}
                </strong>
                {p ? (
                  <PlayerAvatar
                    name={p.name}
                    imageUrl={p.image_url}
                    size="sm"
                  />
                ) : null}
                <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:700">
                  {p?.name ?? `#${pid}`}
                </span>
                <button
                  type="button"
                  disabled={idx === 0}
                  title="Move up"
                  mix={[preMoveBtnStyles, on("click", () => move(idx, -1))]}
                >
                  ▲
                </button>
                <button
                  type="button"
                  disabled={idx === preMoves.length - 1}
                  title="Move down"
                  mix={[preMoveBtnStyles, on("click", () => move(idx, 1))]}
                >
                  ▼
                </button>
                <button
                  type="button"
                  title="Remove"
                  mix={[preMoveBtnStyles, on("click", () => remove(pid))]}
                >
                  ✕
                </button>
              </div>
            );
          })
        )}
      </div>
    );
  };
}
