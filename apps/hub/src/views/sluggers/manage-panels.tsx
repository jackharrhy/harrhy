import type { Handle, RemixNode } from "remix/component";
import {
  Badge,
  Button,
  Heading,
  Inline,
  Notice,
  Panel,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableHeader,
  TableRow,
} from "@harrhy/ui/native";
import type { SluggersLeagueArchive } from "../../orbs/sluggers/store.ts";

const FIELDING_POSITIONS = [
  "P",
  "C",
  "1B",
  "2B",
  "3B",
  "SS",
  "LF",
  "CF",
  "RF",
] as const;

const formGridStyle =
  "display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:0.75rem;align-items:end";
const inputStyle =
  "width:100%;padding:0.45rem 0.6rem;border-radius:var(--hui-control-radius,6px);border:1px solid var(--hui-border);background:var(--hui-elevated);color:var(--hui-ink);font-size:0.9rem";
const labelStyle =
  "display:flex;flex-direction:column;gap:0.25rem;font-size:0.8rem;color:rgba(255,255,255,0.86)";
const tabBarStyle = "display:flex;flex-wrap:wrap;gap:0.5rem;margin-bottom:1rem";
const tabLinkStyle = (active: boolean) =>
  `padding:0.45rem 0.85rem;border-radius:8px;text-decoration:none;font-weight:700;font-size:0.85rem;${
    active
      ? "background:var(--hui-accent);color:var(--hui-on-accent,#173866)"
      : "background:var(--hui-elevated);color:var(--hui-ink);border:1px solid var(--hui-border)"
  }`;
const detailsStyle =
  "border:1px solid var(--hui-border);border-radius:var(--hui-control-radius,8px);padding:0.65rem 0.85rem;background:var(--hui-elevated)";
const summaryStyle =
  "cursor:pointer;font-weight:700;font-size:0.9rem;color:#fff;user-select:none";

// ---------------------------------------------------------------------------
// 1. In-Context Team Profile & 9-Slot Lineup Editor (/teams/:id)
// ---------------------------------------------------------------------------

