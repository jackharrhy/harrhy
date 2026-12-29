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
  LF: project(-140, 202),
  CF: project(0, 244),
  RF: project(140, 202),
  SS: project(-52, 152),
  "2B": project(52, 152),
  "3B": project(-76, 94),
  P: baseballDiamond.rubber,
  "1B": project(76, 94),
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
    const wallRadius = 304;
    const trackRadius = 286;
    const shellRadius = 314;
    const wallDiag = wallRadius / Math.SQRT2;
    const leftPole = { x: home.x - wallDiag, y: home.y - wallDiag };
    const rightPole = { x: home.x + wallDiag, y: home.y - wallDiag };
    const fairArcPath = `M${home.x} ${home.y} L${leftPole.x.toFixed(2)} ${leftPole.y.toFixed(2)} A${wallRadius} ${wallRadius} 0 0 1 ${rightPole.x.toFixed(2)} ${rightPole.y.toFixed(2)} Z`;
    const grassDiag = trackRadius / Math.SQRT2;
    const grassLeft = { x: home.x - grassDiag, y: home.y - grassDiag };
    const grassRight = { x: home.x + grassDiag, y: home.y - grassDiag };
    const fairGrassPath = `M${home.x} ${home.y} L${grassLeft.x.toFixed(2)} ${grassLeft.y.toFixed(2)} A${trackRadius} ${trackRadius} 0 0 1 ${grassRight.x.toFixed(2)} ${grassRight.y.toFixed(2)} Z`;
    // Symmetric rounded infield grass diamond inset 14ft from the 90ft basepaths
    const infieldGrassPath = [
      `M ${home.x + 6} ${home.y - 20}`,
      `L ${first.x - 20} ${first.y + 6}`,
      `Q ${first.x - 14} ${first.y} ${first.x - 20} ${first.y - 6}`,
      `L ${second.x + 6} ${second.y + 20}`,
      `Q ${second.x} ${second.y + 14} ${second.x - 6} ${second.y + 20}`,
      `L ${third.x + 20} ${third.y - 6}`,
      `Q ${third.x + 14} ${third.y} ${third.x + 20} ${third.y + 6}`,
      `L ${home.x - 6} ${home.y - 20}`,
      `Q ${home.x} ${home.y - 14} ${home.x + 6} ${home.y - 20}`,
      "Z",
    ].join(" ");
    // Concentric ballpark foul-ground silhouette with rounded foul-pole shoulders
    const shellAngle = (45.5 * Math.PI) / 180;
    const shellLeft = {
      x: home.x - shellRadius * Math.sin(shellAngle),
      y: home.y - shellRadius * Math.cos(shellAngle),
    };
    const shellRight = {
      x: home.x + shellRadius * Math.sin(shellAngle),
      y: home.y - shellRadius * Math.cos(shellAngle),
    };
    const stadiumShellPath = [
      `M ${(shellLeft.x + 10).toFixed(2)} ${(shellLeft.y - 8).toFixed(2)}`,
      `A ${shellRadius} ${shellRadius} 0 0 1 ${(shellRight.x - 10).toFixed(2)} ${(shellRight.y - 8).toFixed(2)}`,
      `Q ${(shellRight.x + 4).toFixed(2)} ${(shellRight.y + 4).toFixed(2)} ${(shellRight.x - 8).toFixed(2)} ${(shellRight.y + 16).toFixed(2)}`,
      `L ${(home.x + 40).toFixed(2)} ${(home.y + 26).toFixed(2)}`,
      `A 46 46 0 0 1 ${(home.x - 40).toFixed(2)} ${(home.y + 26).toFixed(2)}`,
      `L ${(shellLeft.x + 8).toFixed(2)} ${(shellLeft.y + 16).toFixed(2)}`,
      `Q ${(shellLeft.x - 4).toFixed(2)} ${(shellLeft.y + 4).toFixed(2)} ${(shellLeft.x + 10).toFixed(2)} ${(shellLeft.y - 8).toFixed(2)}`,
      "Z",
    ].join(" ");
    const fairClipId = fieldSvgId(handle.props.label, "fair");
    const grassClipId = fieldSvgId(handle.props.label, "grass");
    const infieldClipId = fieldSvgId(handle.props.label, "infield");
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
            })}
          >
            <defs>
              <clipPath id={fairClipId}>
                <path d={fairArcPath} />
              </clipPath>
              <clipPath id={grassClipId}>
                <path d={fairGrassPath} />
              </clipPath>
              <clipPath id={infieldClipId}>
                <path d={infieldGrassPath} />
              </clipPath>
            </defs>

            {/* Outer ballpark foul-territory apron */}
            <path
              d={stadiumShellPath}
              fill="var(--baseball-grass, #2f724d)"
              fillOpacity="0.82"
              stroke="rgba(0, 0, 0, 0.22)"
              strokeWidth="2"
            />

            {/* Warning track inside outfield wall */}
            <path d={fairArcPath} fill="var(--baseball-infield, #b88c5e)" />
            <path d={fairArcPath} fill="rgba(0, 0, 0, 0.12)" />

            {/* Outfield grass + subtle mowed stripes */}
            <path d={fairGrassPath} fill="var(--baseball-grass, #2f724d)" />
            <g clipPath={`url(#${grassClipId})`} opacity="0.09">
              {Array.from({ length: 14 }, (_, i) => (
                <rect
                  x={i * 36 - 10}
                  y="30"
                  width="18"
                  height="340"
                  fill="#ffffff"
                />
              ))}
            </g>

            {/* Infield dirt cutout (95ft radius centered on pitching rubber) */}
            <g clipPath={`url(#${fairClipId})`}>
              <circle
                cx={rubber.x}
                cy={rubber.y}
                r="95"
                fill="var(--baseball-infield, #b88c5e)"
              />
              {/* Infield grass diamond with subtle horizontal mow bands */}
              <path
                d={infieldGrassPath}
                fill="var(--baseball-grass, #2f724d)"
              />
              <g clipPath={`url(#${infieldClipId})`} opacity="0.08">
                {Array.from({ length: 8 }, (_, i) => (
                  <rect
                    x="150"
                    y={226 + i * 16}
                    width="160"
                    height="8"
                    fill="#ffffff"
                  />
                ))}
              </g>
            </g>

            {/* Home plate dirt circle & on-deck circles */}
            <circle
              cx={home.x}
              cy={home.y}
              r="21"
              fill="var(--baseball-infield, #b88c5e)"
            />
            <circle
              cx={home.x - 40}
              cy={home.y + 8}
              r="6"
              fill="var(--baseball-infield, #b88c5e)"
              opacity="0.72"
            />
            <circle
              cx={home.x + 40}
              cy={home.y + 8}
              r="6"
              fill="var(--baseball-infield, #b88c5e)"
              opacity="0.72"
            />

            {/* Pitcher's mound */}
            <circle
              cx={rubber.x}
              cy={rubber.y}
              r="13"
              fill="var(--baseball-infield, #b88c5e)"
            />
            <circle
              cx={rubber.x}
              cy={rubber.y}
              r="9"
              fill="rgba(255, 255, 255, 0.08)"
            />

            {/* Chalk foul lines & outfield wall rim */}
            <path
              d={`M${home.x} ${home.y} L${leftPole.x.toFixed(2)} ${leftPole.y.toFixed(2)} M${home.x} ${home.y} L${rightPole.x.toFixed(2)} ${rightPole.y.toFixed(2)}`}
              fill="none"
              stroke="var(--baseball-line, #f4f8ee)"
              strokeWidth="1.75"
              strokeLinecap="round"
            />
            <path
              d={`M${leftPole.x.toFixed(2)} ${leftPole.y.toFixed(2)} A${wallRadius} ${wallRadius} 0 0 1 ${rightPole.x.toFixed(2)} ${rightPole.y.toFixed(2)}`}
              fill="none"
              stroke="var(--baseball-line, #f4f8ee)"
              strokeOpacity="0.55"
              strokeWidth="2.5"
            />

            {/* Foul poles */}
            <circle
              cx={leftPole.x}
              cy={leftPole.y}
              r="3"
              fill="#facc15"
              stroke="rgba(0,0,0,0.35)"
              strokeWidth="1"
            />
            <circle
              cx={rightPole.x}
              cy={rightPole.y}
              r="3"
              fill="#facc15"
              stroke="rgba(0,0,0,0.35)"
              strokeWidth="1"
            />

            {/* Batter's boxes */}
            <rect
              x={home.x - 11.5}
              y={home.y - 5.5}
              width="5"
              height="10"
              fill="none"
              stroke="var(--baseball-line, #f4f8ee)"
              strokeOpacity="0.65"
              strokeWidth="0.9"
            />
            <rect
              x={home.x + 6.5}
              y={home.y - 5.5}
              width="5"
              height="10"
              fill="none"
              stroke="var(--baseball-line, #f4f8ee)"
              strokeOpacity="0.65"
              strokeWidth="0.9"
            />

            {/* Pitching rubber */}
            <rect
              x={rubber.x - 5.5}
              y={rubber.y - 1.75}
              width="11"
              height="3.5"
              rx="0.75"
              fill="var(--baseball-line, #f4f8ee)"
            />

            {/* 1st, 2nd, 3rd base bags */}
            {[first, second, third].map((point) => (
              <rect
                x={point.x - 4}
                y={point.y - 4}
                width="8"
                height="8"
                rx="1"
                fill="var(--baseball-line, #f4f8ee)"
                stroke="rgba(0, 0, 0, 0.22)"
                strokeWidth="0.75"
                transform={`rotate(45 ${point.x} ${point.y})`}
              />
            ))}

            {/* Home plate pentagon */}
            <polygon
              points={`${home.x - 4.5},${home.y - 4.5} ${home.x + 4.5},${home.y - 4.5} ${home.x + 4.5},${home.y} ${home.x},${home.y + 4.5} ${home.x - 4.5},${home.y}`}
              fill="var(--baseball-line, #f4f8ee)"
              stroke="rgba(0, 0, 0, 0.22)"
              strokeWidth="0.75"
            />
          </svg>
          {handle.props.players.map((player) => {
            const point = positions[player.position];
            const style = {
              left: `${(point.x / width) * 100}%`,
              top: `${(point.y / height) * 100}%`,
            };
            const label = `${player.position}: ${player.name}${player.detail ? ` · ${player.detail}` : ""}`;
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
                      <img src={player.image} alt="" width="34" height="34" />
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
                  {player.detail ? ` · ${player.detail}` : ""}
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
  marginBottom: space(2.5),
  "& img": {
    objectFit: "cover",
    width: "100%",
    height: "100%",
    borderRadius: "50%",
  },
});
const markerStyles = css({
  position: "absolute",
  transform: "translate(-50%,-50%)",
  display: "flex",
  flexDirection: "column",
  alignItems: "center",
  fontSize: "0.6875rem",
  lineHeight: 1.15,
  textAlign: "center",
  pointerEvents: "none",
  transition: "transform 120ms ease",
  "& [data-field-portrait]": {
    width: "min(34px,var(--baseball-portrait-size,34px))",
    height: "min(34px,var(--baseball-portrait-size,34px))",
    display: "grid",
    placeItems: "center",
    borderRadius: "50%",
    fontFamily: "var(--hui-font-display)",
    fontWeight: 700,
    fontSize: "0.8rem",
    color: "var(--hui-ink)",
    background: "var(--baseball-marker,var(--hui-surface))",
    border: "2px solid var(--hui-surface)",
    boxShadow: "0 2px 6px rgba(0, 0, 0, 0.28)",
    overflow: "hidden",
  },
  "&[data-selected=true]": {
    zIndex: 2,
    transform: "translate(-50%,-50%) scale(1.04)",
  },
  "&[data-selected=true] [data-field-portrait]": {
    borderColor: "var(--hui-accent)",
    boxShadow: "0 0 0 3px var(--hui-accent), 0 4px 12px rgba(0, 0, 0, 0.34)",
  },
  "& strong": {
    position: "relative",
    zIndex: 1,
    marginTop: "-0.45rem",
    padding: "0.0625rem 0.375rem",
    fontFamily: "var(--hui-font-mono)",
    fontSize: "0.625rem",
    fontWeight: 700,
    letterSpacing: "0.04em",
    color: "var(--hui-surface)",
    background: "var(--hui-ink)",
    border: "1.5px solid var(--hui-surface)",
    borderRadius: "999px",
    boxShadow: "0 1px 3px rgba(0, 0, 0, 0.24)",
  },
  "&[data-selected=true] strong": {
    background: "var(--hui-accent)",
    color: "var(--hui-accent-ink, var(--hui-surface))",
  },
  "& [data-field-label]": {
    position: "absolute",
    top: "calc(100% + 0.1875rem)",
    left: "50%",
    transform: "translateX(-50%)",
    display: "flex",
    flexDirection: "column",
    gap: "0.0625rem",
    minWidth: "4.75rem",
    maxWidth: "7.5rem",
    width: "max-content",
    padding: "0.2rem 0.45rem",
    background: "var(--hui-surface)",
    border: "1px solid var(--hui-border)",
    borderRadius: "0.375rem",
    boxShadow: "0 2px 6px rgba(0, 0, 0, 0.18)",
    "& [data-field-name]": {
      display: "block",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      fontWeight: 600,
      fontSize: "0.6875rem",
      color: "var(--hui-ink)",
    },
    "& [data-field-detail]": {
      display: "block",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      fontFamily: "var(--hui-font-mono)",
      fontSize: "0.625rem",
      fontVariantNumeric: "tabular-nums",
      color: "var(--hui-muted)",
    },
  },
  "&[data-selected=true] [data-field-label]": {
    borderColor: "var(--hui-accent)",
    boxShadow: "0 0 0 1px var(--hui-accent), 0 3px 10px rgba(0, 0, 0, 0.22)",
  },
  "@container baseball (max-width:30rem)": {
    "& [data-field-label]": { display: "none" },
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
  "@container baseball (max-width:30rem)": { display: "none" },
});
const fieldKeyStyles = css({
  display: "none",
  listStyle: "none",
  margin: `${space(0.5)} 0 0`,
  padding: space(1),
  gap: space(1),
  fontSize: "0.75rem",
  "& li": { minWidth: 0 },
  "& button": {
    display: "flex",
    gap: space(1),
    alignItems: "center",
    width: "100%",
    minHeight: "2.75rem",
    padding: `${space(0.75)} ${space(1)}`,
    font: "inherit",
    textAlign: "left",
    color: "var(--hui-ink)",
    background: "var(--hui-surface)",
    border: "1px solid var(--hui-border)",
    borderRadius: "var(--hui-control-radius)",
    cursor: "pointer",
    "&[aria-pressed=true]": {
      background: "var(--hui-selected-surface)",
      outline: "2px solid var(--hui-accent)",
      outlineOffset: "-2px",
    },
  },
  "@container baseball (max-width:30rem)": {
    display: "grid",
    gridTemplateColumns: "repeat(2,minmax(0,1fr))",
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
