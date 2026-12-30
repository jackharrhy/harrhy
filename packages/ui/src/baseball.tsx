import { space } from "./spacing.ts";
import { css, on, type Handle } from "remix/component";
import { focusStyles } from "./recipes.ts";

export interface BaseballFieldPaint {
  grass: string;
  infield: string;
  line: string;
  marker: string;
  portraitSize: string;
}
export function baseballFieldStyles(paint: BaseballFieldPaint) {
  return css({
    "--baseball-grass": paint.grass,
    "--baseball-infield": paint.infield,
    "--baseball-line": paint.line,
    "--baseball-marker": paint.marker,
    "--baseball-portrait-size": paint.portraitSize,
  });
}

export type BaseballPosition =
  | "P"
  | "C"
  | "1B"
  | "2B"
  | "3B"
  | "SS"
  | "LF"
  | "CF"
  | "RF";
export interface FieldPlayer {
  id: string;
  name: string;
  position: BaseballPosition;
  image?: string | null;
  detail?: string;
}
export interface BaseballFieldProps {
  label: string;
  players: readonly FieldPlayer[];
  selectedId?: string;
  onSelect?: (id: string) => void;
}
const diagonal = 90 / Math.sqrt(2);
const origin = { x: 230, y: 350 };
const project = (x: number, y: number) => ({
  x: origin.x + x,
  y: origin.y - y,
});
export const baseballDiamond = {
  width: 460,
  height: 400,
  home: project(0, 0),
  first: project(diagonal, diagonal),
  second: project(0, 2 * diagonal),
  third: project(-diagonal, diagonal),
  rubber: project(0, 60.5),
} as const;
const positions: Record<BaseballPosition, { x: number; y: number }> = {
  LF: project(-152, 224),
  CF: project(0, 262),
  RF: project(152, 224),
  SS: project(-56, 174),
  "2B": project(56, 174),
  "3B": project(-92, 82),
  P: baseballDiamond.rubber,
  "1B": project(92, 82),
  C: project(0, -24),
};
function fieldSvgId(label: string, suffix: string): string {
  const slug =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || "diamond";
  return `bf-${slug}-${suffix}`;
}
export function BaseballField(handle: Handle<BaseballFieldProps>) {
  return () => {
    const { home, first, second, third, rubber, width, height } =
      baseballDiamond;
    const fieldRadius = 304;
    const fieldDiag = fieldRadius / Math.SQRT2;
    const leftPole = { x: home.x - fieldDiag, y: home.y - fieldDiag };
    const rightPole = { x: home.x + fieldDiag, y: home.y - fieldDiag };
    const fairFieldPath = `M${home.x} ${home.y} L${leftPole.x.toFixed(2)} ${leftPole.y.toFixed(2)} A${fieldRadius} ${fieldRadius} 0 0 1 ${rightPole.x.toFixed(2)} ${rightPole.y.toFixed(2)} Z`;
    // Simple rounded infield grass diamond inside the 90ft basepaths
    const infieldGrassPath = [
      `M ${home.x + 8} ${home.y - 22}`,
      `L ${first.x - 22} ${first.y + 8}`,
      `Q ${first.x - 14} ${first.y} ${first.x - 22} ${first.y - 8}`,
      `L ${second.x + 8} ${second.y + 22}`,
      `Q ${second.x} ${second.y + 14} ${second.x - 8} ${second.y + 22}`,
      `L ${third.x + 22} ${third.y - 8}`,
      `Q ${third.x + 14} ${third.y} ${third.x + 22} ${third.y + 8}`,
      `L ${home.x - 8} ${home.y - 22}`,
      `Q ${home.x} ${home.y - 14} ${home.x + 8} ${home.y - 22}`,
      "Z",
    ].join(" ");
    const fairClipId = fieldSvgId(handle.props.label, "fair");
    return (
      <div
        role="group"
        aria-label={handle.props.label}
        mix={fieldWrapperStyles}
        data-baseball-field-wrapper
      >
        <div mix={fieldStyles} data-baseball-field>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            aria-hidden="true"
            focusable="false"
            mix={css({
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              overflow: "visible",
              filter: "drop-shadow(0 5px 0 rgba(0, 0, 0, 0.16))",
            })}
          >
            <defs>
              <clipPath id={fairClipId}>
                <path d={fairFieldPath} />
              </clipPath>
            </defs>

            {/* Chunky Wii-style outfield fan */}
            <path d={fairFieldPath} fill="var(--baseball-grass, #38a852)" />

            {/* Bold arcade grass stripes */}
            <g clipPath={`url(#${fairClipId})`} opacity="0.14">
              {Array.from({ length: 8 }, (_, i) => (
                <rect
                  x={i * 64 - 16}
                  y="36"
                  width="32"
                  height="330"
                  fill="#ffffff"
                />
              ))}
            </g>

            {/* Chunky infield dirt cutout & rounded infield grass */}
            <g clipPath={`url(#${fairClipId})`}>
              <circle
                cx={rubber.x}
                cy={rubber.y}
                r="98"
                fill="var(--baseball-infield, #dfa86b)"
              />
              <path
                d={infieldGrassPath}
                fill="var(--baseball-grass, #38a852)"
              />
            </g>

            {/* Simple home plate dirt circle */}
            <circle
              cx={home.x}
              cy={home.y}
              r="22"
              fill="var(--baseball-infield, #dfa86b)"
              stroke="var(--baseball-line, #ffffff)"
              strokeWidth="4"
            />

            {/* Thick crisp white perimeter & foul lines */}
            <path
              d={fairFieldPath}
              fill="none"
              stroke="var(--baseball-line, #ffffff)"
              strokeWidth="5"
              strokeLinejoin="round"
              strokeLinecap="round"
            />

            {/* Pitcher's mound & rubber */}
            <circle
              cx={rubber.x}
              cy={rubber.y}
              r="14"
              fill="var(--baseball-infield, #dfa86b)"
            />
            <rect
              x={rubber.x - 6}
              y={rubber.y - 2.25}
              width="12"
              height="4.5"
              rx="1.5"
              fill="var(--baseball-line, #ffffff)"
            />

            {/* Chunky 1st, 2nd, 3rd base bags */}
            {[first, second, third].map((point) => (
              <rect
                x={point.x - 5}
                y={point.y - 5}
                width="10"
                height="10"
                rx="1.75"
                fill="var(--baseball-line, #ffffff)"
                stroke="rgba(0, 0, 0, 0.18)"
                strokeWidth="1"
                transform={`rotate(45 ${point.x} ${point.y})`}
              />
            ))}

            {/* Chunky home plate */}
            <polygon
              points={`${home.x - 5.5},${home.y - 5.5} ${home.x + 5.5},${home.y - 5.5} ${home.x + 5.5},${home.y} ${home.x},${home.y + 5.5} ${home.x - 5.5},${home.y}`}
              fill="var(--baseball-line, #ffffff)"
              stroke="rgba(0, 0, 0, 0.18)"
              strokeWidth="1"
              strokeLinejoin="round"
            />
          </svg>
          {handle.props.players.map((player) => {
            const point = positions[player.position];
            const style = {
              left: `${(point.x / width) * 100}%`,
              top: `${(point.y / height) * 100}%`,
            };
            const label = `${player.position}: ${player.name}${player.detail ? ` - ${player.detail}` : ""}`;
            return (
              <>
                <div
                  style={style}
                  mix={markerStyles}
                  aria-hidden={handle.props.onSelect ? true : undefined}
                  data-selected={handle.props.selectedId === player.id}
                >
                  <span data-field-portrait>
                    {player.image ? (
                      <img src={player.image} alt="" width="40" height="40" />
                    ) : (
                      <span>{player.name.slice(0, 1)}</span>
                    )}
                  </span>
                  <strong>{player.position}</strong>
                  <span data-field-label>
                    <span data-field-name>{player.name}</span>
                    {player.detail ? (
                      <span data-field-detail>{player.detail}</span>
                    ) : null}
                  </span>
                </div>
                {handle.props.onSelect ? (
                  <button
                    type="button"
                    style={style}
                    aria-label={label}
                    aria-pressed={handle.props.selectedId === player.id}
                    mix={[
                      fieldTargetStyles,
                      focusStyles,
                      on("click", () => handle.props.onSelect?.(player.id)),
                    ]}
                  />
                ) : null}
              </>
            );
          })}
        </div>
        <ol mix={fieldKeyStyles} aria-label="Field position names">
          {handle.props.players.map((player) => (
            <li>
              {handle.props.onSelect ? (
                <button
                  type="button"
                  aria-pressed={handle.props.selectedId === player.id}
                  mix={[
                    focusStyles,
                    on("click", () => handle.props.onSelect?.(player.id)),
                  ]}
                >
                  <strong>{player.position}</strong>
                  <span>
                    {player.name}
                    {player.detail ? <small>{player.detail}</small> : null}
                  </span>
                </button>
              ) : (
                <span>
                  <strong>{player.position}</strong> {player.name}
                  {player.detail ? ` - ${player.detail}` : ""}
                </span>
              )}
            </li>
          ))}
        </ol>
      </div>
    );
  };
}
const fieldWrapperStyles = css({
  containerType: "inline-size",
  containerName: "baseball",
  minWidth: 0,
});
const fieldStyles = css({
  position: "relative",
  width: "100%",
  aspectRatio: "460 / 400",
  minWidth: 0,
  color: "var(--hui-ink)",
  marginBottom: space(3),
  "& img": {
    objectFit: "cover",
    width: "100%",
    height: "100%",
    borderRadius: "50%",
  },
  "@container baseball (max-width:24rem)": {
    marginBottom: space(0.5),
  },
});
const markerStyles = css({
  position: "absolute",
  transform: "translate(-50%,-50%)",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  fontSize: "0.75rem",
  lineHeight: 1.15,
  textAlign: "center",
  pointerEvents: "none",
  transition: "transform 120ms cubic-bezier(0.22, 1, 0.36, 1)",
  "& [data-field-portrait]": {
    width: "min(40px,var(--baseball-portrait-size,40px))",
    height: "min(40px,var(--baseball-portrait-size,40px))",
    display: "grid",
    placeItems: "center",
    borderRadius: "50%",
    fontFamily: "var(--hui-font-display)",
    fontWeight: 800,
    fontSize: "0.95rem",
    color: "var(--hui-ink)",
    background: "var(--baseball-marker,var(--hui-surface))",
    border: "3px solid var(--baseball-line, #ffffff)",
    boxShadow: "0 3px 0 rgba(0, 0, 0, 0.24)",
    overflow: "hidden",
  },
  "&[data-selected=true]": {
    zIndex: 2,
    transform: "translate(-50%,-50%) scale(1.08)",
  },
  "&[data-selected=true] [data-field-portrait]": {
    borderColor: "var(--hui-accent)",
    boxShadow: "0 0 0 3px var(--hui-accent), 0 4px 0 rgba(0, 0, 0, 0.28)",
  },
  "& strong": {
    position: "relative",
    zIndex: 1,
    marginTop: "-0.55rem",
    padding: "0.1rem 0.45rem",
    fontFamily: "var(--hui-font-display)",
    fontSize: "0.65rem",
    fontWeight: 800,
    letterSpacing: "0.03em",
    color: "var(--hui-surface)",
    background: "var(--hui-ink)",
    border: "2px solid var(--baseball-line, #ffffff)",
    borderRadius: "999px",
    boxShadow: "0 2px 0 rgba(0, 0, 0, 0.2)",
  },
  "&[data-selected=true] strong": {
    background: "var(--hui-accent)",
    color: "var(--hui-on-accent, var(--hui-surface))",
    borderColor: "var(--baseball-line, #ffffff)",
  },
  "& [data-field-label]": {
    position: "absolute",
    top: "calc(100% + 0.2rem)",
    left: "50%",
    transform: "translateX(-50%)",
    display: "inline-flex",
    alignItems: "center",
    gap: "0.3rem",
    maxWidth: "9.5rem",
    width: "max-content",
    padding: "0.2rem 0.55rem",
    background: "var(--hui-surface)",
    border: "2px solid var(--hui-border)",
    borderRadius: "999px",
    boxShadow: "0 2px 0 rgba(0, 0, 0, 0.18)",
    "& [data-field-name]": {
      display: "block",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      fontFamily: "var(--hui-font-display)",
      fontWeight: 700,
      fontSize: "0.7rem",
      color: "var(--hui-ink)",
    },
    "& [data-field-detail]": {
      display: "block",
      flexShrink: 0,
      fontFamily: "var(--hui-font-display)",
      fontWeight: 600,
      fontSize: "0.625rem",
      fontVariantNumeric: "tabular-nums",
      color: "var(--hui-muted)",
    },
  },
  "&[data-selected=true] [data-field-label]": {
    borderColor: "var(--hui-accent)",
    boxShadow: "0 0 0 1px var(--hui-accent), 0 3px 0 rgba(0, 0, 0, 0.22)",
  },
  // Medium container: drop stat details & tighten tokens so names never collide
  "@container baseball (max-width:34rem)": {
    "& [data-field-portrait]": {
      width: "min(30px,var(--baseball-portrait-size,30px))",
      height: "min(30px,var(--baseball-portrait-size,30px))",
      fontSize: "0.78rem",
      borderWidth: "2.5px",
    },
    "& strong": {
      marginTop: "-0.4rem",
      padding: "0.05rem 0.35rem",
      fontSize: "0.58rem",
    },
    "& [data-field-label]": {
      top: "calc(100% + 0.1rem)",
      padding: "0.1rem 0.4rem",
      maxWidth: "5.75rem",
      "& [data-field-name]": {
        fontSize: "0.62rem",
      },
      "& [data-field-detail]": {
        display: "none",
      },
    },
  },
  // Small container: drop on-field names & position pills, keep crisp medallions + roster key below
  "@container baseball (max-width:24rem)": {
    "& [data-field-portrait]": {
      width: "min(26px,var(--baseball-portrait-size,26px))",
      height: "min(26px,var(--baseball-portrait-size,26px))",
      fontSize: "0.7rem",
      borderWidth: "2px",
      boxShadow: "0 2px 0 rgba(0, 0, 0, 0.22)",
    },
    "& strong": { display: "none" },
    "& [data-field-label]": { display: "none" },
  },
  // Extra-compact container (narrow cards / sidebars)
  "@container baseball (max-width:15rem)": {
    "& [data-field-portrait]": {
      width: "min(20px,var(--baseball-portrait-size,20px))",
      height: "min(20px,var(--baseball-portrait-size,20px))",
      fontSize: "0.6rem",
    },
  },
});
const fieldTargetStyles = css({
  position: "absolute",
  transform: "translate(-50%,-50%)",
  width: "4.5rem",
  height: "4.5rem",
  padding: 0,
  border: 0,
  borderRadius: "var(--hui-control-radius)",
  background: "transparent",
  cursor: "pointer",
  zIndex: 3,
  "@container baseball (max-width:34rem)": {
    width: "3.5rem",
    height: "3.5rem",
  },
  "@container baseball (max-width:24rem)": { display: "none" },
});
const fieldKeyStyles = css({
  display: "none",
  listStyle: "none",
  margin: `${space(0.75)} 0 0`,
  padding: 0,
  gap: space(0.75),
  fontSize: "0.75rem",
  "& li": { minWidth: 0 },
  "& button": {
    display: "flex",
    gap: space(0.75),
    alignItems: "center",
    width: "100%",
    minHeight: "2.35rem",
    padding: `${space(0.5)} ${space(0.75)}`,
    font: "inherit",
    textAlign: "left",
    color: "var(--hui-ink)",
    background: "var(--hui-surface)",
    border: "2px solid var(--hui-border)",
    borderRadius: "var(--hui-control-radius)",
    cursor: "pointer",
    "& strong": {
      flexShrink: 0,
      minWidth: "1.85rem",
      textAlign: "center",
      padding: "0.1rem 0.3rem",
      fontFamily: "var(--hui-font-display)",
      fontSize: "0.65rem",
      fontWeight: 800,
      color: "var(--hui-surface)",
      background: "var(--hui-ink)",
      borderRadius: "999px",
    },
    "& > span": {
      display: "flex",
      flexDirection: "column",
      minWidth: 0,
      fontWeight: 600,
      lineHeight: 1.2,
      "& small": {
        fontSize: "0.65rem",
        fontWeight: 500,
        color: "var(--hui-muted)",
      },
    },
    "&[aria-pressed=true]": {
      background: "var(--hui-selected-surface)",
      borderColor: "var(--hui-accent)",
      "& strong": {
        background: "var(--hui-accent)",
        color: "var(--hui-on-accent, var(--hui-surface))",
      },
    },
  },
  "@container baseball (max-width:24rem)": {
    display: "grid",
    gridTemplateColumns: "repeat(2,minmax(0,1fr))",
  },
  "@container baseball (max-width:15rem)": {
    gridTemplateColumns: "1fr",
  },
});

