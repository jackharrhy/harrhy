import { css, type Handle } from "remix/component";
import { pluginFormStyles } from "../shared-styles.ts";
import type { GuestbookEntryRow } from "./orb.ts";

const guestbookListStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.85rem",
  margin: "1rem 0 1.5rem",
  maxWidth: "36rem",
  "& article": {
    padding: "0.85rem 1rem",
    border: "1px solid currentColor",
    borderRadius: "5px",
  },
  "& header": {
    display: "flex",
    justifyContent: "space-between",
    gap: "0.5rem",
    fontSize: "0.84rem",
    marginBottom: "0.35rem",
    opacity: 0.85,
  },
  "& p": {
    margin: 0,
    whiteSpace: "pre-wrap",
    lineHeight: 1.5,
  },
});

export function GuestbookPublic(
  handle: Handle<{
    props: Record<string, string>;
    ctx: {
      routeId: string;
      searchParams?: URLSearchParams;
      guestbookEntries?: GuestbookEntryRow[];
    };
  }>,
) {
  return () => {
    const { props, ctx } = handle.props;
    const heading = props.heading || "Guestbook";
    const placeholder = props.placeholder || "Leave a note…";
    const signed = ctx.searchParams?.get("guestbookSigned") === "1";
    const err = ctx.searchParams?.get("guestbookError") ?? "";
    const returnTo = ctx.routeId === "home" ? "/" : `/${ctx.routeId}`;
    const approved = (ctx.guestbookEntries ?? []).filter(
      (e) => e.status === "approved",
    );
    return (
      <section>
        <form
          method="post"
          action="/_plugins/guestbook/sign"
          mix={pluginFormStyles}
        >
          <h3>{heading}</h3>
          {signed && (
            <div className="plugin-notice" role="status">
              Thanks for signing! Your note will appear once approved.
            </div>
          )}
          {err && (
            <div className="plugin-notice" role="alert">
              {err}
            </div>
          )}
          <input type="hidden" name="returnTo" value={returnTo} />
          <label className="hp-field" aria-hidden="true">
            Leave this blank
            <input type="text" name="_hp" tabIndex={-1} autoComplete="off" />
          </label>
          <label>
            Your name
            <input type="text" name="author" required maxLength={80} />
          </label>
          <label>
            Website (optional)
            <input
              type="url"
              name="website"
              placeholder="https://"
              maxLength={200}
            />
          </label>
          <label>
            Note
            <textarea
              name="message"
              rows={3}
              required
              maxLength={1000}
              placeholder={placeholder}
            />
          </label>
          <button type="submit">Sign guestbook</button>
        </form>

        {approved.length > 0 && (
          <div mix={guestbookListStyles}>
            {approved.map((entry) => (
              <article key={entry.id}>
                <header>
                  <strong>
                    {entry.website ? (
                      <a
                        href={entry.website}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        {entry.author}
                      </a>
                    ) : (
                      entry.author
                    )}
                  </strong>
                  <span>
                    {new Date(entry.created_at).toLocaleDateString("en-CA")}
                  </span>
                </header>
                <p>{entry.message}</p>
              </article>
            ))}
          </div>
        )}
      </section>
    );
  };
}
