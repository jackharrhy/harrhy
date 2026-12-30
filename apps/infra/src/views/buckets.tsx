import type {
  BucketDescriptor,
  BucketListResult,
  BucketScanResult,
} from "@harrhy/orbit/buckets";
import { formatBytes } from "@harrhy/orbit/std";
import {
  Badge,
  Button,
  ButtonLink,
  Inline,
  Input,
  Panel,
  Stack,
  Text,
} from "@harrhy/ui/native";
import { tokens } from "@harrhy/ui/theme";
import { css, type Handle } from "remix/component";
import { tableStyles } from "../components/events-table.tsx";
import type { InspectResult } from "../hub-inspect.ts";

const scrollStyles = css({ overflow: "auto", maxWidth: "100%" });
const monoStyles = css({
  fontFamily: tokens.font.mono,
  fontSize: "0.78rem",
});
const linkStyles = css({
  color: tokens.ink,
  fontWeight: 600,
  textDecoration: "none",
  "&:hover": { textDecoration: "underline" },
});
const inlineFormStyles = css({
  display: "inline-flex",
  alignItems: "center",
  gap: "0.35rem",
  flexWrap: "wrap",
});

export function BucketsIndexView(
  handle: Handle<{ buckets: InspectResult<BucketDescriptor[]> }>,
) {
  return () => {
    const { buckets } = handle.props;
    return (
      <Stack mix={css({ gap: "1rem" })}>
        <Panel>
          <Stack mix={css({ gap: "0.6rem" })}>
            <Inline
              mix={css({ justifyContent: "space-between", flexWrap: "wrap" })}
            >
              <strong>Storage Buckets</strong>
              <Text tone="muted">
                VPS local R2 + remote VersityGW buckets across hub &amp; infra
              </Text>
            </Inline>
            {!buckets.ok ? (
              <Text tone="muted">{`Could not load buckets: ${buckets.error}`}</Text>
            ) : (
              <div mix={scrollStyles}>
                <table mix={tableStyles}>
                  <thead>
                    <tr>
                      <th>Bucket</th>
                      <th>Binding</th>
                      <th>Tier</th>
                      <th>Worker</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {buckets.data.map((b) => (
                      <tr key={`${b.worker}:${b.bucketName}`}>
                        <td mix={monoStyles}>
                          <a
                            href={`/buckets/${encodeURIComponent(b.bucketName)}`}
                            mix={linkStyles}
                          >
                            {b.bucketName}
                          </a>
                        </td>
                        <td mix={monoStyles}>{b.binding}</td>
                        <td>
                          <Badge>{b.tier}</Badge>
                        </td>
                        <td mix={monoStyles}>{b.worker}</td>
                        <td>{b.bound ? "bound" : "unbound"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Stack>
        </Panel>
      </Stack>
    );
  };
}

export function BucketDetailView(
  handle: Handle<{
    bucketName: string;
    prefix: string;
    match: string;
    listResult: InspectResult<BucketListResult> | null;
    scanResult: InspectResult<BucketScanResult> | null;
  }>,
) {
  return () => {
    const { bucketName, prefix, match, listResult, scanResult } = handle.props;
    const encodedBucket = encodeURIComponent(bucketName);
    const activeResult = match ? scanResult : listResult;
    const objects = activeResult?.ok ? activeResult.data.objects : [];
    const prefixes = !match && listResult?.ok ? listResult.data.prefixes : [];
    const truncated = activeResult?.ok ? activeResult.data.truncated : false;
    const cursor = activeResult?.ok ? activeResult.data.cursor : null;
    const actionHref = `/buckets/${encodedBucket}/action`;

    const buildHref = (extra: Record<string, string>) => {
      const qs = new URLSearchParams();
      if (extra.prefix) qs.set("prefix", extra.prefix);
      if (extra.match) qs.set("match", extra.match);
      if (extra.cursor) qs.set("cursor", extra.cursor);
      const s = qs.toString();
      return `/buckets/${encodedBucket}${s ? `?${s}` : ""}`;
    };

    const crumbs = prefix
      .split("/")
      .filter(Boolean)
      .map((seg, idx, arr) => ({
        label: seg,
        prefix: `${arr.slice(0, idx + 1).join("/")}/`,
      }));

    return (
      <Stack mix={css({ gap: "1rem" })}>
        <Panel>
          <Stack mix={css({ gap: "0.75rem" })}>
            <Inline
              mix={css({ justifyContent: "space-between", flexWrap: "wrap" })}
            >
              <Inline mix={css({ gap: "0.45rem", flexWrap: "wrap" })}>
                <a href="/buckets" mix={linkStyles}>
                  Buckets
                </a>
                <span>/</span>
                <a href={`/buckets/${encodedBucket}`} mix={linkStyles}>
                  {bucketName}
                </a>
                {crumbs.map((c) => (
                  <>
                    <span>/</span>
                    <a
                      key={c.prefix}
                      href={buildHref({ prefix: c.prefix })}
                      mix={linkStyles}
                    >
                      {c.label}
                    </a>
                  </>
                ))}
              </Inline>
              {scanResult?.ok ? (
                <Text tone="muted">
                  {`Scanned ${scanResult.data.scannedKeys} keys, matched ${scanResult.data.objects.length}`}
                </Text>
              ) : null}
            </Inline>

            <form
              method="get"
              action={`/buckets/${encodedBucket}`}
              mix={inlineFormStyles}
            >
              <Input
                name="prefix"
                value={prefix}
                placeholder="prefix (e.g. harrhy/)"
              />
              <Input
                name="match"
                value={match}
                placeholder="regex scan (e.g. \d{13}-[0-9a-f]{8}-)"
              />
              <Button type="submit" variant="primary">
                {match ? "Scan" : "Filter"}
              </Button>
              {prefix || match ? (
                <ButtonLink variant="quiet" href={`/buckets/${encodedBucket}`}>
                  Reset
                </ButtonLink>
              ) : null}
            </form>
          </Stack>
        </Panel>

        <Panel>
          <Stack mix={css({ gap: "0.6rem" })}>
            {activeResult && !activeResult.ok ? (
              <Text tone="muted">{`Error: ${activeResult.error}`}</Text>
            ) : objects.length === 0 && prefixes.length === 0 ? (
              <Text tone="muted">No objects matched.</Text>
            ) : (
              <div mix={scrollStyles}>
                <table mix={tableStyles}>
                  <thead>
                    <tr>
                      <th>Key</th>
                      <th>Size</th>
                      <th>Content-Type</th>
                      <th>Uploaded</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {prefixes.map((p) => (
                      <tr key={`dir:${p}`}>
                        <td colSpan={5} mix={monoStyles}>
                          <a href={buildHref({ prefix: p })} mix={linkStyles}>
                            {p}
                          </a>
                        </td>
                      </tr>
                    ))}
                    {objects.map((obj) => {
                      const dlHref = `/api/buckets/${encodedBucket}/object?key=${encodeURIComponent(obj.key)}`;
                      const previewHref = `${dlHref}&inline=1`;
                      return (
                        <tr key={obj.key}>
                          <td mix={monoStyles}>{obj.key}</td>
                          <td mix={monoStyles}>{formatBytes(obj.size)}</td>
                          <td mix={monoStyles}>{obj.contentType ?? "-"}</td>
                          <td mix={monoStyles}>{obj.uploaded.slice(0, 19)}</td>
                          <td>
                            <Inline
                              mix={css({ gap: "0.4rem", flexWrap: "wrap" })}
                            >
                              <ButtonLink variant="quiet" href={dlHref}>
                                Download
                              </ButtonLink>
                              <ButtonLink
                                variant="quiet"
                                href={previewHref}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                Preview
                              </ButtonLink>
                              <details>
                                <summary style="cursor:pointer;font-size:0.74rem;padding:0.15rem 0.4rem">
                                  Rename
                                </summary>
                                <form
                                  method="post"
                                  action={actionHref}
                                  mix={inlineFormStyles}
                                  style="margin-top:0.35rem"
                                >
                                  <input type="hidden" name="op" value="move" />
                                  <input
                                    type="hidden"
                                    name="from"
                                    value={obj.key}
                                  />
                                  <input
                                    type="hidden"
                                    name="return_prefix"
                                    value={prefix}
                                  />
                                  <Input
                                    name="to"
                                    value={obj.key}
                                    aria-label="New key"
                                  />
                                  <Button type="submit" variant="primary">
                                    Move
                                  </Button>
                                </form>
                              </details>
                              <form method="post" action={actionHref}>
                                <input type="hidden" name="op" value="delete" />
                                <input
                                  type="hidden"
                                  name="key"
                                  value={obj.key}
                                />
                                <input
                                  type="hidden"
                                  name="return_prefix"
                                  value={prefix}
                                />
                                <Button type="submit" variant="quiet">
                                  Delete
                                </Button>
                              </form>
                            </Inline>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {truncated && cursor ? (
              <Inline>
                <ButtonLink
                  variant="primary"
                  href={buildHref({ prefix, match, cursor })}
                >
                  Next page →
                </ButtonLink>
              </Inline>
            ) : null}
          </Stack>
        </Panel>
      </Stack>
    );
  };
}