export interface ScoreboardTeam {
  id: string;
  name: string;
  image?: string | null;
  innings: readonly (number | null)[];
  runs: number | null;
  hits?: number | null;
  errors?: number | null;
}
export function BaseballScoreboard(
  handle: Handle<{
    label: string;
    innings: readonly string[];
    teams: readonly ScoreboardTeam[];
  }>,
) {
  return () => {
    if (
      handle.props.teams.some(
        (team) => team.innings.length !== handle.props.innings.length,
      )
    )
      throw new RangeError(
        "Each scoreboard team must supply one value (or null) per inning header",
      );
    return (
      <div
        role="region"
        aria-label={handle.props.label}
        tabindex={0}
        mix={[scoreStyles, focusStyles]}
        data-baseball-scoreboard
      >
        <table>
          <caption>{handle.props.label}</caption>
          <thead>
            <tr>
              <th scope="col">Team</th>
              {handle.props.innings.map((n) => (
                <th scope="col">{n}</th>
              ))}
              <th scope="col">R</th>
              <th scope="col">H</th>
              <th scope="col">E</th>
            </tr>
          </thead>
          <tbody>
            {handle.props.teams.map((team) => (
              <tr>
                <th scope="row">
                  {team.image ? (
                    <img src={team.image} alt="" width="80" height="32" />
                  ) : null}
                  <span>{team.name}</span>
                </th>
                {team.innings.map((n) => (
                  <td>{n ?? "-"}</td>
                ))}
                <td data-total>{team.runs ?? "-"}</td>
                <td>{team.hits ?? "-"}</td>
                <td>{team.errors ?? "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };
}
const scoreStyles = css({
  overflowX: "auto",
  color: "var(--hui-ink)",
  maxWidth: "100%",
  borderRadius: "var(--hui-panel-radius)",
  background: "var(--hui-table-surface)",
  "& table": {
    color: "inherit",
    width: "100%",
    borderCollapse: "collapse",
    minWidth: "36.25rem",
    fontVariantNumeric: "tabular-nums",
    fontSize: "0.875rem",
  },
  "& caption": {
    textAlign: "left",
    padding: `${space(1.25)} ${space(1.5)}`,
    color: "var(--hui-muted)",
    fontSize: "0.75rem",
  },
  "& th, & td": {
    padding: "var(--hui-table-cell-padding)",
    textAlign: "center",
    borderBottom: "1px solid var(--hui-table-border)",
  },
  "& thead": {
    background: "var(--hui-table-header)",
    fontSize: "var(--hui-table-header-text-size)",
  },
  "& th:first-child": { textAlign: "left", width: "32%", minWidth: "10rem" },
  "& th img": {
    display: "block",
    objectFit: "contain",
    marginBottom: space(0.5),
  },
  "& td": { fontFamily: "var(--hui-font-display)" },
  "& [data-total]": {
    color: "var(--hui-accent)",
    fontSize: "1.35rem",
    fontWeight: 700,
    background: "var(--hui-selected-surface)",
    borderLeft: "1px solid var(--hui-table-border)",
  },
  "& thead th:nth-last-child(3)": {
    borderLeft: "1px solid var(--hui-table-border)",
    fontWeight: 700,
  },
});
