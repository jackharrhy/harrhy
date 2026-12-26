import { Badge, Inline, Notice, Panel, Stack } from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import type { FireTallyResult } from "../fire-tally.ts";
import { GEO_ATTRIBUTION } from "../geo.ts";

const pillRowStyles = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "0.4rem",
  alignItems: "center",
});

const pillStyles = css({
  display: "inline-flex",
  alignItems: "center",
  padding: "0.22rem 0.6rem",
  borderRadius: "4px",
  fontFamily: tokens.font.mono,
  fontSize: "0.75rem",
  textDecoration: "none",
  border: `1px solid ${tokens.border}`,
  color: tokens.muted,
  background: tokens.surface,
  "&[data-active='true']": {
    background: tokens.ink,
    color: tokens.surface,
    borderColor: tokens.ink,
  },
});

const kpiGridStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
  gap: "0.65rem",
});

const kpiCardStyles = css({
  padding: "0.75rem 0.9rem",
  border: `1px solid ${tokens.border}`,
  borderRadius: "6px",
  background: tokens.surface,
  display: "flex",
  flexDirection: "column",
  gap: "0.25rem",
});

const kpiLabelStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.68rem",
  textTransform: "uppercase",
  letterSpacing: "0.04em",
  color: tokens.muted,
});

const kpiValueStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "1.45rem",
  fontWeight: 700,
  color: tokens.ink,
  lineHeight: 1.1,
});

const kpiSubStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.7rem",
  color: tokens.muted,
});

const twoColStyles = css({
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
  gap: "0.75rem",
});

const barRowStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.22rem",
  padding: "0.3rem 0",
  borderBottom: `1px solid ${tokens.border}`,
  "&:last-child": { borderBottom: "none" },
});

const barTrackStyles = css({
  height: "5px",
  borderRadius: "3px",
  background: tokens.canvas,
  overflow: "hidden",
});

const tableWrapStyles = css({
  overflowX: "auto",
});

const tableStyles = css({
  width: "100%",
  borderCollapse: "collapse",
  fontFamily: tokens.font.mono,
  fontSize: "0.74rem",
  "& th": {
    textAlign: "left",
    padding: "0.45rem 0.55rem",
    borderBottom: `1px solid ${tokens.border}`,
    color: tokens.muted,
    fontWeight: 600,
    fontSize: "0.68rem",
    textTransform: "uppercase",
    whiteSpace: "nowrap",
  },
  "& td": {
    padding: "0.42rem 0.55rem",
    borderBottom: `1px solid ${tokens.border}`,
    verticalAlign: "top",
  },
});

function countryFlag(iso: string): string {
  if (!/^[A-Z]{2}$/.test(iso)) return "🌐";
  const a = 0x1f1e6 - 65;
  return String.fromCodePoint(a + iso.charCodeAt(0), a + iso.charCodeAt(1));
}

