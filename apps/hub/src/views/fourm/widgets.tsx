import { renderToString } from "remix/component/server";
import sanitize from "sanitize-html";
import { LocalTime } from "./time.tsx";
import { unsafeHTML } from "remix/component";
import type { Handle } from "remix/component";
import type { Member, Row } from "../../fourm/types.ts";

const GUESTBOOK_HTML_OPTIONS: sanitize.IOptions = {
  allowedTags: [
    "a",
    "abbr",
    "acronym",
    "aside",
    "audio",
    "b",
    "blockquote",
    "br",
    "center",
    "cite",
    "code",
    "del",
    "details",
    "dfn",
    "div",
    "em",
    "figcaption",
    "figure",
    "footer",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "header",
    "hr",
    "i",
    "img",
    "ins",
    "kbd",
    "li",
    "mark",
    "marquee",
    "nav",
    "ol",
    "p",
    "pre",
    "q",
    "s",
    "section",
    "small",
    "span",
    "strong",
    "sub",
    "summary",
    "sup",
    "table",
    "tbody",
    "td",
    "tfoot",
    "th",
    "thead",
    "time",
    "tr",
    "u",
    "ul",
    "video",
  ],
  allowedAttributes: {
    "*": ["class", "title", "dir", "lang"],
    a: ["href", "title", "target", "rel"],
    img: ["src", "alt", "width", "height", "loading"],
    video: ["src", "controls", "width", "height", "loop", "muted", "poster"],
    audio: ["src", "controls", "loop", "muted"],
    td: ["colspan", "rowspan"],
    th: ["colspan", "rowspan"],
    time: ["datetime"],
    marquee: ["direction", "behavior", "scrollamount"],
    details: ["open"],
  },
  allowedSchemes: ["http", "https", "mailto"],
  allowProtocolRelative: false,
};

function sanitizeGuestbookHtml(raw: string): string {
  return sanitize(raw, GUESTBOOK_HTML_OPTIONS);
}

const guestbookStyles =
  "\n      @layer base {\n        * { box-sizing: border-box; margin: 0; }\n        body {\n          font-family: Verdana, Tahoma, Arial, sans-serif;\n          font-size: 13px;\n          background: #ffffee;\n          color: #333;\n          padding: 10px;\n          line-height: 1.4;\n        }\n        h2 { font-size: 14px; margin-bottom: 8px; color: #000; }\n        a { color: #0000ee; }\n        a:visited { color: #551a8b; }\n        .gb-entry { border-bottom: 1px dashed #ccc; padding: 6px 0; }\n        .gb-entry:last-child { border-bottom: none; }\n        .gb-meta { font-size: 11px; color: #666; display: flex; align-items: center; gap: 6px; }\n        .gb-date { color: #999; }\n        .gb-message { margin-top: 2px; word-break: break-word; white-space: pre-wrap; font-family: monospace; }\n        .gb-empty { color: #999; font-style: italic; }\n        .gb-inline { display: inline; }\n        .gb-delete {\n          background: none; border: none; color: #cc0000;\n          cursor: pointer; font-size: 11px; padding: 0; text-decoration: underline;\n        }\n        .gb-form { margin-top: 10px; border-top: 2px solid #ccc; padding-top: 8px; }\n        .gb-form textarea { width: 100%; font: inherit; border: 2px inset #ccc; padding: 4px; resize: vertical; }\n        .gb-form button { margin-top: 4px; font: inherit; border: 2px outset #ccc; background: #eee; padding: 3px 10px; cursor: pointer; }\n        .gb-signin { color: #999; margin-top: 10px; font-size: 12px; }\n        .gb-signin a { color: #0000ee; }\n      }\n      ";
