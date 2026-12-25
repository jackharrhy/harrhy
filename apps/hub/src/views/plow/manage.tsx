import {
  Badge,
  Button,
  Checkbox,
  Input,
  Notice,
  Panel,
  Stack,
  Textarea,
} from "@harrhy/ui/native";
import { checkboxLabelStyles } from "@harrhy/ui/recipes";
import { space } from "@harrhy/ui/spacing";
import { tokens } from "@harrhy/ui/theme";
import { css, type RemixNode } from "remix/component";
import type { PlowManageSnapshot } from "../../orbs/plow/store.ts";
import type { PlowOutboxMessage } from "../../plow/nightmail.ts";
import { plowRoutes } from "../../plow/routes.ts";
import { PlowShell, SITE_TITLE, type PlowPublicSource } from "./shell.tsx";

const manageStyles = css({
  width: "min(64rem, 100%)",
  margin: "0 auto",
  padding: `${space(3)} ${space(2)} ${space(6)}`,
  boxSizing: "border-box",
  display: "grid",
  gap: space(2),
  "& h1": { margin: 0, fontSize: "1.375rem" },
  "& h2": { margin: `0 0 ${space(1)}`, fontSize: "1rem" },
  "& table": {
    width: "100%",
    borderCollapse: "collapse",
    fontSize: "0.8125rem",
  },
  "& th, & td": {
    textAlign: "left",
    padding: `${space(0.5)} ${space(0.75)}`,
    borderBottom: `1px solid ${tokens.border}`,
    verticalAlign: "top",
  },
  "& th": { color: tokens.muted, fontWeight: 600 },
  "& a": { color: tokens.accent },
});

const manageHeaderStyles = css({
  display: "flex",
  alignItems: "baseline",
  gap: "1rem",
  flexWrap: "wrap",
  "& a": { marginLeft: "auto" },
});
const faintStyles = css({ opacity: 0.7 });
const dimStyles = css({ opacity: 0.8 });
const flushStyles = css({ margin: 0 });
const gapAboveStyles = css({ marginTop: "1rem" });
const smallGapAboveStyles = css({ marginTop: "0.75rem" });
const preWrapStyles = css({ whiteSpace: "pre-wrap" });
const draftBodyStyles = css({
  whiteSpace: "pre-wrap",
  margin: 0,
  opacity: 0.85,
});

function formatTime(ms: number | null | undefined): string {
  return ms ? new Date(ms).toISOString().replace("T", " ").slice(0, 16) : "—";
}

