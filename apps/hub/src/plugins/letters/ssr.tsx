import { css, type Handle } from "remix/component";
import { pluginFormStyles } from "../shared-styles.ts";
import {
  LETTER_FONTS,
  type LetterIssueRow,
  type LetterSettingsView,
  type LetterSubmissionRow,
} from "./orb.ts";

export interface PublicLettersData {
  settings: LetterSettingsView;
  issues: LetterIssueRow[];
  submissions: LetterSubmissionRow[];
}

const lettersSectionStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "2rem",
  maxWidth: "42rem",
  "& .letter-closed": {
    padding: "1.1rem 1.3rem",
    border: "1px solid currentColor",
    borderRadius: "6px",
    opacity: 0.85,
  },
  "& .issue-card": {
    padding: "1.25rem 1.4rem",
    border: "1px solid currentColor",
    borderRadius: "6px",
    display: "flex",
    flexDirection: "column",
    gap: "1rem",
  },
  "& .issue-header": {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "baseline",
    gap: "0.75rem",
    flexWrap: "wrap",
  },
  "& .issue-header h3": {
    margin: 0,
    fontSize: "1.25rem",
  },
  "& .issue-date": {
    fontSize: "0.84rem",
    opacity: 0.72,
  },
  "& .letter-quote": {
    margin: 0,
    padding: "0.85rem 1rem",
    borderLeft: "2px solid currentColor",
    display: "flex",
    flexDirection: "column",
    gap: "0.4rem",
  },
  "& .letter-quote[data-font='handwritten']": {
    fontFamily: "'Caveat', 'Bradley Hand', cursive",
    fontSize: "1.18rem",
  },
  "& .letter-quote[data-font='book']": {
    fontFamily: "'EB Garamond', Georgia, serif",
    fontSize: "1.05rem",
  },
  "& .letter-quote[data-font='plain']": {
    fontFamily: "system-ui, -apple-system, sans-serif",
    fontSize: "0.95rem",
  },
  "& .letter-quote p": {
    margin: 0,
    whiteSpace: "pre-wrap",
    lineHeight: 1.55,
  },
  "& .letter-quote footer": {
    fontSize: "0.85rem",
    opacity: 0.78,
  },
  "& .steve-reply": {
    whiteSpace: "pre-wrap",
    lineHeight: 1.65,
    margin: 0,
  },
  "& .checkbox-row": {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: "0.5rem",
    fontSize: "0.86rem",
  },
  "& .checkbox-row input": {
    width: "auto",
  },
});

const FONT_LABELS: Record<(typeof LETTER_FONTS)[number], string> = {
  handwritten: "Handwritten",
  book: "Book serif",
  plain: "Plain",
};

export function LettersPublic(
  handle: Handle<{
    props: Record<string, string>;
    ctx: {
      routeId: string;
      searchParams?: URLSearchParams;
      letters?: PublicLettersData;
    };
  }>,
) {
  return () => {
    const { props, ctx } = handle.props;
    const heading = props.heading || "Write a letter to Steve";
    const sent = ctx.searchParams?.get("letterSent") === "1";
    const err = ctx.searchParams?.get("letterError") ?? "";
    const returnTo = ctx.routeId === "home" ? "/" : `/${ctx.routeId}`;
    const data = ctx.letters;
    const isEnabled = data?.settings.is_enabled ?? false;
    const publishedIssues = (data?.issues ?? []).filter(
      (i) => i.state === "published",
    );
    const submissionsByIssue = new Map<string, LetterSubmissionRow[]>();
    for (const sub of data?.submissions ?? []) {
      if (sub.state !== "published" || sub.can_publish !== 1 || !sub.issue_id) {
        continue;
      }
      const list = submissionsByIssue.get(sub.issue_id) ?? [];
      list.push(sub);
      submissionsByIssue.set(sub.issue_id, list);
    }

    return (
      <section mix={lettersSectionStyles}>
        {isEnabled ? (
          <form
            method="post"
            action="/_plugins/letters/submit"
            mix={pluginFormStyles}
          >
            <h2>{heading}</h2>
            {sent && (
              <div className="plugin-notice" role="status">
                Letter received. Thanks for writing!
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
              <input type="text" name="author" required maxLength={120} />
            </label>
            <label>
              Email (optional, kept private for Steve)
              <input type="email" name="email" maxLength={200} />
            </label>
            <label>
              Paper &amp; pen style
              <select name="fontKey" value="handwritten">
                {LETTER_FONTS.map((key) => (
                  <option key={key} value={key}>
                    {FONT_LABELS[key]}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Your letter
              <textarea
                name="body"
                rows={6}
                required
                maxLength={10000}
                placeholder="Dear Steve…"
              />
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                name="canPublish"
                value="1"
                defaultChecked
              />
              <span>Steve may publish this letter with his reply</span>
            </label>
            <button type="submit">Send letter</button>
          </form>
        ) : (
          <div className="letter-closed">
            <strong>Letters are currently closed.</strong> Check back soon!
          </div>
        )}

        {publishedIssues.length > 0 && (
          <section aria-label="Published correspondence">
            <h2>Published Letters</h2>
            {publishedIssues.map((issue) => {
              const letters = submissionsByIssue.get(issue.id) ?? [];
              return (
                <article key={issue.id} className="issue-card">
                  <header className="issue-header">
                    <h3>{issue.title}</h3>
                    {issue.published_at && (
                      <span className="issue-date">
                        {new Date(issue.published_at).toLocaleDateString(
                          "en-CA",
                        )}
                      </span>
                    )}
                  </header>
                  {letters.map((letter) => (
                    <blockquote
                      key={letter.id}
                      className="letter-quote"
                      data-font={letter.font_key}
                    >
                      <p>{letter.body}</p>
                      <footer>— {letter.author}</footer>
                    </blockquote>
                  ))}
                  {issue.response && (
                    <p className="steve-reply">{issue.response}</p>
                  )}
                </article>
              );
            })}
          </section>
        )}
      </section>
    );
  };
}
