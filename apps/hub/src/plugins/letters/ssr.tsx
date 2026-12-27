import { css, type Handle } from "remix/component";
import { LETTER_FONT_LABELS, parseLettersConfig } from "./config.ts";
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

const DIALOG_ID = "write-letter-dialog";

const lettersSectionStyles = css({
  display: "flex",
  flexDirection: "column",
  gap: "32px",
  "& .write-prompt": {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: "12px",
    textAlign: "center",
  },
  "& .write-trigger": {
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    minHeight: "42px",
    padding: "9px 22px",
    border: "1px solid var(--site-border, #c9c7be)",
    borderRadius: "999px",
    background: "var(--site-surface, #fcfcfa)",
    color: "var(--site-ink, #252525)",
    fontFamily:
      'var(--site-font-display, ui-rounded, "Arial Rounded MT Bold", system-ui, sans-serif)',
    fontSize: "15px",
    fontWeight: 600,
    letterSpacing: "-0.01em",
    cursor: "pointer",
    boxShadow: "0 1px 2px rgb(0 0 0 / 0.04)",
    transition: "opacity 140ms ease, transform 80ms ease",
  },
  "& .write-trigger:hover": {
    opacity: 0.85,
  },
  "& .write-trigger:active": {
    transform: "translateY(1px)",
  },
  "& .letter-dialog": {
    width: "min(calc(100vw - 32px), 540px)",
    maxHeight: "calc(100dvh - 48px)",
    overflowY: "auto",
    margin: "auto",
    padding: "26px 26px 24px",
    border: "1px solid #d7d4ca",
    borderRadius: "10px",
    background: "#fcfcfa",
    color: "#252525",
    boxShadow: "0 18px 50px rgb(30 26 20 / 0.16)",
    boxSizing: "border-box",
    textAlign: "left",
  },
  "& .letter-dialog::backdrop": {
    background: "rgb(30 28 24 / 0.32)",
    backdropFilter: "blur(2px)",
  },
  "& .dialog-head": {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: "12px",
    marginBottom: "18px",
  },
  "& .dialog-head h2": {
    margin: 0,
    fontFamily: 'ui-rounded, "Arial Rounded MT Bold", system-ui, sans-serif',
    fontSize: "21px",
    letterSpacing: "-0.02em",
  },
  "& .dialog-close": {
    appearance: "none",
    border: "1px solid #d7d4ca",
    borderRadius: "999px",
    background: "transparent",
    color: "#666661",
    width: "30px",
    height: "30px",
    fontSize: "16px",
    lineHeight: 1,
    cursor: "pointer",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
  },
  "& .dialog-close:hover": {
    background: "#f1efe8",
    color: "#252525",
  },
  "& .letter-dialog form": {
    display: "grid",
    gap: "15px",
  },
  "& .field": {
    display: "grid",
    gap: "6px",
    fontSize: "13px",
    fontWeight: 600,
    color: "#4a4842",
  },
  "& .field-row": {
    display: "grid",
    gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
    gap: "14px",
    "@media (max-width: 520px)": {
      gridTemplateColumns: "1fr",
    },
  },
  "& .field-row[data-single='true']": {
    gridTemplateColumns: "1fr",
  },
  "& input[type='text'], & input[type='email'], & textarea, & select": {
    font: "inherit",
    fontSize: "15px",
    fontWeight: 400,
    width: "100%",
    boxSizing: "border-box",
    border: "1px solid #c9c7be",
    borderRadius: "6px",
    background: "#ffffff",
    color: "#252525",
    padding: "9px 11px",
  },
  "& textarea": {
    minHeight: "150px",
    lineHeight: 1.6,
    resize: "vertical",
    fontFamily: '"Literata", Georgia, serif',
  },
  "& .permission": {
    display: "inline-flex",
    alignItems: "center",
    gap: "8px",
    fontSize: "13.5px",
    fontWeight: 450,
    color: "#4a4842",
    cursor: "pointer",
  },
  "& .permission input": {
    width: "16px",
    height: "16px",
    margin: 0,
    accentColor: "#2563c7",
  },
  "& .send-btn": {
    justifySelf: "start",
    minHeight: "40px",
    padding: "8px 20px",
    border: "1px solid #2563c7",
    borderRadius: "999px",
    background: "#2563c7",
    color: "#fafafa",
    font: "inherit",
    fontSize: "14px",
    fontWeight: 650,
    cursor: "pointer",
  },
  "& .send-btn:hover": {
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
    margin: 0,
    padding: "8px 14px",
    borderRadius: "999px",
    border: "1px solid #d7d4ca",
    background: "#fcfcfa",
    fontSize: "13.5px",
    color: "#4a4842",
  },
  "& .letters-list": {
    paddingTop: "28px",
    borderTop: "1px solid var(--site-border, #dfddd4)",
    display: "flex",
    flexDirection: "column",
    gap: "22px",
  },
  "& .letters-list h2": {
    margin: 0,
    textAlign: "center",
    fontFamily:
      'var(--site-font-display, ui-rounded, "Arial Rounded MT Bold", system-ui, sans-serif)',
    fontSize: "18px",
    fontWeight: 650,
    letterSpacing: "-0.02em",
    color: "var(--site-ink, #3a3832)",
  },
  "& .empty": {
    margin: 0,
    textAlign: "center",
    fontFamily: '"Literata", Georgia, serif',
    fontStyle: "italic",
    fontSize: "15px",
    opacity: 0.65,
  },
  "& .issue-card": {
    padding: "22px 24px",
    border: "1px solid var(--site-border, #dfddd4)",
    borderRadius: "var(--site-radius, 8px)",
    background: "var(--site-surface, #fcfcfa)",
    color: "var(--site-ink, #252525)",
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
    fontFamily: 'ui-rounded, "Arial Rounded MT Bold", system-ui, sans-serif',
    fontSize: "17px",
    letterSpacing: "-0.015em",
  },
  "& .issue-date": {
    fontSize: "13px",
    color: "#7a776e",
  },
  "& .letter-quote": {
    margin: 0,
    padding: "12px 15px",
    borderLeft: "2px solid #d7d4ca",
    display: "flex",
    flexDirection: "column",
    gap: "6px",
  },
  "& .letter-quote[data-font='handwritten']": {
    fontFamily: '"Shantell Sans", "Comic Sans MS", cursive',
    fontSize: "15.5px",
  },
  "& .letter-quote[data-font='book']": {
    fontFamily: '"Literata", Georgia, serif',
    fontSize: "15.5px",
  },
  "& .letter-quote[data-font='plain']": {
    fontFamily: "system-ui, -apple-system, sans-serif",
    fontSize: "14.5px",
  },
  "& .letter-quote p": {
    margin: 0,
    whiteSpace: "pre-wrap",
    lineHeight: 1.6,
  },
  "& .letter-quote footer": {
    fontSize: "13px",
    color: "#7a776e",
  },
  "& .steve-reply": {
    margin: 0,
    fontFamily: '"Literata", Georgia, serif',
    whiteSpace: "pre-wrap",
    lineHeight: 1.7,
  },
});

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
    const cfg = parseLettersConfig(props);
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
          <div className="write-prompt">
            <button
              type="button"
              className="write-trigger"
              popoverTarget={DIALOG_ID}
            >
              {cfg.buttonLabel}
            </button>
            {sent && (
              <p className="form-notice" role="status">
                {cfg.sentNotice}
              </p>
            )}
            {err && (
              <p className="form-notice" role="alert">
                {err}
              </p>
            )}

            <div id={DIALOG_ID} popover="auto" className="letter-dialog">
              <div className="dialog-head">
                <h2>{cfg.heading}</h2>
                <button
                  type="button"
                  className="dialog-close"
                  popoverTarget={DIALOG_ID}
                  popoverTargetAction="hide"
                  aria-label="Close letter dialog"
                >
                  ×
                </button>
              </div>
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
                  {cfg.letterLabel}
                  <textarea
                    name="body"
                    rows={6}
                    required
                    maxLength={10000}
                    placeholder={cfg.letterPlaceholder}
                  />
                </label>
                <div
                  className="field-row"
                  data-single={!cfg.showEmail ? "true" : undefined}
                >
                  <label className="field">
                    {cfg.nameLabel}
                    <input type="text" name="author" required maxLength={120} />
                  </label>
                  {cfg.showEmail && (
                    <label className="field">
                      {cfg.emailLabel}
                      <input type="email" name="email" maxLength={200} />
                    </label>
                  )}
                </div>
                {cfg.showFontPicker ? (
                  <label className="field">
                    {cfg.fontLabel}
                    <select name="fontKey" value={cfg.defaultFont}>
                      {LETTER_FONTS.map((key) => (
                        <option key={key} value={key}>
                          {LETTER_FONT_LABELS[key]}
                        </option>
                      ))}
                    </select>
                  </label>
                ) : (
                  <input type="hidden" name="fontKey" value={cfg.defaultFont} />
                )}
                {cfg.showPermission ? (
                  <label className="permission">
                    <input
                      type="checkbox"
                      name="canPublish"
                      value="1"
                      defaultChecked={cfg.permissionDefault}
                    />
                    <span>{cfg.permissionLabel}</span>
                  </label>
                ) : cfg.permissionDefault ? (
                  <input type="hidden" name="canPublish" value="1" />
                ) : null}
                <button type="submit" className="send-btn">
                  {cfg.submitLabel}
                </button>
              </form>
            </div>
          </div>
        )}

        {cfg.showBoard && (
          <section className="letters-list" aria-label={cfg.boardHeading}>
            <h2>{cfg.boardHeading}</h2>
            {publishedIssues.length === 0 ? (
              cfg.emptyText ? (
                <p className="empty">{cfg.emptyText}</p>
              ) : null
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
                        {cfg.replySignature && (
                          <strong>{cfg.replySignature}</strong>
                        )}
                      </>
                    )}
                  </article>
                );
              })
            )}
          </section>
        )}
      </div>
    );
  };
}