export function renderPlowManagePage(props: {
  actor: string;
  snapshot: PlowManageSnapshot;
  sources: readonly PlowPublicSource[];
  outbox: readonly PlowOutboxMessage[] | null;
  notice: string | null;
  error: string | null;
}): RemixNode {
  const { snapshot } = props;
  const caps = snapshot.capabilities;
  const counts = { pending: 0, confirmed: 0, unsubscribed: 0 } as Record<
    string,
    number
  >;
  for (const s of snapshot.subscribers)
    counts[s.subscriber_state] = (counts[s.subscriber_state] ?? 0) + 1;
  const drafts = snapshot.campaigns.filter((c) => c.campaign_state === "draft");

  return (
    <PlowShell title={`Manage · ${SITE_TITLE}`}>
      <main mix={[manageStyles]}>
        <header mix={[manageHeaderStyles]}>
          <h1>Where the Plow</h1>
          <span mix={[faintStyles]}>Signed in as {props.actor}</span>
          <a href={plowRoutes.home.href()}>Map</a>
        </header>
        {props.notice ? <Notice tone="success">{props.notice}</Notice> : null}
        {props.error ? <Notice tone="danger">{props.error}</Notice> : null}

        <Panel>
          <h2>Feeds</h2>
          <table>
            <thead>
              <tr>
                <th>Source</th>
                <th>Health</th>
                <th>Vehicles (last poll)</th>
                <th>Last success (UTC)</th>
              </tr>
            </thead>
            <tbody>
              {props.sources.map((s) => (
                <tr>
                  <td>{s.name}</td>
                  <td>
                    <Badge>{s.health}</Badge>
                  </td>
                  <td>{String(s.vehicleCount)}</td>
                  <td>{formatTime(s.lastSuccessAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>

        {caps.sendCampaigns ? (
          <Panel>
            <h2>Campaigns</h2>
            <p mix={[dimStyles]}>
              Sent through Nightmail to the {String(counts.confirmed ?? 0)}{" "}
              confirmed subscribers.
            </p>
            <form method="post" action={plowRoutes.manageAction.href()}>
              <input type="hidden" name="intent" value="draft" />
              <Stack>
                <Input
                  name="subject"
                  required
                  placeholder="Subject"
                  aria-label="Subject"
                />
                <Textarea
                  name="body"
                  required
                  rows={6}
                  placeholder="Plain text. Blank lines become paragraphs."
                  aria-label="Body"
                />
                <Button type="submit" variant="secondary">
                  Save draft
                </Button>
              </Stack>
            </form>
            {drafts.map((c) => (
              <form
                method="post"
                action={plowRoutes.manageAction.href()}
                mix={[gapAboveStyles]}
              >
                <input type="hidden" name="intent" value="send" />
                <input type="hidden" name="campaign_id" value={c.campaign_id} />
                <Stack>
                  <strong>{c.campaign_subject}</strong>
                  <pre mix={[draftBodyStyles]}>{c.campaign_body}</pre>
                  <Input
                    name="consent_source"
                    value="Double opt-in signup on plow.harrhy.xyz (formerly plow.jackharrhy.dev), plus people who signed up on the 2026 where-the-plow form"
                    aria-label="Consent source"
                  />
                  <label mix={[checkboxLabelStyles]}>
                    <Checkbox name="confirm_send" />
                    <span>
                      Everyone on this list agreed to this mail. Send it now.
                    </span>
                  </label>
                  <Button type="submit" variant="primary">
                    Send campaign
                  </Button>
                </Stack>
              </form>
            ))}
            <table mix={[gapAboveStyles]}>
              <thead>
                <tr>
                  <th>Subject</th>
                  <th>State</th>
                  <th>Recipients</th>
                  <th>Sent (UTC)</th>
                </tr>
              </thead>
              <tbody>
                {snapshot.campaigns.map((c) => (
                  <tr>
                    <td>{c.campaign_subject}</td>
                    <td>
                      <Badge>{c.campaign_state}</Badge>
                      {c.last_error ? (
                        <div mix={[dimStyles]}>{c.last_error}</div>
                      ) : null}
                    </td>
                    <td>
                      {c.recipient_count === null
                        ? "—"
                        : String(c.recipient_count)}
                    </td>
                    <td>{formatTime(c.sent_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        ) : null}

        {caps.manageSubscribers ? (
          <Panel>
            <h2>
              Subscribers ({String(counts.confirmed ?? 0)} confirmed ·{" "}
              {String(counts.pending ?? 0)} pending ·{" "}
              {String(counts.unsubscribed ?? 0)} unsubscribed)
            </h2>
            <details>
              <summary>Import the legacy where-the-plow signup list</summary>
              <form
                method="post"
                action={plowRoutes.manageAction.href()}
                mix={[smallGapAboveStyles]}
              >
                <input type="hidden" name="intent" value="import" />
                <Stack>
                  <p mix={[dimStyles, flushStyles]}>
                    Paste <code>data/signups.csv</code> from{" "}
                    <code>uv run python cli.py signups</code> in where-the-plow
                    (or any CSV with an <code>email</code> column, or a JSON
                    array). Anyone who already unsubscribed is skipped.
                  </p>
                  <Input
                    name="source"
                    required
                    value="Signed up on the where-the-plow welcome form to hear about plow alerts (2026)"
                    aria-label="Where consent came from"
                  />
                  <Textarea
                    name="list"
                    rows={6}
                    required
                    aria-label="Signup list"
                  />
                  <Button type="submit" variant="secondary">
                    Import
                  </Button>
                </Stack>
              </form>
            </details>
            <table mix={[gapAboveStyles]}>
              <thead>
                <tr>
                  <th>Email</th>
                  <th>State</th>
                  <th>Interests</th>
                  <th>Joined (UTC)</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {snapshot.subscribers.map((s) => (
                  <tr>
                    <td>
                      {s.email}
                      {s.display_name ? (
                        <div mix={[faintStyles]}>{s.display_name}</div>
                      ) : null}
                    </td>
                    <td>
                      <Badge>{s.subscriber_state}</Badge>
                    </td>
                    <td>
                      {[
                        s.wants_plow_alerts ? "alerts" : null,
                        s.wants_projects ? "projects" : null,
                        s.wants_siliconharbour ? "siliconharbour" : null,
                      ]
                        .filter(Boolean)
                        .join(", ")}
                    </td>
                    <td>{formatTime(s.created_at)}</td>
                    <td>
                      <form
                        method="post"
                        action={plowRoutes.manageAction.href()}
                      >
                        <input
                          type="hidden"
                          name="intent"
                          value="delete_subscriber"
                        />
                        <input
                          type="hidden"
                          name="subscriber_id"
                          value={s.subscriber_id}
                        />
                        <Button type="submit" variant="quiet">
                          Delete
                        </Button>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Panel>
        ) : null}

        {caps.isSuperadmin ? (
          <Panel>
            <h2>Access</h2>
            <table>
              <tbody>
                {snapshot.access.map((t) => (
                  <tr>
                    <td>{t.subject_id}</td>
                    <td>{t.relation}</td>
                    <td>
                      {t.relation === "manage_subscribers" ||
                      t.relation === "send_campaigns" ? (
                        <form
                          method="post"
                          action={plowRoutes.manageAction.href()}
                        >
                          <input type="hidden" name="intent" value="revoke" />
                          <input
                            type="hidden"
                            name="did"
                            value={t.subject_id}
                          />
                          <input
                            type="hidden"
                            name="relation"
                            value={t.relation}
                          />
                          <Button type="submit" variant="quiet">
                            Revoke
                          </Button>
                        </form>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <form
              method="post"
              action={plowRoutes.manageAction.href()}
              mix={[smallGapAboveStyles]}
            >
              <input type="hidden" name="intent" value="grant" />
              <Stack>
                <Input
                  name="did"
                  required
                  placeholder="did:plc:…"
                  aria-label="DID"
                />
                <select name="relation" aria-label="Role">
                  <option value="manage_subscribers">Manage subscribers</option>
                  <option value="send_campaigns">Send campaigns</option>
                </select>
                <Button type="submit" variant="secondary">
                  Grant
                </Button>
              </Stack>
            </form>
          </Panel>
        ) : null}

        {props.outbox ? (
          <Panel>
            <h2>Dev outbox (Nightmail not configured)</h2>
            {props.outbox.length === 0 ? (
              <p mix={[faintStyles]}>Nothing sent yet.</p>
            ) : null}
            {[...props.outbox]
              .toReversed()
              .slice(0, 20)
              .map((m) => (
                <details>
                  <summary>
                    {m.kind} {m.to ?? ""} {m.subject ?? ""} · {formatTime(m.at)}
                  </summary>
                  <pre mix={[preWrapStyles]}>{m.body}</pre>
                </details>
              ))}
          </Panel>
        ) : null}

        <Panel>
          <h2>Audit log</h2>
          <table>
            <tbody>
              {snapshot.audit.map((a) => (
                <tr>
                  <td>{formatTime(a.created_at)}</td>
                  <td>{a.action}</td>
                  <td>{a.actor_did}</td>
                  <td>{a.entity_kind}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
      </main>
    </PlowShell>
  );
}
