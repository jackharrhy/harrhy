import type { Handle } from "remix/component";
import { pluginFormStyles } from "../shared-styles.ts";

export function ContactFormPublic(
  handle: Handle<{
    props: Record<string, string>;
    ctx: { routeId: string; searchParams?: URLSearchParams };
  }>,
) {
  return () => {
    const { props, ctx } = handle.props;
    const heading = props.heading || "Get in touch";
    const buttonLabel = props.buttonLabel || "Send message";
    const sent = ctx.searchParams?.get("contactSent") === "1";
    const err = ctx.searchParams?.get("contactError") ?? "";
    const returnTo = ctx.routeId === "home" ? "/" : `/${ctx.routeId}`;
    return (
      <form
        method="post"
        action="/_plugins/contact-form/submit"
        mix={pluginFormStyles}
      >
        <h3>{heading}</h3>
        {sent && (
          <div className="plugin-notice" role="status">
            Thanks, your message has been sent.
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
          Name
          <input type="text" name="name" required maxLength={120} />
        </label>
        <label>
          Email
          <input type="email" name="email" required maxLength={200} />
        </label>
        <label>
          Subject
          <input type="text" name="subject" maxLength={200} />
        </label>
        <label>
          Message
          <textarea name="message" rows={5} required maxLength={5000} />
        </label>
        <button type="submit">{buttonLabel}</button>
      </form>
    );
  };
}