function GuestbookEntries(
  handle: Handle<{ owner: Row; entries: Row[]; member: Member | null }>,
) {
  return () => (
    <>
      {handle.props.entries.length ? (
        handle.props.entries.map((entry) => {
          const encodedEntryUser = encodeURIComponent(String(entry.username));
          const encodedOwner = encodeURIComponent(
            String(handle.props.owner.username),
          );
          const canDelete = Boolean(
            handle.props.member &&
            (handle.props.member.id === handle.props.owner.id ||
              handle.props.member.is_admin),
          );
          return (
            <div class="gb-entry" id={`gb-entry-${entry.id}`}>
              <p class="gb-meta">
                <a href={`/u/${encodedEntryUser}`} target="_parent">
                  <strong>{entry.display_name}</strong>
                </a>
                <span class="gb-date">
                  <LocalTime value={entry.created_at} />
                </span>
                {canDelete ? (
                  <form
                    method="post"
                    action={`/u/${encodedOwner}/guestbook/${entry.id}/delete`}
                    class="gb-inline"
                    hx-post={`/u/${encodedOwner}/guestbook/${entry.id}/delete`}
                    hx-target="#gb-entries"
                    hx-swap="innerHTML"
                    hx-confirm="Delete this entry?"
                  >
                    <button type="submit" class="gb-delete">
                      x
                    </button>
                  </form>
                ) : null}
              </p>
              <p class="gb-message">{entry.message}</p>
            </div>
          );
        })
      ) : (
        <p class="gb-empty">no entries yet. be the first to sign!</p>
      )}
    </>
  );
}
function Guestbook(
  handle: Handle<{ owner: Row; entries: Row[]; member: Member | null }>,
) {
  return () => {
    const encodedOwner = encodeURIComponent(
      String(handle.props.owner.username),
    );
    const safeOwnerCss = String(handle.props.owner.guestbook_css ?? "").replace(
      /<\/style/gi,
      "<\\/style",
    );
    return (
      <html>
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{handle.props.owner.display_name}'s guestbook</title>
          <script type="module" src="/assets/fourm-htmx.js" />
          <style innerHTML={unsafeHTML(guestbookStyles + safeOwnerCss)} />
        </head>
        <body>
          <h2>{handle.props.owner.display_name}'s guestbook</h2>
          {handle.props.member ? (
            <form
              class="gb-form"
              method="post"
              action={`/u/${encodedOwner}/guestbook`}
              hx-post={`/u/${encodedOwner}/guestbook`}
              hx-target="#gb-entries"
              hx-swap="innerHTML"
              hx-on--after-request="if(event.detail.successful) this.reset()"
            >
              <textarea
                name="message"
                rows={3}
                maxLength={500}
                placeholder="sign the guestbook..."
                required
              />
              <button type="submit">sign</button>
            </form>
          ) : (
            <p class="gb-signin">
              <a href="/login" target="_parent">
                sign in
              </a>{" "}
              to leave a message
            </p>
          )}
          <div id="gb-entries">
            <GuestbookEntries {...handle.props} />
          </div>
        </body>
      </html>
    );
  };
}
export async function guestbookDocument(props: {
  owner: Row;
  entries: Row[];
  member: Member | null;
}) {
  const html =
    "<!doctype html>" + (await renderToString(<Guestbook {...props} />));
  const end = html.lastIndexOf("</body>");
  const safeCustomHtml = sanitizeGuestbookHtml(
    String(props.owner.guestbook_html ?? ""),
  );
  return html.slice(0, end) + safeCustomHtml + html.slice(end);
}

export function renderGuestbookEntriesHtml(props: {
  owner: Row;
  entries: Row[];
  member: Member | null;
}): Promise<string> {
  return renderToString(
    <GuestbookEntries
      owner={props.owner}
      entries={props.entries}
      member={props.member}
    />,
  );
}

export function GuestbookUniverse(handle: Handle<{ members: Row[] }>) {
  return () => (
    <>
      <h1>Guestbooks</h1>
      <ul>
        {handle.props.members.map((m) => (
          <li>
            <a href={`/u/${encodeURIComponent(String(m.username))}/guestbook`}>
              {m.display_name || m.username}'s guestbook
            </a>
          </li>
        ))}
      </ul>
    </>
  );
}
