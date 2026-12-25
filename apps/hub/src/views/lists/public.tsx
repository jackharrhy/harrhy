import {
  Button,
  ButtonLink,
  Field,
  Input,
  Notice,
  Panel,
  Stack,
} from "@harrhy/ui/native";
import { cleanTheme, themeRoot, themeStyles } from "@harrhy/ui/theme";
import type { Handle, RemixNode } from "remix/component";
import type { ListWithCounts } from "../../orbs/lists/store.ts";
import {
  honeypotWrapStyles,
  publicBodyStyles,
  publicBrandStyles,
  publicContainerStyles,
  publicFooterStyles,
  publicHeaderStyles,
  publicHeroTitleStyles,
  publicLeadStyles,
  publicListCardStyles,
  publicListCardTopStyles,
  publicListGridStyles,
  publicMetaTextStyles,
} from "./styles.ts";

export function ListsPublicShell(
  handle: Handle<{
    title: string;
    description?: string;
    canManage?: boolean;
    actorHandle?: string | null;
    children: RemixNode;
  }>,
) {
  return () => {
    const props = handle.props;
    const metaDesc =
      props.description ??
      "Mailing lists and double opt-in dispatches across Harrhy projects.";
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta name="description" content={metaDesc} />
          <meta property="og:title" content={props.title} />
          <meta property="og:description" content={metaDesc} />
          <meta property="og:type" content="website" />
          <title>{props.title}</title>
        </head>
        <body mix={[themeStyles(cleanTheme), themeRoot, publicBodyStyles]}>
          <div mix={publicContainerStyles}>
            <header mix={publicHeaderStyles}>
              <a href="/" mix={publicBrandStyles}>
                lists.harrhy.xyz
              </a>
              {props.canManage ? (
                <div style="display:flex;align-items:center;gap:0.65rem">
                  {props.actorHandle ? (
                    <span mix={publicMetaTextStyles}>{props.actorHandle}</span>
                  ) : null}
                  <ButtonLink href="/manage" variant="secondary">
                    Manage
                  </ButtonLink>
                </div>
              ) : null}
            </header>
            <main style="display:flex;flex-direction:column;gap:1.5rem">
              {props.children}
            </main>
            <footer mix={publicFooterStyles}>
              <span>Double opt-in email lists. One-click unsubscribe.</span>
              <a
                href="https://harrhy.xyz"
                style="color:inherit;text-decoration:underline"
              >
                harrhy.xyz
              </a>
            </footer>
          </div>
        </body>
      </html>
    );
  };
}

export function renderListsDirectoryPage(props: {
  lists: readonly ListWithCounts[];
  actorHandle?: string | null;
  canManage?: boolean;
}): RemixNode {
  return (
    <ListsPublicShell
      title="Mailing Lists · lists.harrhy.xyz"
      canManage={props.canManage}
      actorHandle={props.actorHandle}
    >
      <section>
        <h1 mix={publicHeroTitleStyles}>Mailing Lists</h1>
        <p mix={publicLeadStyles}>
          Low-volume updates, alerts, and dispatches. Every subscription uses
          double opt-in confirmation and includes an instant unsubscribe link.
        </p>
      </section>

      {props.lists.length === 0 ? (
        <Panel>
          <p style="margin:0">No public mailing lists are open right now.</p>
        </Panel>
      ) : (
        <div mix={publicListGridStyles}>
          {props.lists.map((list) => (
            <article key={list.list_id} mix={publicListCardStyles}>
              <div mix={publicListCardTopStyles}>
                <div style="min-width:0;flex:1 1 18rem">
                  <h2 style="margin:0;font-size:1.15rem;font-weight:650">
                    <a
                      href={`/${list.list_id}`}
                      style="color:inherit;text-decoration:none"
                    >
                      {list.name}
                    </a>
                  </h2>
                  {list.description ? (
                    <p style="margin:0.35rem 0 0;color:var(--hui-muted);font-size:0.92rem">
                      {list.description}
                    </p>
                  ) : null}
                </div>
                <ButtonLink href={`/${list.list_id}`} variant="primary">
                  Subscribe
                </ButtonLink>
              </div>
              <p mix={publicMetaTextStyles}>
                From {list.from_name} &lt;{list.from_email}&gt;
              </p>
            </article>
          ))}
        </div>
      )}
    </ListsPublicShell>
  );
}