export function SluggersTeamEditPanel(
  handle: Handle<{
    readonly archive: SluggersLeagueArchive;
    readonly teamId: number;
    readonly basePath: string;
    readonly notice?: string | null;
    readonly error?: string | null;
  }>,
) {
  return () => {
    const { archive, teamId, basePath, notice, error } = handle.props;
    const team = archive.teams.find((t) => t.id === teamId);
    if (!team) return null;
    const season = archive.seasons.find((s) => s.id === team.season_id);
    if (season?.state === "finished") return null;

    const roster = archive.players.filter((p) => p.team_id === team.id);
    const lineupByPlayer = new Map(
      archive.teamLineup.map((l) => [l.player_id, l]),
    );

    return (
      <Stack>
        {notice ? <Notice tone="success">{notice}</Notice> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}

        <Panel>
          <Stack>
            <Heading level={2}>Edit Team Profile</Heading>
            <form
              method="post"
              action={`${basePath}/teams/${team.id}/profile`}
              style={formGridStyle}
            >
              <label style={labelStyle}>
                <span>Team Name</span>
                <input
                  type="text"
                  name="name"
                  value={team.name}
                  required
                  style={inputStyle}
                />
              </label>
              <label style={labelStyle}>
                <span>Abbreviation</span>
                <input
                  type="text"
                  name="abbreviation"
                  value={team.abbreviation}
                  maxLength={8}
                  required
                  style={inputStyle}
                />
              </label>
              <label style={labelStyle}>
                <span>Team Color (#RRGGBB)</span>
                <input
                  type="text"
                  name="color"
                  value={team.color ?? "#2563eb"}
                  pattern="^#[0-9a-fA-F]{6}$"
                  style={inputStyle}
                />
              </label>
              <label style={labelStyle}>
                <span>Captain</span>
                <select name="captain_id" style={inputStyle}>
                  <option value="">None</option>
                  {roster.map((p) => (
                    <option
                      key={p.id}
                      value={String(p.id)}
                      selected={team.captain_id === p.id}
                    >
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
              <label style={labelStyle}>
                <span>Looking For</span>
                <input
                  type="text"
                  name="looking_for"
                  value={team.looking_for ?? ""}
                  placeholder="Power bat, closer..."
                  style={inputStyle}
                />
              </label>
              <label style={labelStyle}>
                <span>Willing To Trade</span>
                <input
                  type="text"
                  name="willing_to_trade"
                  value={team.willing_to_trade ?? ""}
                  placeholder="Bench outfielders..."
                  style={inputStyle}
                />
              </label>
              <div>
                <Button type="submit">Save Profile</Button>
              </div>
            </form>
          </Stack>
        </Panel>

        <Panel>
          <Stack>
            <Heading level={2}>Edit Starting Lineup (1-9)</Heading>
            {roster.length === 0 ? (
              <p>No players rostered on this team yet.</p>
            ) : (
              <form
                method="post"
                action={`${basePath}/teams/${team.id}/lineup`}
              >
                <Stack>
                  <TableContainer>
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Player</TableHead>
                          <TableHead>Batting Order</TableHead>
                          <TableHead>Fielding Position</TableHead>
                          <TableHead>Star</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {roster.map((p) => {
                          const slot = lineupByPlayer.get(p.id);
                          return (
                            <TableRow key={p.id}>
                              <TableCell>
                                <strong>{p.name}</strong>
                                <input
                                  type="hidden"
                                  name="player_id"
                                  value={String(p.id)}
                                />
                              </TableCell>
                              <TableCell>
                                <select
                                  name={`batting_order_${p.id}`}
                                  style={inputStyle}
                                >
                                  <option value="">Bench</option>
                                  {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => (
                                    <option
                                      key={n}
                                      value={String(n)}
                                      selected={slot?.batting_order === n}
                                    >
                                      #{n}
                                    </option>
                                  ))}
                                </select>
                              </TableCell>
                              <TableCell>
                                <select
                                  name={`fielding_position_${p.id}`}
                                  style={inputStyle}
                                >
                                  <option value="">Bench</option>
                                  {FIELDING_POSITIONS.map((pos) => (
                                    <option
                                      key={pos}
                                      value={pos}
                                      selected={slot?.fielding_position === pos}
                                    >
                                      {pos}
                                    </option>
                                  ))}
                                </select>
                              </TableCell>
                              <TableCell>
                                <input
                                  type="checkbox"
                                  name={`is_starred_${p.id}`}
                                  value="1"
                                  checked={slot?.is_starred === 1}
                                />
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  </TableContainer>
                  <div>
                    <Button type="submit">Save Lineup</Button>
                  </div>
                </Stack>
              </form>
            )}
          </Stack>
        </Panel>
      </Stack>
    );
  };
}

// ---------------------------------------------------------------------------
// 2. Live Draft Controls (/draft)
// ---------------------------------------------------------------------------

export function SluggersLiveDraftPanel(
  handle: Handle<{
    readonly archive: SluggersLeagueArchive;
    readonly basePath: string;
    readonly actorUserId: number | null;
    readonly isCommissioner: boolean;
    readonly notice?: string | null;
    readonly error?: string | null;
  }>,
) {
  return () => {
    const { archive, basePath, actorUserId, isCommissioner, notice, error } =
      handle.props;
    const season = archive.seasons[0];
    if (!season || season.state !== "drafting") return null;

    const userById = new Map(archive.users.map((u) => [u.id, u]));
    const onClockUser =
      season.current_drafting_user_id !== null
        ? userById.get(season.current_drafting_user_id)
        : null;
    const isMyTurn =
      actorUserId !== null && season.current_drafting_user_id === actorUserId;
    const canPick = isMyTurn || isCommissioner;
    const availablePlayers = archive.players.filter((p) => p.team_id === null);

    return (
      <Stack>
        {notice ? <Notice tone="success">{notice}</Notice> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}

        <Panel>
          <Stack>
            <Inline>
              <Heading level={2}>Live Draft</Heading>
              <Badge>On the clock: {onClockUser?.name ?? "Unassigned"}</Badge>
              {isMyTurn ? <Badge>Your Turn</Badge> : null}
              {isCommissioner ? (
                <form method="post" action={`${basePath}/draft/undo`}>
                  <input
                    type="hidden"
                    name="season_id"
                    value={String(season.id)}
                  />
                  <Button type="submit">Undo Last Pick</Button>
                </form>
              ) : null}
            </Inline>

            {canPick && availablePlayers.length > 0 ? (
              <TableContainer>
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Available Player</TableHead>
                      <TableHead>Character</TableHead>
                      <TableHead>Action</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {availablePlayers.slice(0, 60).map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>
                          <strong>{p.name}</strong>
                        </TableCell>
                        <TableCell>{p.stats_character ?? "-"}</TableCell>
                        <TableCell>
                          <form method="post" action={`${basePath}/draft/pick`}>
                            <input
                              type="hidden"
                              name="season_id"
                              value={String(season.id)}
                            />
                            <input
                              type="hidden"
                              name="player_id"
                              value={String(p.id)}
                            />
                            <Button type="submit">Draft</Button>
                          </form>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </TableContainer>
            ) : (
              <p>
                {availablePlayers.length === 0
                  ? "All players have been drafted."
                  : "Waiting for the active manager to make their pick."}
              </p>
            )}
          </Stack>
        </Panel>
      </Stack>
    );
  };
}

// ---------------------------------------------------------------------------
// 3. Trade Proposal & Pending Trade Response Panel (/trades)
// ---------------------------------------------------------------------------

export function SluggersTradeActionPanel(
  handle: Handle<{
    readonly archive: SluggersLeagueArchive;
    readonly basePath: string;
    readonly actorUserId: number | null;
    readonly isCommissioner: boolean;
    readonly notice?: string | null;
    readonly error?: string | null;
  }>,
) {
  return () => {
    const { archive, basePath, actorUserId, isCommissioner, notice, error } =
      handle.props;
    const season = archive.seasons[0];
    if (!season || season.state !== "playing") return null;

    const myTeams = isCommissioner
      ? archive.teams
      : archive.teams.filter((t) => t.user_id === actorUserId);
    if (myTeams.length === 0) return null;

    const pendingTrades = archive.trades.filter((t) => t.status === "pending");
    const userById = new Map(archive.users.map((u) => [u.id, u]));
    const freeAgents = archive.players.filter((p) => p.team_id === null);

    return (
      <Stack>
        {notice ? <Notice tone="success">{notice}</Notice> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}

        {pendingTrades.length > 0 ? (
          <Panel>
            <Stack>
              <Heading level={2}>
                Pending Trades ({pendingTrades.length})
              </Heading>
              {pendingTrades.map((tr) => {
                const canAcceptOrDeny =
                  isCommissioner ||
                  (actorUserId !== null && tr.to_user_id === actorUserId);
                const canCancel =
                  isCommissioner ||
                  (actorUserId !== null && tr.from_user_id === actorUserId);
                return (
                  <Inline key={tr.id}>
                    <span>
                      Trade #{tr.id}:{" "}
                      {userById.get(tr.from_user_id)?.name ?? tr.from_user_id} →{" "}
                      {tr.to_user_id !== null
                        ? (userById.get(tr.to_user_id)?.name ?? tr.to_user_id)
                        : "Free Agents"}
                    </span>
                    {canAcceptOrDeny ? (
                      <form
                        method="post"
                        action={`${basePath}/trades/${tr.id}/respond`}
                      >
                        <input type="hidden" name="action" value="accept" />
                        <Button type="submit">Accept</Button>
                      </form>
                    ) : null}
                    {canAcceptOrDeny ? (
                      <form
                        method="post"
                        action={`${basePath}/trades/${tr.id}/respond`}
                      >
                        <input type="hidden" name="action" value="deny" />
                        <Button type="submit">Deny</Button>
                      </form>
                    ) : null}
                    {canCancel ? (
                      <form
                        method="post"
                        action={`${basePath}/trades/${tr.id}/respond`}
                      >
                        <input type="hidden" name="action" value="cancel" />
                        <Button type="submit">Cancel</Button>
                      </form>
                    ) : null}
                  </Inline>
                );
              })}
            </Stack>
          </Panel>
        ) : null}

        <Panel>
          <Stack>
            <Heading level={2}>Propose Trade or Free Agent Swap</Heading>
            <form
              method="post"
              action={`${basePath}/trades/propose`}
              style={formGridStyle}
            >
              <input type="hidden" name="season_id" value={String(season.id)} />
              <label style={labelStyle}>
                <span>Your Team</span>
                <select name="from_team_id" required style={inputStyle}>
                  {myTeams.map((t) => (
                    <option key={t.id} value={String(t.id)}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <label style={labelStyle}>
                <span>Partner Team (blank for Free Agent)</span>
                <select name="to_team_id" style={inputStyle}>
                  <option value="">Free Agent Pool</option>
                  {archive.teams.map((t) => (
                    <option key={t.id} value={String(t.id)}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </label>
              <label style={labelStyle}>
                <span>Player You Send / Drop</span>
                <select name="send_player_id" required style={inputStyle}>
                  {archive.players
                    .filter((p) => p.team_id !== null)
                    .map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </label>
              <label style={labelStyle}>
                <span>Player You Receive / Pick Up</span>
                <select name="receive_player_id" required style={inputStyle}>
                  {freeAgents.map((p) => (
                    <option key={p.id} value={String(p.id)}>
                      [FA] {p.name}
                    </option>
                  ))}
                  {archive.players
                    .filter((p) => p.team_id !== null)
                    .map((p) => (
                      <option key={p.id} value={String(p.id)}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </label>
              <label style={labelStyle}>
                <span>Note (optional)</span>
                <input
                  type="text"
                  name="note"
                  placeholder="Trade note"
                  style={inputStyle}
                />
              </label>
              <div>
                <Button type="submit">Submit Trade</Button>
              </div>
            </form>
          </Stack>
        </Panel>
      </Stack>
    );
  };
}

// ---------------------------------------------------------------------------
// 4. Tabbed Commissioner Console (/:league/manage & /:league/s<N>/manage)
// ---------------------------------------------------------------------------

export type SluggersManageTab =
  | "season"
  | "teams"
  | "matches"
  | "characters"
  | "league";

export function SluggersCommissionerConsole(
  handle: Handle<{
    readonly archive: SluggersLeagueArchive;
    readonly basePath: string;
    readonly leagueBasePath: string;
    readonly activeTab: SluggersManageTab;
    readonly notice?: string | null;
    readonly error?: string | null;
    readonly leagueSettingsSlot: RemixNode;
  }>,
) {
  return () => {
    const {
      archive,
      basePath,
      leagueBasePath,
      activeTab,
      notice,
      error,
      leagueSettingsSlot,
    } = handle.props;
    const season = archive.seasons[0] ?? null;
    const actionUrl = `${basePath}/manage/action`;
    const tabBase = `${leagueBasePath}/manage`;
    const teamById = new Map(archive.teams.map((t) => [t.id, t]));

    return (
      <Stack>
        {notice ? <Notice tone="success">{notice}</Notice> : null}
        {error ? <Notice tone="danger">{error}</Notice> : null}

        <div style={tabBarStyle}>
          {(
            [
              ["season", "Season & Draft"],
              ["teams", "Teams & Rosters"],
              ["matches", "Matches & Scores"],
              ["characters", "Characters & Chemistry"],
              ["league", "League & Invites"],
            ] as const
          ).map(([id, label]) => (
            <a
              key={id}
              href={`${tabBase}?tab=${id}`}
              style={tabLinkStyle(activeTab === id)}
            >
              {label}
            </a>
          ))}
        </div>

        {activeTab === "season" ? (
          <Stack>
            <Panel>
              <Stack>
                <Heading level={2}>
                  Season Lifecycle{" "}
                  {season ? `(Season ${season.id}: ${season.state})` : ""}
                </Heading>
                {season ? (
                  <Inline>
                    {(
                      [
                        ["start_draft", "Start Draft"],
                        ["pause_to_preseason", "Back to Pre-Season"],
                        ["start_playing", "Start Playing"],
                        ["finish_season", "Finish Season"],
                        ["reopen_playing", "Reopen Playing"],
                      ] as const
                    ).map(([ev, label]) => (
                      <form key={ev} method="post" action={actionUrl}>
                        <input
                          type="hidden"
                          name="op"
                          value="transitionSeasonState"
                        />
                        <input
                          type="hidden"
                          name="season_id"
                          value={String(season.id)}
                        />
                        <input type="hidden" name="event" value={ev} />
                        <Button type="submit">{label}</Button>
                      </form>
                    ))}
                  </Inline>
                ) : null}
                <form method="post" action={actionUrl} style={formGridStyle}>
                  <input type="hidden" name="op" value="createSeason" />
                  <label style={labelStyle}>
                    <span>Draft Timer (seconds)</span>
                    <input
                      type="number"
                      name="draft_timer_duration"
                      value="120"
                      style={inputStyle}
                    />
                  </label>
                  <label style={labelStyle}>
                    <span>Clone Players & Managers From Season</span>
                    <select name="clone_from_season_id" style={inputStyle}>
                      <option value="">Start Empty</option>
                      {archive.seasons.map((s) => (
                        <option key={s.id} value={String(s.id)}>
                          Season {s.id}
                        </option>
                      ))}
                    </select>
                  </label>
                  <div>
                    <Button type="submit">Create New Season</Button>
                  </div>
                </form>
              </Stack>
            </Panel>

            {season ? (
              <Panel>
                <Stack>
                  <Heading level={2}>
                    Draft Turn Order (Season {season.id})
                  </Heading>
                  <form method="post" action={actionUrl}>
                    <Stack>
                      <input type="hidden" name="op" value="setDraftOrder" />
                      <input
                        type="hidden"
                        name="season_id"
                        value={String(season.id)}
                      />
                      <div style={formGridStyle}>
                        {archive.users.map((u) => {
                          const existingTurn =
                            archive.usersSeasons.find(
                              (us) =>
                                us.season_id === season.id &&
                                us.user_id === u.id,
                            )?.drafting_turn ?? "";
                          return (
                            <label key={u.id} style={labelStyle}>
                              <span>{u.name} (turn #)</span>
                              <input
                                type="hidden"
                                name="draft_user_id"
                                value={String(u.id)}
                              />
                              <input
                                type="number"
                                name={`draft_turn_${u.id}`}
                                min={1}
                                value={String(existingTurn)}
                                placeholder="Skip"
                                style={inputStyle}
                              />
                            </label>
                          );
                        })}
                      </div>
                      <div>
                        <Button type="submit">Save Draft Order</Button>
                      </div>
                    </Stack>
                  </form>
                </Stack>
              </Panel>
            ) : null}

            {season ? (
              <Panel>
                <Stack>
                  <Heading level={2}>
                    Conferences ({archive.conferences.length})
                  </Heading>
                  {archive.conferences.length > 0 ? (
                    <Stack>
                      {archive.conferences.map((c) => (
                        <Inline key={c.id}>
                          <span>
                            <strong>{c.name}</strong>{" "}
                            {c.color ? `(${c.color})` : ""}
                          </span>
                          <form method="post" action={actionUrl}>
                            <input
                              type="hidden"
                              name="op"
                              value="deleteConference"
                            />
                            <input
                              type="hidden"
                              name="id"
                              value={String(c.id)}
                            />
                            <Button type="submit">Delete</Button>
                          </form>
                        </Inline>
                      ))}
                    </Stack>
                  ) : null}
                  <form method="post" action={actionUrl} style={formGridStyle}>
                    <input type="hidden" name="op" value="upsertConference" />
                    <input
                      type="hidden"
                      name="season_id"
                      value={String(season.id)}
                    />
                    <label style={labelStyle}>
                      <span>Conference Name</span>
                      <input
                        type="text"
                        name="name"
                        required
                        placeholder="Mushroom Conference"
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Color (#RRGGBB)</span>
                      <input
                        type="text"
                        name="color"
                        placeholder="#e11d48"
                        style={inputStyle}
                      />
                    </label>
                    <div>
                      <Button type="submit">Save Conference</Button>
                    </div>
                  </form>
                </Stack>
              </Panel>
            ) : null}
          </Stack>
        ) : null}

        {activeTab === "teams" ? (
          <Stack>
            <Panel>
              <Stack>
                <Heading level={2}>Add / Link League Manager</Heading>
                <form method="post" action={actionUrl} style={formGridStyle}>
                  <input type="hidden" name="op" value="upsertLeagueUser" />
                  <label style={labelStyle}>
                    <span>Display Name</span>
                    <input
                      type="text"
                      name="name"
                      required
                      placeholder="Jack"
                      style={inputStyle}
                    />
                  </label>
                  <label style={labelStyle}>
                    <span>Role</span>
                    <select name="role" style={inputStyle}>
                      <option value="manager">Manager</option>
                      <option value="commissioner">Commissioner</option>
                      <option value="viewer">Viewer</option>
                    </select>
                  </label>
                  <label style={labelStyle}>
                    <span>ATProto DID (optional)</span>
                    <input
                      type="text"
                      name="did"
                      placeholder="did:plc:..."
                      style={inputStyle}
                    />
                  </label>
                  <div>
                    <Button type="submit">Save Manager</Button>
                  </div>
                </form>
                {archive.users.length > 0 ? (
                  <details style={detailsStyle}>
                    <summary style={summaryStyle}>
                      Edit Existing Managers &amp; Link DIDs (
                      {archive.users.length})
                    </summary>
                    <Stack>
                      {archive.users.map((u) => (
                        <form
                          key={u.id}
                          method="post"
                          action={actionUrl}
                          style={`${formGridStyle};margin-top:0.65rem`}
                        >
                          <input
                            type="hidden"
                            name="op"
                            value="upsertLeagueUser"
                          />
                          <input type="hidden" name="id" value={String(u.id)} />
                          <label style={labelStyle}>
                            <span>Name (#{u.id})</span>
                            <input
                              type="text"
                              name="name"
                              value={u.name}
                              required
                              style={inputStyle}
                            />
                          </label>
                          <label style={labelStyle}>
                            <span>Role</span>
                            <select name="role" style={inputStyle}>
                              {(
                                ["manager", "commissioner", "viewer"] as const
                              ).map((r) => (
                                <option
                                  key={r}
                                  value={r}
                                  selected={
                                    u.role === r ||
                                    (r === "commissioner" &&
                                      u.role === "admin") ||
                                    (r === "manager" && u.role === "user")
                                  }
                                >
                                  {r}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label style={labelStyle}>
                            <span>ATProto DID</span>
                            <input
                              type="text"
                              name="did"
                              value={u.did ?? ""}
                              placeholder="did:plc:..."
                              style={inputStyle}
                            />
                          </label>
                          <div>
                            <Button type="submit">Update</Button>
                          </div>
                        </form>
                      ))}
                    </Stack>
                  </details>
                ) : null}
              </Stack>
            </Panel>

            {season ? (
              <Panel>
                <Stack>
                  <Heading level={2}>Create Team (Season {season.id})</Heading>
                  <form method="post" action={actionUrl} style={formGridStyle}>
                    <input type="hidden" name="op" value="upsertTeam" />
                    <input
                      type="hidden"
                      name="season_id"
                      value={String(season.id)}
                    />
                    <label style={labelStyle}>
                      <span>Team Name</span>
                      <input
                        type="text"
                        name="name"
                        required
                        placeholder="Bowser Monsters"
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Abbreviation</span>
                      <input
                        type="text"
                        name="abbreviation"
                        required
                        maxLength={8}
                        placeholder="BOW"
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Manager</span>
                      <select name="user_id" required style={inputStyle}>
                        {archive.users.map((u) => (
                          <option key={u.id} value={String(u.id)}>
                            {u.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={labelStyle}>
                      <span>Color (#RRGGBB)</span>
                      <input
                        type="text"
                        name="color"
                        value="#2563eb"
                        style={inputStyle}
                      />
                    </label>
                    <div>
                      <Button type="submit">Create Team</Button>
                    </div>
                  </form>
                  {archive.teams.length > 0 ? (
                    <details style={detailsStyle}>
                      <summary style={summaryStyle}>
                        Edit or Delete Existing Teams ({archive.teams.length})
                      </summary>
                      <Stack>
                        {archive.teams.map((t) => (
                          <div
                            key={t.id}
                            style="margin-top:0.65rem;padding-top:0.65rem;border-top:1px solid rgba(255,255,255,0.12)"
                          >
                            <form
                              method="post"
                              action={actionUrl}
                              style={formGridStyle}
                            >
                              <input
                                type="hidden"
                                name="op"
                                value="upsertTeam"
                              />
                              <input
                                type="hidden"
                                name="id"
                                value={String(t.id)}
                              />
                              <input
                                type="hidden"
                                name="season_id"
                                value={String(t.season_id)}
                              />
                              <label style={labelStyle}>
                                <span>Name</span>
                                <input
                                  type="text"
                                  name="name"
                                  value={t.name}
                                  required
                                  style={inputStyle}
                                />
                              </label>
                              <label style={labelStyle}>
                                <span>Abbr</span>
                                <input
                                  type="text"
                                  name="abbreviation"
                                  value={t.abbreviation}
                                  maxLength={8}
                                  required
                                  style={inputStyle}
                                />
                              </label>
                              <label style={labelStyle}>
                                <span>Manager</span>
                                <select name="user_id" style={inputStyle}>
                                  {archive.users.map((u) => (
                                    <option
                                      key={u.id}
                                      value={String(u.id)}
                                      selected={u.id === t.user_id}
                                    >
                                      {u.name}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label style={labelStyle}>
                                <span>Conference</span>
                                <select name="conference_id" style={inputStyle}>
                                  <option value="">None</option>
                                  {archive.conferences.map((c) => (
                                    <option
                                      key={c.id}
                                      value={String(c.id)}
                                      selected={c.id === t.conference_id}
                                    >
                                      {c.name}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <label style={labelStyle}>
                                <span>Color</span>
                                <input
                                  type="text"
                                  name="color"
                                  value={t.color ?? ""}
                                  placeholder="#2563eb"
                                  style={inputStyle}
                                />
                              </label>
                              <Inline>
                                <Button type="submit">Update</Button>
                              </Inline>
                            </form>
                            <form
                              method="post"
                              action={actionUrl}
                              style="margin-top:0.35rem"
                            >
                              <input
                                type="hidden"
                                name="op"
                                value="deleteTeam"
                              />
                              <input
                                type="hidden"
                                name="id"
                                value={String(t.id)}
                              />
                              <Button type="submit">
                                Delete {t.abbreviation}
                              </Button>
                            </form>
                          </div>
                        ))}
                      </Stack>
                    </details>
                  ) : null}
                </Stack>
              </Panel>
            ) : null}

            {season ? (
              <Panel>
                <Stack>
                  <Heading level={2}>Add Player / Custom Mii</Heading>
                  <form method="post" action={actionUrl} style={formGridStyle}>
                    <input type="hidden" name="op" value="upsertPlayer" />
                    <input
                      type="hidden"
                      name="season_id"
                      value={String(season.id)}
                    />
                    <label style={labelStyle}>
                      <span>Player Name</span>
                      <input
                        type="text"
                        name="name"
                        required
                        placeholder="Mario"
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Team (optional)</span>
                      <select name="team_id" style={inputStyle}>
                        <option value="">Free Agent</option>
                        {archive.teams.map((t) => (
                          <option key={t.id} value={String(t.id)}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label style={labelStyle}>
                      <span>Stats Character</span>
                      <input
                        type="text"
                        name="stats_character"
                        placeholder="Mario"
                        style={inputStyle}
                      />
                    </label>
                    <div>
                      <Button type="submit">Save Player</Button>
                    </div>
                  </form>
                  {archive.players.length > 0 ? (
                    <details style={detailsStyle}>
                      <summary style={summaryStyle}>
                        Edit or Reassign Players ({archive.players.length})
                      </summary>
                      <Stack>
                        {archive.players.slice(0, 120).map((p) => (
                          <form
                            key={p.id}
                            method="post"
                            action={actionUrl}
                            style={`${formGridStyle};margin-top:0.55rem`}
                          >
                            <input
                              type="hidden"
                              name="op"
                              value="upsertPlayer"
                            />
                            <input
                              type="hidden"
                              name="id"
                              value={String(p.id)}
                            />
                            <input
                              type="hidden"
                              name="season_id"
                              value={String(p.season_id)}
                            />
                            <label style={labelStyle}>
                              <span>Name (#{p.id})</span>
                              <input
                                type="text"
                                name="name"
                                value={p.name}
                                required
                                style={inputStyle}
                              />
                            </label>
                            <label style={labelStyle}>
                              <span>Team</span>
                              <select name="team_id" style={inputStyle}>
                                <option value="">Free Agent</option>
                                {archive.teams.map((t) => (
                                  <option
                                    key={t.id}
                                    value={String(t.id)}
                                    selected={t.id === p.team_id}
                                  >
                                    {t.name}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label style={labelStyle}>
                              <span>Stats Character</span>
                              <input
                                type="text"
                                name="stats_character"
                                value={p.stats_character ?? ""}
                                style={inputStyle}
                              />
                            </label>
                            <div>
                              <Button type="submit">Update</Button>
                            </div>
                          </form>
                        ))}
                      </Stack>
                    </details>
                  ) : null}
                </Stack>
              </Panel>
            ) : null}
          </Stack>
        ) : null}

        {activeTab === "matches" && season ? (
          <Stack>
            <Panel>
              <Stack>
                <Heading level={2}>Schedule Match</Heading>
                <form method="post" action={actionUrl} style={formGridStyle}>
                  <input type="hidden" name="op" value="upsertMatch" />
                  <input
                    type="hidden"
                    name="season_id"
                    value={String(season.id)}
                  />
                  <label style={labelStyle}>
                    <span>Home Team</span>
                    <select name="team_a_id" required style={inputStyle}>
                      {archive.teams.map((t) => (
                        <option key={t.id} value={String(t.id)}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label style={labelStyle}>
                    <span>Away Team</span>
                    <select name="team_b_id" required style={inputStyle}>
                      {archive.teams.map((t) => (
                        <option key={t.id} value={String(t.id)}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label style={labelStyle}>
                    <span>Match Day (optional)</span>
                    <select name="match_day_id" style={inputStyle}>
                      <option value="">None</option>
                      {archive.matchDays.map((d) => (
                        <option key={d.id} value={String(d.id)}>
                          {d.name ?? `Day #${d.id}`}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label style={labelStyle}>
                    <span>Stadium (optional)</span>
                    <select name="location_id" style={inputStyle}>
                      <option value="">None</option>
                      {archive.matchLocations.map((loc) => (
                        <option key={loc.id} value={String(loc.id)}>
                          {loc.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label style={labelStyle}>
                    <span>Video URL (optional)</span>
                    <input
                      type="url"
                      name="video_url"
                      placeholder="https://youtu.be/..."
                      style={inputStyle}
                    />
                  </label>
                  <div>
                    <Button type="submit">Schedule Match</Button>
                  </div>
                </form>
                <details style={detailsStyle}>
                  <summary style={summaryStyle}>
                    Match Days ({archive.matchDays.length}) &amp; Stadium
                    Locations ({archive.matchLocations.length})
                  </summary>
                  <Stack>
                    <form
                      method="post"
                      action={actionUrl}
                      style={`${formGridStyle};margin-top:0.65rem`}
                    >
                      <input type="hidden" name="op" value="upsertMatchDay" />
                      <input
                        type="hidden"
                        name="season_id"
                        value={String(season.id)}
                      />
                      <label style={labelStyle}>
                        <span>Match Day Name</span>
                        <input
                          type="text"
                          name="name"
                          required
                          placeholder="Week 1"
                          style={inputStyle}
                        />
                      </label>
                      <label style={labelStyle}>
                        <span>Date</span>
                        <input
                          type="text"
                          name="date"
                          placeholder="2026-04-01"
                          style={inputStyle}
                        />
                      </label>
                      <label style={labelStyle}>
                        <span>Order</span>
                        <input
                          type="number"
                          name="order_in_season"
                          placeholder="1"
                          style={inputStyle}
                        />
                      </label>
                      <div>
                        <Button type="submit">Add Match Day</Button>
                      </div>
                    </form>
                    <form
                      method="post"
                      action={actionUrl}
                      style={`${formGridStyle};margin-top:0.5rem`}
                    >
                      <input type="hidden" name="op" value="upsertLocation" />
                      <label style={labelStyle}>
                        <span>Stadium / Location Name</span>
                        <input
                          type="text"
                          name="name"
                          required
                          placeholder="Mario Stadium"
                          style={inputStyle}
                        />
                      </label>
                      <div>
                        <Button type="submit">Add Stadium</Button>
                      </div>
                    </form>
                  </Stack>
                </details>
              </Stack>
            </Panel>

            <Panel>
              <Stack>
                <Heading level={2}>Matches ({archive.matches.length})</Heading>
                <TableContainer>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>#</TableHead>
                        <TableHead>Matchup</TableHead>
                        <TableHead>State</TableHead>
                        <TableHead>Controls</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {archive.matches.slice(0, 40).map((m) => (
                        <TableRow key={m.id}>
                          <TableCell>#{m.id}</TableCell>
                          <TableCell>
                            {teamById.get(m.team_a_id)?.name ?? m.team_a_id} vs{" "}
                            {teamById.get(m.team_b_id)?.name ?? m.team_b_id}
                            {m.team_a_score !== null && m.team_b_score !== null
                              ? ` (${m.team_a_score}-${m.team_b_score})`
                              : ""}
                          </TableCell>
                          <TableCell>
                            <Badge>{m.state}</Badge>
                          </TableCell>
                          <TableCell>
                            <Inline>
                              {m.state === "upcoming" ? (
                                <form method="post" action={actionUrl}>
                                  <input
                                    type="hidden"
                                    name="op"
                                    value="transitionMatchState"
                                  />
                                  <input
                                    type="hidden"
                                    name="match_id"
                                    value={String(m.id)}
                                  />
                                  <input
                                    type="hidden"
                                    name="event"
                                    value="start_match"
                                  />
                                  <Button type="submit">Start</Button>
                                </form>
                              ) : null}
                              {m.state === "live" ? (
                                <Stack>
                                  <Inline>
                                    <form method="post" action={actionUrl}>
                                      <Inline>
                                        <input
                                          type="hidden"
                                          name="op"
                                          value="transitionMatchState"
                                        />
                                        <input
                                          type="hidden"
                                          name="match_id"
                                          value={String(m.id)}
                                        />
                                        <input
                                          type="hidden"
                                          name="event"
                                          value="finish_match"
                                        />
                                        <input
                                          type="number"
                                          name="team_a_score"
                                          min={0}
                                          placeholder="A"
                                          required
                                          style="width:56px;padding:0.25rem;border-radius:4px;background:rgba(10,24,52,0.72);color:#fff;border:1px solid rgba(255,255,255,0.28)"
                                        />
                                        <input
                                          type="number"
                                          name="team_b_score"
                                          min={0}
                                          placeholder="B"
                                          required
                                          style="width:56px;padding:0.25rem;border-radius:4px;background:rgba(10,24,52,0.72);color:#fff;border:1px solid rgba(255,255,255,0.28)"
                                        />
                                        <Button type="submit">Finish</Button>
                                      </Inline>
                                    </form>
                                    <form method="post" action={actionUrl}>
                                      <input
                                        type="hidden"
                                        name="op"
                                        value="transitionMatchState"
                                      />
                                      <input
                                        type="hidden"
                                        name="match_id"
                                        value={String(m.id)}
                                      />
                                      <input
                                        type="hidden"
                                        name="event"
                                        value="revert_upcoming"
                                      />
                                      <input
                                        type="hidden"
                                        name="confirm_discard_stats"
                                        value="1"
                                      />
                                      <Button type="submit">Revert</Button>
                                    </form>
                                  </Inline>
                                  <details style={detailsStyle}>
                                    <summary style={summaryStyle}>
                                      Record Player Box Score
                                    </summary>
                                    <form
                                      method="post"
                                      action={actionUrl}
                                      style={`${formGridStyle};margin-top:0.5rem`}
                                    >
                                      <input
                                        type="hidden"
                                        name="op"
                                        value="recordMatchBoxScore"
                                      />
                                      <input
                                        type="hidden"
                                        name="match_id"
                                        value={String(m.id)}
                                      />
                                      <label style={labelStyle}>
                                        <span>Player</span>
                                        <select
                                          name="player_id"
                                          required
                                          style={inputStyle}
                                        >
                                          {archive.players
                                            .filter(
                                              (p) =>
                                                p.team_id === m.team_a_id ||
                                                p.team_id === m.team_b_id,
                                            )
                                            .map((p) => (
                                              <option
                                                key={p.id}
                                                value={String(p.id)}
                                              >
                                                {p.name} (
                                                {teamById.get(p.team_id!)
                                                  ?.abbreviation ?? ""}
                                                )
                                              </option>
                                            ))}
                                        </select>
                                      </label>
                                      <label style={labelStyle}>
                                        <span>PA</span>
                                        <input
                                          type="number"
                                          name="plate_appearances"
                                          min={0}
                                          style={inputStyle}
                                        />
                                      </label>
                                      <label style={labelStyle}>
                                        <span>H</span>
                                        <input
                                          type="number"
                                          name="hits"
                                          min={0}
                                          style={inputStyle}
                                        />
                                      </label>
                                      <label style={labelStyle}>
                                        <span>HR</span>
                                        <input
                                          type="number"
                                          name="home_runs"
                                          min={0}
                                          style={inputStyle}
                                        />
                                      </label>
                                      <label style={labelStyle}>
                                        <span>RBI</span>
                                        <input
                                          type="number"
                                          name="rbi"
                                          min={0}
                                          style={inputStyle}
                                        />
                                      </label>
                                      <label style={labelStyle}>
                                        <span>IP (whole)</span>
                                        <input
                                          type="number"
                                          name="innings_pitched_whole"
                                          min={0}
                                          style={inputStyle}
                                        />
                                      </label>
                                      <label style={labelStyle}>
                                        <span>K</span>
                                        <input
                                          type="number"
                                          name="strikeouts"
                                          min={0}
                                          style={inputStyle}
                                        />
                                      </label>
                                      <label style={labelStyle}>
                                        <span>ER</span>
                                        <input
                                          type="number"
                                          name="earned_runs"
                                          min={0}
                                          style={inputStyle}
                                        />
                                      </label>
                                      <label style={labelStyle}>
                                        <span>E</span>
                                        <input
                                          type="number"
                                          name="errors"
                                          min={0}
                                          style={inputStyle}
                                        />
                                      </label>
                                      <div>
                                        <Button type="submit">
                                          Save Box Score
                                        </Button>
                                      </div>
                                    </form>
                                  </details>
                                </Stack>
                              ) : null}
                              {m.state === "finished" ? (
                                <form method="post" action={actionUrl}>
                                  <input
                                    type="hidden"
                                    name="op"
                                    value="transitionMatchState"
                                  />
                                  <input
                                    type="hidden"
                                    name="match_id"
                                    value={String(m.id)}
                                  />
                                  <input
                                    type="hidden"
                                    name="event"
                                    value="reopen_live"
                                  />
                                  <Button type="submit">Reopen</Button>
                                </form>
                              ) : null}
                              <form method="post" action={actionUrl}>
                                <input
                                  type="hidden"
                                  name="op"
                                  value="deleteMatch"
                                />
                                <input
                                  type="hidden"
                                  name="match_id"
                                  value={String(m.id)}
                                />
                                <Button type="submit">Delete</Button>
                              </form>
                            </Inline>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              </Stack>
            </Panel>
          </Stack>
        ) : null}

        {activeTab === "characters" ? (
          <Stack>
            <Panel>
              <Stack>
                <Heading level={2}>Set Character Chemistry</Heading>
                <form method="post" action={actionUrl} style={formGridStyle}>
                  <input
                    type="hidden"
                    name="op"
                    value="setCharacterChemistry"
                  />
                  <label style={labelStyle}>
                    <span>Character 1</span>
                    <input
                      type="text"
                      name="character1"
                      required
                      placeholder="Mario"
                      style={inputStyle}
                    />
                  </label>
                  <label style={labelStyle}>
                    <span>Character 2</span>
                    <input
                      type="text"
                      name="character2"
                      required
                      placeholder="Luigi"
                      style={inputStyle}
                    />
                  </label>
                  <label style={labelStyle}>
                    <span>Relationship</span>
                    <select name="relationship" style={inputStyle}>
                      <option value="positive">Positive</option>
                      <option value="negative">Negative</option>
                      <option value="neutral">Neutral (Remove)</option>
                    </select>
                  </label>
                  <div>
                    <Button type="submit">Save Chemistry</Button>
                  </div>
                </form>
              </Stack>
            </Panel>

            <Panel>
              <Stack>
                <details style={detailsStyle}>
                  <summary style={summaryStyle}>
                    Create / Edit Custom Character Stats ({archive.stats.length}{" "}
                    in catalog)
                  </summary>
                  <form
                    method="post"
                    action={actionUrl}
                    style={`${formGridStyle};margin-top:0.75rem`}
                  >
                    <input
                      type="hidden"
                      name="op"
                      value="upsertCharacterStats"
                    />
                    <label style={labelStyle}>
                      <span>Character Name</span>
                      <input
                        type="text"
                        name="character"
                        required
                        placeholder="Custom Mii"
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Class</span>
                      <select name="character_class" style={inputStyle}>
                        <option value="Balanced">Balanced</option>
                        <option value="Power">Power</option>
                        <option value="Speed">Speed</option>
                        <option value="Technique">Technique</option>
                      </select>
                    </label>
                    <label style={labelStyle}>
                      <span>Captain</span>
                      <select name="captain" style={inputStyle}>
                        <option value="0">No</option>
                        <option value="1">Yes</option>
                      </select>
                    </label>
                    <label style={labelStyle}>
                      <span>Throwing Arm</span>
                      <select name="throwing_arm" style={inputStyle}>
                        <option value="Right">Right</option>
                        <option value="Left">Left</option>
                      </select>
                    </label>
                    <label style={labelStyle}>
                      <span>Batting Stance</span>
                      <select name="batting_stance" style={inputStyle}>
                        <option value="Right">Right</option>
                        <option value="Left">Left</option>
                      </select>
                    </label>
                    <label style={labelStyle}>
                      <span>Ability</span>
                      <input
                        type="text"
                        name="ability"
                        value="None"
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Trajectory</span>
                      <select name="hitting_trajectory" style={inputStyle}>
                        <option value="Medium">Medium</option>
                        <option value="High">High</option>
                        <option value="Low">Low</option>
                      </select>
                    </label>
                    <label style={labelStyle}>
                      <span>Weight</span>
                      <input
                        type="number"
                        name="weight"
                        value="3"
                        min={0}
                        max={100}
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Pitching CSS (1-10)</span>
                      <input
                        type="number"
                        name="pitching_css"
                        value="5"
                        min={0}
                        max={10}
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Batting CSS (1-10)</span>
                      <input
                        type="number"
                        name="batting_css"
                        value="5"
                        min={0}
                        max={10}
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Fielding CSS (1-10)</span>
                      <input
                        type="number"
                        name="fielding_css"
                        value="5"
                        min={0}
                        max={10}
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Speed CSS (1-10)</span>
                      <input
                        type="number"
                        name="speed_css"
                        value="5"
                        min={0}
                        max={10}
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Slap Contact</span>
                      <input
                        type="number"
                        name="slap_hit_contact_size"
                        value="50"
                        min={0}
                        max={100}
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Charge Contact</span>
                      <input
                        type="number"
                        name="charge_hit_contact_size"
                        value="50"
                        min={0}
                        max={100}
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Slap Power</span>
                      <input
                        type="number"
                        name="slap_hit_power"
                        value="50"
                        min={0}
                        max={100}
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Charge Power</span>
                      <input
                        type="number"
                        name="charge_hit_power"
                        value="50"
                        min={0}
                        max={100}
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Bunting</span>
                      <input
                        type="number"
                        name="bunting"
                        value="50"
                        min={0}
                        max={100}
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Speed</span>
                      <input
                        type="number"
                        name="speed"
                        value="50"
                        min={0}
                        max={100}
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Throw Speed</span>
                      <input
                        type="number"
                        name="throwing_speed"
                        value="50"
                        min={0}
                        max={100}
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Fielding</span>
                      <input
                        type="number"
                        name="fielding"
                        value="50"
                        min={0}
                        max={100}
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Curveball Speed</span>
                      <input
                        type="number"
                        name="curveball_speed"
                        value="80"
                        min={0}
                        max={200}
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Fastball Speed</span>
                      <input
                        type="number"
                        name="fastball_speed"
                        value="100"
                        min={0}
                        max={200}
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Curve</span>
                      <input
                        type="number"
                        name="curve"
                        value="50"
                        min={0}
                        max={100}
                        style={inputStyle}
                      />
                    </label>
                    <label style={labelStyle}>
                      <span>Stamina</span>
                      <input
                        type="number"
                        name="stamina"
                        value="50"
                        min={0}
                        max={100}
                        style={inputStyle}
                      />
                    </label>
                    <div>
                      <Button type="submit">Save Character Stats</Button>
                    </div>
                  </form>
                </details>
              </Stack>
            </Panel>
          </Stack>
        ) : null}

        {activeTab === "league" ? leagueSettingsSlot : null}
      </Stack>
    );
  };
}

// ---------------------------------------------------------------------------
// 5. Operator-only Sluggers App-Admin Delegation Panel (/manage)
// ---------------------------------------------------------------------------

export function SluggersAppAdminPanel(
  handle: Handle<{
    readonly appAdmins: readonly string[];
    readonly isOperator: boolean;
  }>,
) {
  return () => {
    const { appAdmins, isOperator } = handle.props;
    if (!isOperator) return null;
    return (
      <Panel>
        <Stack>
          <Heading level={2}>Delegated Sluggers App Admins</Heading>
          <p>
            App admins can create and manage Sluggers leagues without gaining
            operator access to other services.
          </p>
          {appAdmins.length > 0 ? (
            <Stack>
              {appAdmins.map((did) => (
                <Inline key={did}>
                  <code>{did}</code>
                  <form method="post" action="/manage/app-admins">
                    <input type="hidden" name="action" value="revoke" />
                    <input type="hidden" name="did" value={did} />
                    <Button type="submit">Revoke</Button>
                  </form>
                </Inline>
              ))}
            </Stack>
          ) : (
            <p>No delegated app admins yet.</p>
          )}
          <form method="post" action="/manage/app-admins" style={formGridStyle}>
            <input type="hidden" name="action" value="grant" />
            <label style={labelStyle}>
              <span>Grant App Admin (DID)</span>
              <input
                type="text"
                name="did"
                required
                placeholder="did:plc:..."
                style={inputStyle}
              />
            </label>
            <div>
              <Button type="submit">Grant App Admin</Button>
            </div>
          </form>
        </Stack>
      </Panel>
    );
  };
}
