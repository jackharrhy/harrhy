import { css, type Handle } from "remix/component";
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
  gap: "32px",
  "& .composer h2, & .letters-list h2": {
    margin: "0 0 18px",
    fontFamily: 'ui-rounded, "Arial Rounded MT Bold", system-ui, sans-serif',
    fontSize: "21px",
    letterSpacing: "-0.02em",
  },
  "& .composer form": {
    display: "grid",
    gap: "16px",
  },
  "& .field": {
    display: "grid",
    gap: "6px",
    fontSize: "13px",
    fontWeight: 650,
  },
  "& .field-row": {
    display: "grid",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    gap: "16px",
    "@media (max-width: 560px)": {
      gridTemplateColumns: "1fr",
    },
  },
  "& input[type='text'], & input[type='email'], & textarea, & select": {
    font: "inherit",
    fontSize: "16px",
    fontWeight: 400,
    width: "100%",
    boxSizing: "border-box",
    border: "1px solid #aeada7",
    borderRadius: "5px",
    background: "#fcfcfa",
    color: "#252525",
    padding: "8px 10px",
  },
  "& textarea": {
    minHeight: "150px",
    lineHeight: 1.55,
    resize: "vertical",
  },
  "& .permission": {
    display: "inline-flex",
    alignItems: "center",
    gap: "8px",
    fontSize: "14px",
    fontWeight: 450,
    cursor: "pointer",
  },
  "& .permission input": {
    width: "17px",
    height: "17px",
    margin: 0,
    accentColor: "#2563c7",
  },
  "& button[type='submit']": {
    justifySelf: "start",
    minHeight: "42px",
    padding: "8px 18px",
    border: "1px solid #2563c7",
    borderRadius: "5px",
    background: "#2563c7",
    color: "#fafafa",
    font: "inherit",
    fontWeight: 700,
    cursor: "pointer",
  },
  "& button[type='submit']:hover": {
    background: "#184b9d",
    borderColor: "#184b9d",
  },
  "& .hp-field": {
    position: "absolute",
    left: "-9999px",
    width: "1px",
    height: "1px",
    opacity: 0,
    pointerEvents: "none",
  },
  "& .form-notice": {
    margin: "0 0 12px",
    padding: "10px 12px",
    borderRadius: "5px",
    border: "1px solid #d7d7d2",
    background: "#fcfcfa",
    fontSize: "14px",
  },
  "& .letters-list": {
    paddingTop: "30px",
    borderTop: "1px solid #d7d7d2",
    display: "flex",
    flexDirection: "column",
    gap: "24px",
  },
  "& .empty": {
    margin: 0,
    color: "#666661",
  },
  "& .issue-card": {
    padding: "20px 22px",
    border: "1px solid #d7d7d2",
    borderRadius: "6px",
    background: "#fcfcfa",
    display: "flex",
    flexDirection: "column",
    gap: "16px",
  },
  "& .issue-header": {
    display: "flex",
    justifyContent: "space-between",
    alignItems: "baseline",
    gap: "12px",
    flexWrap: "wrap",
  },
  "& .issue-header h3": {
    margin: 0,
    fontSize: "18px",
  },
  "& .issue-date": {
    fontSize: "13px",
    color: "#666661",
  },
  "& .letter-quote": {
    margin: 0,
    padding: "12px 14px",
    borderLeft: "2px solid #d7d7d2",
    display: "flex",
    flexDirection: "column",
    gap: "6px",
  },
  "& .letter-quote[data-font='handwritten']": {
    fontFamily: '"Shantell Sans", "Comic Sans MS", cursive',
    fontSize: "16px",
  },
  "& .letter-quote[data-font='book']": {
    fontFamily: '"Literata", Georgia, serif',
    fontSize: "16px",
  },
  "& .letter-quote[data-font='plain']": {
    fontFamily: "system-ui, -apple-system, sans-serif",
    fontSize: "15px",
  },
  "& .letter-quote p": {
    margin: 0,
    whiteSpace: "pre-wrap",
    lineHeight: 1.55,
  },
  "& .letter-quote footer": {
    fontSize: "13px",
    color: "#666661",
  },
  "& .steve-reply": {
    margin: 0,
    fontFamily: '"Literata", Georgia, serif',
    whiteSpace: "pre-wrap",
    lineHeight: 1.65,
  },
});

const FONT_LABELS: Record<(typeof LETTER_FONTS)[number], string> = {
  handwritten: "Handwritten",
  book: "Book",
  plain: "Plain",
};

export function LettersPublic(
  handle: Handle<{
    props: Record<string, string>;
    ctx: {
      routeId: string;
      searchParams?: URLSearchParams;
      letters?: PublicLettersData;
      isPreview?: boolean;
    };
  }>,
) {
  return () => {
    const { props, ctx } = handle.props;
    const heading = props.heading || "dear steve,";
    const sent = ctx.searchParams?.get("letterSent") === "1";
    const err = ctx.searchParams?.get("letterError") ?? "";
    const returnTo = ctx.routeId === "home" ? "/" : `/${ctx.routeId}`;
    const data = ctx.letters;
    const isEnabled = ctx.isPreview
      ? true
      : (data?.settings.is_enabled ?? false);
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
      <div mix={lettersSectionStyles}>
        {isEnabled && (
          <section className="composer" aria-label="Write to Steve">
            <h2>{heading}</h2>
            {sent && (
              <p className="form-notice" role="status">
                sent.
              </p>
            )}
            {err && (
              <p className="form-notice" role="alert">
                {err}
              </p>
            )}
            <form method="post" action="/_plugins/letters/submit">
              <input type="hidden" name="returnTo" value={returnTo} />
              <label className="hp-field" aria-hidden="true">
                Leave this blank
                <input
                  type="text"
                  name="_hp"
                  tabIndex={-1}
                  autoComplete="off"
                />
              </label>
              <label className="field">
                letter
                <textarea
                  name="body"
                  rows={6}
                  required
                  maxLength={10000}
                  placeholder="Dear Steve…"
                />
              </label>
              <div className="field-row">
                <label className="field">
                  name
                  <input type="text" name="author" required maxLength={120} />
                </label>
                <label className="field">
                  email (optional, private)
                  <input type="email" name="email" maxLength={200} />
                </label>
              </div>
              <label className="field">
                font
                <select name="fontKey" value="handwritten">
                  {LETTER_FONTS.map((key) => (
                    <option key={key} value={key}>
                      {FONT_LABELS[key]}
                    </option>
                  ))}
                </select>
              </label>
              <label className="permission">
                <input
                  type="checkbox"
                  name="canPublish"
                  value="1"
                  defaultChecked
                />
                <span>Steve may publish this letter and my name.</span>
              </label>
              <button type="submit">send</button>
            </form>
          </section>
        )}

        <section className="letters-list" aria-label="Letters from Steve">
          <h2>letters from steve</h2>
          {publishedIssues.length === 0 ? (
            <p className="empty">none yet.</p>
          ) : (
            publishedIssues.map((issue) => {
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
                    <>
                      <p className="steve-reply">{issue.response}</p>
                      <strong>Steve</strong>
                    </>
                  )}
                </article>
              );
            })
          )}
        </section>
      </div>
    );
  };
}