export function renderListSubscribePage(props: {
  list: ListWithCounts;
  subscribed?: boolean;
  error?: string | null;
  canManage?: boolean;
  actorHandle?: string | null;
}): RemixNode {
  const { list } = props;
  return (
    <ListsPublicShell
      title={`${list.name} · lists.harrhy.xyz`}
      description={list.description || `Subscribe to ${list.name}.`}
      canManage={props.canManage}
      actorHandle={props.actorHandle}
    >
      <div>
        <a
          href="/"
          style="font-size:0.84rem;color:var(--hui-muted);text-decoration:none"
        >
          &larr; All mailing lists
        </a>
        <h1 mix={publicHeroTitleStyles} style="margin-top:0.5rem">
          {list.name}
        </h1>
        {list.description ? (
          <p mix={publicLeadStyles}>{list.description}</p>
        ) : null}
        <p mix={publicMetaTextStyles} style="margin-top:0.5rem">
          Sent from {list.from_name} &lt;{list.from_email}&gt;
        </p>
      </div>

      {props.subscribed ? (
        <Notice tone="success">
          Check your email to confirm your subscription. Click the confirmation
          link we just sent and you will be added to {list.name}.
        </Notice>
      ) : null}

      {props.error ? <Notice tone="danger">{props.error}</Notice> : null}

      <Panel>
        <form method="post" action={`/${list.list_id}/subscribe`}>
          <Stack>
            <Field id="subscribe-email" label="Email address">
              <Input
                type="email"
                name="email"
                required
                placeholder="you@example.com"
                autocomplete="email"
              />
            </Field>
            <Field id="subscribe-name" label="Name (optional)">
              <Input
                type="text"
                name="name"
                placeholder="Your name"
                autocomplete="name"
              />
            </Field>
            <div mix={honeypotWrapStyles} aria-hidden="true">
              <label htmlFor="subscribe-website">Website</label>
              <input
                id="subscribe-website"
                type="text"
                name="website"
                tabIndex={-1}
                autocomplete="off"
              />
            </div>
            <div style="display:flex;align-items:center;justify-content:space-between;gap:1rem;flex-wrap:wrap;padding-top:0.25rem">
              <span style="font-size:0.8125rem;color:var(--hui-muted)">
                We will send one confirmation email before adding you.
              </span>
              <Button type="submit" variant="primary">
                Subscribe
              </Button>
            </div>
          </Stack>
        </form>
      </Panel>
    </ListsPublicShell>
  );
}

export function renderListsUnsubscribePage(props: {
  token: string;
  listName?: string | null;
}): RemixNode {
  const targetLabel = props.listName ?? "this mailing list";
  return (
    <ListsPublicShell title="Unsubscribe · lists.harrhy.xyz">
      <Panel>
        <Stack>
          <h1 style="margin:0;font-size:1.35rem">Unsubscribe</h1>
          <p style="margin:0;color:var(--hui-muted)">
            Stop receiving emails from {targetLabel}?
          </p>
          <form method="post" action="/unsubscribe">
            <input type="hidden" name="token" value={props.token} />
            <div style="display:flex;align-items:center;gap:0.75rem;flex-wrap:wrap">
              <Button type="submit" variant="danger">
                Confirm unsubscribe
              </Button>
              <ButtonLink href="/" variant="secondary">
                Cancel
              </ButtonLink>
            </div>
          </form>
        </Stack>
      </Panel>
    </ListsPublicShell>
  );
}

export function renderListsMessagePage(props: {
  title: string;
  body: string;
  backHref?: string;
  backLabel?: string;
}): RemixNode {
  return (
    <ListsPublicShell title={`${props.title} · lists.harrhy.xyz`}>
      <Panel>
        <Stack>
          <h1 style="margin:0;font-size:1.35rem">{props.title}</h1>
          <p style="margin:0;color:var(--hui-muted)">{props.body}</p>
          <div>
            <ButtonLink href={props.backHref ?? "/"} variant="secondary">
              {props.backLabel ?? "All mailing lists"}
            </ButtonLink>
          </div>
        </Stack>
      </Panel>
    </ListsPublicShell>
  );
}
