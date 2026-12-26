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
import { siteBrand } from "../../brand.ts";
import { SocialMeta } from "../social-meta.tsx";
import {
  honeypotWrapStyles,
  publicBodyStyles,
  publicBrandStyles,
  publicContainerStyles,
  publicHeaderStyles,
  publicHeroTitleStyles,
} from "./styles.ts";

export interface ListMathChallenge {
  readonly prompt: string;
  readonly token: string;
}

function ListsPublicShell(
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
      props.description ?? siteBrand("hub:lists").description ?? "";
    return (
      <html lang="en">
        <head>
          <meta charSet="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <SocialMeta
            title={props.title}
            description={metaDesc}
            image="/og.png"
          />
          <title>{props.title}</title>
        </head>
        <body mix={[themeStyles(cleanTheme), themeRoot, publicBodyStyles]}>
          <div mix={publicContainerStyles} style="max-width:36rem">
            <header mix={publicHeaderStyles}>
              <a href="/" mix={publicBrandStyles}>
                lists.harrhy.xyz
              </a>
              {props.canManage ? (
                <a
                  href="/manage"
                  style="font-size:0.84rem;color:var(--hui-muted);text-decoration:none"
                >
                  Manage
                </a>
              ) : null}
            </header>
            <main style="display:flex;flex-direction:column;gap:1.25rem">
              {props.children}
            </main>
          </div>
        </body>
      </html>
    );
  };
}

export function ListsDirectoryPage(
  handle: Handle<{
    lists: readonly ListWithCounts[];
    actorHandle?: string | null;
    canManage?: boolean;
  }>,
) {
  return () => {
    const props = handle.props;
    return (
      <ListsPublicShell
        title="lists.harrhy.xyz"
        canManage={props.canManage}
        actorHandle={props.actorHandle}
      >
        {props.lists.length === 0 ? (
          <p style="margin:0;color:var(--hui-muted)">No public lists.</p>
        ) : (
          <ul style="list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:0.9rem">
            {props.lists.map((list) => (
              <li key={list.list_id}>
                <a
                  href={`/${list.list_id}`}
                  style="display:flex;align-items:baseline;justify-content:space-between;gap:1rem;padding:0.25rem 0;color:inherit;text-decoration:none"
                >
                  <div style="min-width:0">
                    <div style="font-weight:600;font-size:1rem">
                      {list.name}
                    </div>
                    {list.description ? (
                      <div style="margin-top:0.2rem;color:var(--hui-muted);font-size:0.875rem">
                        {list.description}
                      </div>
                    ) : null}
                  </div>
                  <span
                    aria-hidden="true"
                    style="flex-shrink:0;color:var(--hui-muted);font-size:0.95rem"
                  >
                    &rarr;
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
      </ListsPublicShell>
    );
  };
}

export function ListSubscribePage(
  handle: Handle<{
    list: ListWithCounts;
    challenge?: ListMathChallenge | null;
    email?: string;
    name?: string;
    subscribed?: boolean;
    error?: string | null;
    canManage?: boolean;
    actorHandle?: string | null;
  }>,
) {
  return () => {
    const props = handle.props;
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
            &larr; All lists
          </a>
          <h1
            mix={publicHeroTitleStyles}
            style="margin-top:0.45rem;font-size:1.5rem"
          >
            {list.name}
          </h1>
          {list.description ? (
            <p style="margin:0.35rem 0 0;color:var(--hui-muted);font-size:0.92rem">
              {list.description}
            </p>
          ) : null}
        </div>

        {props.subscribed ? (
          <Notice tone="success">
            Check your email for a confirmation link to finish subscribing to{" "}
            {list.name}.
          </Notice>
        ) : null}

        {props.error ? <Notice tone="danger">{props.error}</Notice> : null}

        <Panel>
          <form method="post" action={`/${list.list_id}/subscribe`}>
            <Stack>
              <Field id="subscribe-email" label="Email">
                <Input
                  type="email"
                  name="email"
                  required
                  value={props.email ?? ""}
                  placeholder="you@example.com"
                  autocomplete="email"
                />
              </Field>
              <Field id="subscribe-name" label="Name (optional)">
                <Input
                  type="text"
                  name="name"
                  value={props.name ?? ""}
                  placeholder="Your name"
                  autocomplete="name"
                />
              </Field>
              {props.challenge ? (
                <Field id="subscribe-challenge" label={props.challenge.prompt}>
                  <input
                    type="hidden"
                    name="challenge_token"
                    value={props.challenge.token}
                  />
                  <Input
                    type="text"
                    name="challenge_answer"
                    required
                    inputmode="numeric"
                    autocomplete="off"
                    placeholder="Answer"
                    style="max-width:9rem"
                  />
                </Field>
              ) : null}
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
              <div>
                <Button type="submit" variant="primary">
                  Subscribe
                </Button>
              </div>
            </Stack>
          </form>
        </Panel>
      </ListsPublicShell>
    );
  };
}

export function ListsUnsubscribePage(
  handle: Handle<{
    token: string;
    listName?: string | null;
  }>,
) {
  return () => {
    const props = handle.props;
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
  };
}

export function ListsMessagePage(
  handle: Handle<{
    title: string;
    body: string;
    backHref?: string;
    backLabel?: string;
  }>,
) {
  return () => {
    const props = handle.props;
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
  };
}