function formatRemaining(expiresAt: number, now: number): string {
  const diffMs = expiresAt - now;
  if (diffMs <= 0) return "expired";
  const mins = Math.round(diffMs / 60_000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return remMins > 0 ? `${hrs}h ${remMins}m` : `${hrs}h`;
}

function isSpoofedBotUa(ua: string | null): boolean {
  if (!ua) return false;
  return /googlebot|bingbot|chatgpt-user|gptbot|claudebot|applebot/i.test(ua);
}

export function TelemetryFirewallView(
  handle: Handle<{ tally: FireTallyResult; days: number }>,
) {
  return () => {
    const { tally, days } = handle.props;
    const now = Date.now();

    const rangeBar = (
      <Inline
        mix={css({
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: "0.5rem",
        })}
      >
        <div mix={pillRowStyles}>
          {tally.ok ? (
            <>
              <Badge>
                feeds: {tally.modes.feeds} · tripwire: {tally.modes.tripwire}
              </Badge>
              {tally.feeds.map((f) => (
                <Badge key={f.id}>
                  {f.label}: {f.entries.toLocaleString()} CIDRs
                </Badge>
              ))}
            </>
          ) : null}
        </div>
        <div mix={pillRowStyles}>
          {[
            { d: 1, label: "24h" },
            { d: 7, label: "7d" },
            { d: 14, label: "14d" },
            { d: 30, label: "30d" },
            { d: 90, label: "90d" },
          ].map((r) => (
            <a
              key={r.d}
              href={`/analytics?tab=firewall&days=${r.d}`}
              data-active={days === r.d ? "true" : "false"}
              mix={pillStyles}
            >
              {r.label}
            </a>
          ))}
        </div>
      </Inline>
    );

    if (!tally.ok) {
      return (
        <Stack mix={css({ gap: "0.9rem" })}>
          {rangeBar}
          <Notice tone="danger">
            Could not load FireOrb tally from hub: {tally.error}
          </Notice>
        </Stack>
      );
    }

    const maxNetworkBans = Math.max(1, ...tally.byNetwork.map((n) => n.bans));
    const maxCountryBans = Math.max(1, ...tally.byCountry.map((c) => c.bans));

    return (
      <Stack mix={css({ gap: "0.9rem" })}>
        {rangeBar}

        <div mix={kpiGridStyles}>
          <div mix={kpiCardStyles}>
            <span mix={kpiLabelStyles}>Blocked ({days}d)</span>
            <span mix={kpiValueStyles}>
              {tally.totalBlocked.toLocaleString()}
            </span>
            <span mix={kpiSubStyles}>
              {tally.todayBlocked.toLocaleString()} today
            </span>
          </div>
          <div mix={kpiCardStyles}>
            <span mix={kpiLabelStyles}>Active Bans</span>
            <span mix={kpiValueStyles}>
              {tally.activeBans.toLocaleString()}
            </span>
            <span mix={kpiSubStyles}>24h auto-ban on tripwire / 404 probe</span>
          </div>
          <div mix={kpiCardStyles}>
            <span mix={kpiLabelStyles}>Countries</span>
            <span mix={kpiValueStyles}>{tally.uniqueCountries}</span>
            <span mix={kpiSubStyles}>distinct origins banned</span>
          </div>
          <div mix={kpiCardStyles}>
            <span mix={kpiLabelStyles}>Networks / ASNs</span>
            <span mix={kpiValueStyles}>{tally.uniqueNetworks}</span>
            <span mix={kpiSubStyles}>
              {tally.asnDbReady
                ? "DB-IP ASN Lite active"
                : "ASN DB downloading…"}
            </span>
          </div>
        </div>

        <div mix={twoColStyles}>
          <Panel>
            <Stack mix={css({ gap: "0.55rem" })}>
              <Inline mix={css({ justifyContent: "space-between" })}>
                <strong>Top Networks / ASNs</strong>
                <span mix={kpiSubStyles}>bans · blocked hits</span>
              </Inline>
              {tally.byNetwork.length === 0 ? (
                <span mix={kpiSubStyles}>No active bans yet.</span>
              ) : (
                <div>
                  {tally.byNetwork.map((n) => {
                    const pct = Math.max(
                      4,
                      Math.round((n.bans / maxNetworkBans) * 100),
                    );
                    return (
                      <div key={`${n.asn ?? "x"}-${n.org}`} mix={barRowStyles}>
                        <Inline
                          mix={css({
                            justifyContent: "space-between",
                            gap: "0.5rem",
                            fontFamily: tokens.font.mono,
                            fontSize: "0.74rem",
                          })}
                        >
                          <span>
                            {n.org}
                            {n.asn ? (
                              <span mix={css({ color: tokens.muted })}>
                                {" "}
                                AS{n.asn}
                              </span>
                            ) : null}
                          </span>
                          <span mix={css({ whiteSpace: "nowrap" })}>
                            <strong>{n.bans}</strong>{" "}
                            <span mix={css({ color: tokens.muted })}>
                              · {n.hits.toLocaleString()}
                            </span>
                          </span>
                        </Inline>
                        <div mix={barTrackStyles}>
                          <div
                            style={`width:${pct}%;height:100%;background:#c2410c;border-radius:3px`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Stack>
          </Panel>

          <Panel>
            <Stack mix={css({ gap: "0.55rem" })}>
              <Inline mix={css({ justifyContent: "space-between" })}>
                <strong>Top Countries</strong>
                <span mix={kpiSubStyles}>bans · blocked hits</span>
              </Inline>
              {tally.byCountry.length === 0 ? (
                <span mix={kpiSubStyles}>No active bans yet.</span>
              ) : (
                <div>
                  {tally.byCountry.map((c) => {
                    const pct = Math.max(
                      4,
                      Math.round((c.bans / maxCountryBans) * 100),
                    );
                    return (
                      <div key={c.country} mix={barRowStyles}>
                        <Inline
                          mix={css({
                            justifyContent: "space-between",
                            gap: "0.5rem",
                            fontFamily: tokens.font.mono,
                            fontSize: "0.74rem",
                          })}
                        >
                          <span>
                            {countryFlag(c.country)} {c.country}
                          </span>
                          <span mix={css({ whiteSpace: "nowrap" })}>
                            <strong>{c.bans}</strong>{" "}
                            <span mix={css({ color: tokens.muted })}>
                              · {c.hits.toLocaleString()}
                            </span>
                          </span>
                        </Inline>
                        <div mix={barTrackStyles}>
                          <div
                            style={`width:${pct}%;height:100%;background:#1d4ed8;border-radius:3px`}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Stack>
          </Panel>
        </div>

        <div mix={twoColStyles}>
          <Panel>
            <Stack mix={css({ gap: "0.45rem" })}>
              <strong>Top Trigger Paths</strong>
              {tally.byPath.length === 0 ? (
                <span mix={kpiSubStyles}>No path triggers recorded.</span>
              ) : (
                <div>
                  {tally.byPath.map((p) => (
                    <div key={p.path} mix={barRowStyles}>
                      <Inline
                        mix={css({
                          justifyContent: "space-between",
                          gap: "0.5rem",
                          fontFamily: tokens.font.mono,
                          fontSize: "0.73rem",
                        })}
                      >
                        <span
                          mix={css({
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            maxWidth: "72%",
                          })}
                          title={p.path}
                        >
                          {p.path}
                        </span>
                        <span mix={css({ whiteSpace: "nowrap" })}>
                          <strong>{p.bans}</strong>{" "}
                          <span mix={css({ color: tokens.muted })}>
                            · {p.hits.toLocaleString()}
                          </span>
                        </span>
                      </Inline>
                    </div>
                  ))}
                </div>
              )}
            </Stack>
          </Panel>

          <Panel>
            <Stack mix={css({ gap: "0.45rem" })}>
              <strong>Ban Reasons</strong>
              {tally.byReason.length === 0 ? (
                <span mix={kpiSubStyles}>No active bans.</span>
              ) : (
                <div>
                  {tally.byReason.map((r) => (
                    <div key={r.reason} mix={barRowStyles}>
                      <Inline
                        mix={css({
                          justifyContent: "space-between",
                          gap: "0.5rem",
                          fontFamily: tokens.font.mono,
                          fontSize: "0.74rem",
                        })}
                      >
                        <span>{r.reason}</span>
                        <span>
                          <strong>{r.bans}</strong>{" "}
                          <span mix={css({ color: tokens.muted })}>
                            · {r.hits.toLocaleString()} hits
                          </span>
                        </span>
                      </Inline>
                    </div>
                  ))}
                </div>
              )}
            </Stack>
          </Panel>
        </div>

        <Panel>
          <Stack mix={css({ gap: "0.55rem" })}>
            <Inline mix={css({ justifyContent: "space-between" })}>
              <strong>Active Ban Tally ({tally.bans.length})</strong>
              <span mix={kpiSubStyles}>sorted by blocked hits</span>
            </Inline>
            <div mix={tableWrapStyles}>
              <table mix={tableStyles}>
                <thead>
                  <tr>
                    <th>IP</th>
                    <th>Location</th>
                    <th>Network / ASN</th>
                    <th>Reason</th>
                    <th>Trigger Path</th>
                    <th>User-Agent</th>
                    <th>Blocked</th>
                    <th>TTL</th>
                  </tr>
                </thead>
                <tbody>
                  {tally.bans.length === 0 ? (
                    <tr>
                      <td colSpan={8} mix={css({ color: tokens.muted })}>
                        No active bans right now.
                      </td>
                    </tr>
                  ) : (
                    tally.bans.map((b) => (
                      <tr key={b.ip}>
                        <td
                          mix={css({ whiteSpace: "nowrap", fontWeight: 600 })}
                        >
                          {b.ip}
                        </td>
                        <td mix={css({ whiteSpace: "nowrap" })}>
                          {b.country ? (
                            <>
                              {countryFlag(b.country)} {b.country}
                              {b.city ? ` · ${b.city}` : ""}
                            </>
                          ) : (
                            <span mix={css({ color: tokens.muted })}>—</span>
                          )}
                        </td>
                        <td>
                          {b.org ? (
                            <>
                              {b.org}
                              {b.asn ? (
                                <span mix={css({ color: tokens.muted })}>
                                  {" "}
                                  (AS{b.asn})
                                </span>
                              ) : null}
                            </>
                          ) : (
                            <span mix={css({ color: tokens.muted })}>—</span>
                          )}
                        </td>
                        <td mix={css({ whiteSpace: "nowrap" })}>
                          <Badge
                            mix={css(
                              b.reason === "http-probing-404"
                                ? { background: "#fef3c7", color: "#92400e" }
                                : b.reason === "tripwire"
                                  ? { background: "#fde8e8", color: "#9b1c1c" }
                                  : {},
                            )}
                          >
                            {b.reason}
                          </Badge>
                        </td>
                        <td
                          mix={css({
                            maxWidth: "220px",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                          })}
                          title={b.path ?? ""}
                        >
                          {b.path ?? "—"}
                        </td>
                        <td
                          mix={css({
                            maxWidth: "220px",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                            whiteSpace: "nowrap",
                            color: isSpoofedBotUa(b.user_agent)
                              ? "#9b1c1c"
                              : tokens.muted,
                          })}
                          title={b.user_agent ?? ""}
                        >
                          {b.user_agent ?? "—"}
                        </td>
                        <td
                          mix={css({
                            textAlign: "right",
                            fontWeight: 700,
                            whiteSpace: "nowrap",
                          })}
                        >
                          {b.hits.toLocaleString()}
                        </td>
                        <td
                          mix={css({
                            whiteSpace: "nowrap",
                            color: tokens.muted,
                          })}
                        >
                          {formatRemaining(b.expires_at, now)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </Stack>
        </Panel>

        <div
          mix={css({
            fontFamily: tokens.font.mono,
            fontSize: "0.7rem",
            color: tokens.muted,
          })}
        >
          <a
            href={GEO_ATTRIBUTION.href}
            target="_blank"
            rel="noopener noreferrer"
            mix={css({ color: tokens.muted })}
          >
            {GEO_ATTRIBUTION.text}
          </a>
        </div>
      </Stack>
    );
  };
}
