import { unsafeHTML, type RemixNode } from "remix/component";
import type {
  FourmHomeSnapshot,
  FourmMediaRow,
  FourmPageRow,
  FourmProfileCardRow,
  FourmSiteBannerRow,
  FourmUserRow,
} from "../orbs/fourm-store.ts";

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function safeUrl(raw: string): string | null {
  const s = raw.trim();
  if (
    s.startsWith("https://") ||
    s.startsWith("http://") ||
    s.startsWith("/")
  ) {
    return s;
  }
  return null;
}

/** Lightweight safe BBCode / Markdown / HTML renderer for 4orm posts & profiles. */
export function renderFourmContentHtml(
  content: string,
  format: string,
): string {
  if (format === "html") {
    // Strip <script> and inline event handlers while preserving indie-web HTML/CSS
    return content
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
      .replace(/\son[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
  }
  let html = escapeHtml(content);
  if (format === "bbcode") {
    html = html
      .replace(/\[b\]([\s\S]*?)\[\/b\]/gi, "<strong>$1</strong>")
      .replace(/\[i\]([\s\S]*?)\[\/i\]/gi, "<em>$1</em>")
      .replace(/\[u\]([\s\S]*?)\[\/u\]/gi, "<u>$1</u>")
      .replace(/\[s\]([\s\S]*?)\[\/s\]/gi, "<del>$1</del>")
      .replace(/\[code\]([\s\S]*?)\[\/code\]/gi, "<pre><code>$1</code></pre>")
      .replace(/\[quote(?:=([^\]]+))?\]([\s\S]*?)\[\/quote\]/gi, (_, who, body) =>
        `<blockquote>${who ? `<cite>${who}</cite>` : ""}${body}</blockquote>`,
      )
      .replace(/\[img\]([^\[]+?)\[\/img\]/gi, (_, u) => {
        const ok = safeUrl(u);
        return ok ? `<img src="${ok}" alt="" loading="lazy" />` : "";
      })
      .replace(/\[url=([^\]]+)\]([\s\S]*?)\[\/url\]/gi, (_, u, label) => {
        const ok = safeUrl(u);
        return ok
          ? `<a href="${ok}" target="_blank" rel="noopener noreferrer">${label}</a>`
          : label;
      })
      .replace(/\[url\]([^\[]+?)\[\/url\]/gi, (_, u) => {
        const ok = safeUrl(u);
        return ok
          ? `<a href="${ok}" target="_blank" rel="noopener noreferrer">${ok}</a>`
          : u;
      });
  } else {
    // Markdown-lite
    html = html
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
      .replace(/\*([^*]+)\*/g, "<em>$1</em>")
      .replace(/`([^`]+)`/g, "<code>$1</code>")
      .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, (_, alt, u) => {
        const ok = safeUrl(u);
        return ok ? `<img src="${ok}" alt="${alt}" loading="lazy" />` : "";
      })
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, label, u) => {
        const ok = safeUrl(u);
        return ok
          ? `<a href="${ok}" target="_blank" rel="noopener noreferrer">${label}</a>`
          : label;
      });
  }
  return html.replace(/\r?\n/g, "<br />");
}

function sanitizeCustomCss(cssText: string): string {
  return cssText.replace(/<\/style/gi, "<\\/style");
}

const FOURM_BASE_CSS = `
:root {
  --bg: #0c0e13;
  --surface: #141821;
  --surface-2: #1b2130;
  --border: #2a3347;
  --ink: #e8edf7;
  --muted: #93a0b8;
  --accent: #38e8ff;
  --accent-2: #ff6ad5;
}
* { box-sizing: border-box; }
body {
  margin: 0;
  background: var(--bg);
  color: var(--ink);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 14px;
  line-height: 1.55;
}
a { color: var(--accent); text-decoration: none; }
a:hover { text-decoration: underline; }
.f-shell { max-width: 980px; margin: 0 auto; padding: 16px; }
.f-nav {
  display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between;
  gap: 12px; padding: 10px 14px; background: var(--surface);
  border: 1px solid var(--border); margin-bottom: 18px;
}
.f-nav-links { display: flex; flex-wrap: wrap; gap: 14px; align-items: center; }
.f-brand { font-weight: 800; letter-spacing: 0.06em; color: var(--accent-2); }
.f-card {
  background: var(--surface); border: 1px solid var(--border);
  padding: 14px 16px; margin-bottom: 14px;
}
.f-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; }
.f-member-card {
  background: var(--surface-2); border: 1px solid var(--border);
  padding: 12px; display: flex; flex-direction: column; gap: 6px;
}
.f-avatar { width: 48px; height: 48px; object-fit: cover; border: 1px solid var(--border); }
.f-muted { color: var(--muted); font-size: 12px; }
.f-btn {
  display: inline-block; padding: 6px 12px; background: var(--surface-2);
  color: var(--ink); border: 1px solid var(--accent); cursor: pointer; font: inherit;
}
.f-btn:hover { background: var(--accent); color: #081018; text-decoration: none; }
.f-input, .f-textarea, .f-select {
  width: 100%; padding: 8px 10px; background: #0a0c10; color: var(--ink);
  border: 1px solid var(--border); font: inherit; margin-bottom: 10px;
}
.f-textarea { min-height: 120px; resize: vertical; }
.f-post { border: 1px solid var(--border); background: var(--surface); margin-bottom: 12px; }
.f-post-head {
  display: flex; justify-content: space-between; gap: 8px;
  padding: 8px 12px; background: var(--surface-2); border-bottom: 1px solid var(--border);
  font-size: 12px;
}
.f-post-body { padding: 12px; overflow-wrap: anywhere; }
.f-post-body img { max-width: 100%; height: auto; }
.f-post-body blockquote {
  margin: 8px 0; padding: 6px 10px; border-left: 3px solid var(--accent);
  background: rgba(56, 232, 255, 0.06);
}
.f-post-sig {
  padding: 8px 12px; border-top: 1px dashed var(--border); font-size: 12px; color: var(--muted);
}
.f-chat-row { padding: 6px 0; border-bottom: 1px dashed rgba(42, 51, 71, 0.6); }
.f-banner { margin-bottom: 14px; padding: 10px 14px; border: 1px solid var(--accent-2); background: var(--surface-2); }
`;

export function renderFourmLayout(props: {
  title: string;
  viewer: FourmUserRow | null;
  banner?: FourmSiteBannerRow | null;
  customCss?: string;
  children: RemixNode;
}) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{props.title}</title>
        <style innerHTML={unsafeHTML(FOURM_BASE_CSS)} />
        {props.banner?.banner_enabled && props.banner.banner_css ? (
          <style innerHTML={unsafeHTML(sanitizeCustomCss(props.banner.banner_css))} />
        ) : null}
        {props.customCss ? (
          <style innerHTML={unsafeHTML(sanitizeCustomCss(props.customCss))} />
        ) : null}
      </head>
      <body>
        <div class="f-shell">
          <nav class="f-nav">
            <div class="f-nav-links">
              <a class="f-brand" href="/">
                4ORM
              </a>
              <a href="/forum">Forum</a>
              <a href="/chat">Chat</a>
              {props.viewer ? (
                <>
                  <a href={`/u/${encodeURIComponent(props.viewer.username)}`}>
                    @{props.viewer.username}
                  </a>
                  <a href="/settings">Settings</a>
                </>
              ) : null}
            </div>
            <div class="f-nav-links">
              {props.viewer ? (
                <form method="post" action="/logout" style="margin:0">
                  <button class="f-btn" type="submit">
                    Sign out
                  </button>
                </form>
              ) : (
                <a class="f-btn" href="/login">
                  Sign in
                </a>
              )}
            </div>
          </nav>

          {props.banner?.banner_enabled && props.banner.banner_html ? (
            <div
              class="f-banner"
              innerHTML={unsafeHTML(
                renderFourmContentHtml(props.banner.banner_html, "html"),
              )}
            />
          ) : null}

          {props.children}
        </div>
      </body>
    </html>
  );
}

export function renderFourmHome(props: {
  snapshot: FourmHomeSnapshot;
  viewer: FourmUserRow | null;
}) {
  const { snapshot, viewer } = props;
  return renderFourmLayout({
    title: "4orm · home",
    viewer,
    banner: snapshot.banner,
    children: (
      <>
      <div class="f-card">
        <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;align-items:baseline">
          <h1 style="margin:0;font-size:20px">4orm community</h1>
          <span class="f-muted">
            {snapshot.counts.members} members · {snapshot.counts.threads} threads ·{" "}
            {snapshot.counts.posts} posts · {snapshot.counts.pages} pages ·{" "}
            {snapshot.counts.media} uploads
          </span>
        </div>
      </div>

      <div class="f-card">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
          <h2 style="margin:0;font-size:15px">Recent Forum Threads</h2>
          <a href="/forum">All threads →</a>
        </div>
        {snapshot.recentThreads.length === 0 ? (
          <p class="f-muted">No threads yet.</p>
        ) : (
          snapshot.recentThreads.map((t) => (
            <div
              key={t.id}
              style="display:flex;justify-content:space-between;gap:12px;padding:6px 0;border-bottom:1px dashed var(--border)"
            >
              <div>
                {t.is_pinned ? <span>📌 </span> : null}
                {t.is_locked ? <span>🔒 </span> : null}
                <a href={`/forum/${t.id}`}>{t.title}</a>
                <span class="f-muted"> by @{t.author_username}</span>
              </div>
              <span class="f-muted">
                {t.reply_count} replies · {t.last_reply_at ?? t.created_at}
              </span>
            </div>
          ))
        )}
      </div>

      <div class="f-card">
        <h2 style="margin:0 0 12px;font-size:15px">Members</h2>
        <div class="f-grid">
          {snapshot.members.map((m) => (
            <div
              key={m.id}
              class="f-member-card"
              style={
                m.card?.accent_color
                  ? `border-color:${escapeHtml(m.card.accent_color)}`
                  : undefined
              }
            >
              <div style="display:flex;gap:10px;align-items:center">
                {m.avatar_path ? (
                  <img
                    class="f-avatar"
                    src={`/uploads/${m.avatar_path}`}
                    alt={m.username}
                    loading="lazy"
                  />
                ) : null}
                <div>
                  <a
                    href={`/u/${encodeURIComponent(m.username)}`}
                    style="font-weight:700"
                  >
                    {m.display_name || m.username}
                  </a>
                  <div class="f-muted">@{m.username}</div>
                </div>
              </div>
              {m.status_emoji || m.status_text ? (
                <div class="f-muted">
                  {m.status_emoji} {m.status_text}
                </div>
              ) : null}
              {m.card?.headline ? <div>{m.card.headline}</div> : null}
              <div class="f-muted">{m.total_views} views</div>
            </div>
          ))}
        </div>
      </div>
      </>
    ),
  });
}

export function renderFourmRawPage(props: {
  title: string;
  customCss: string;
  html: string;
}) {
  return (
    <html lang="en">
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{props.title}</title>
        {props.customCss ? (
          <style innerHTML={unsafeHTML(sanitizeCustomCss(props.customCss))} />
        ) : null}
      </head>
      <body innerHTML={unsafeHTML(renderFourmContentHtml(props.html, "html"))} />
    </html>
  );
}

export function renderFourmProfile(props: {
  profile: FourmUserRow;
  avatarPath: string | null;
  card: FourmProfileCardRow | null;
  totalViews: number;
  pages: FourmPageRow[];
  guestbook: Array<{
    id: number;
    author_username: string;
    author_display_name: string;
    message: string;
    created_at: string;
  }>;
  playlist: Array<{ id: number; title: string | null; storage_path: string }>;
  viewer: FourmUserRow | null;
  banner: FourmSiteBannerRow | null;
}) {
  const { profile, viewer } = props;
  if (profile.layout === "raw") {
    return renderFourmRawPage({
      title: `${profile.display_name || profile.username} · 4orm`,
      customCss: profile.custom_css,
      html: profile.custom_html || profile.content,
    });
  }
  const combinedCss = [
    profile.custom_css,
    profile.guestbook_css,
    profile.counter_css,
    profile.status_css,
    profile.player_css,
  ]
    .filter(Boolean)
    .join("\n");

  return renderFourmLayout({
    title: `${profile.display_name || profile.username} · 4orm`,
    viewer,
    banner: props.banner,
    customCss: combinedCss,
    children: (
      <>
      <div class="f-card">
        <div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap">
          {props.avatarPath ? (
            <img
              class="f-avatar"
              style="width:72px;height:72px"
              src={`/uploads/${props.avatarPath}`}
              alt={profile.username}
            />
          ) : null}
          <div>
            <h1 style="margin:0;font-size:22px">
              {profile.display_name || profile.username}
            </h1>
            <div class="f-muted">
              @{profile.username} · {props.totalViews} views
            </div>
            {profile.status_emoji || profile.status_text ? (
              <div style="margin-top:4px">
                {profile.status_emoji} {profile.status_text}
              </div>
            ) : null}
          </div>
        </div>
        {props.pages.length > 0 ? (
          <div style="margin-top:12px;display:flex;flex-wrap:wrap;gap:10px">
            {props.pages.map((p) => (
              <a
                key={p.id}
                class="f-btn"
                href={`/u/${encodeURIComponent(profile.username)}/page/${encodeURIComponent(p.slug)}`}
              >
                {p.title || p.slug}
              </a>
            ))}
          </div>
        ) : null}
      </div>

      {profile.content ? (
        <div
          class="f-card f-post-body"
          innerHTML={unsafeHTML(
            renderFourmContentHtml(profile.content, profile.content_format),
          )}
        />
      ) : null}

      {profile.custom_html ? (
        <div
          class="f-card f-post-body"
          innerHTML={unsafeHTML(renderFourmContentHtml(profile.custom_html, "html"))}
        />
      ) : null}

      {props.playlist.length > 0 ? (
        <div class="f-card">
          <h2 style="margin:0 0 10px;font-size:15px">Playlist</h2>
          {props.playlist.map((track) => (
            <div key={track.id} style="margin-bottom:8px">
              <div class="f-muted">{track.title || track.storage_path}</div>
              <audio controls src={`/uploads/${track.storage_path}`} style="width:100%" />
            </div>
          ))}
        </div>
      ) : null}

      <div class="f-card">
        <h2 style="margin:0 0 10px;font-size:15px">Guestbook</h2>
        {viewer ? (
          <form
            method="post"
            action={`/u/${encodeURIComponent(profile.username)}/guestbook`}
            style="margin-bottom:12px"
          >
            <textarea
              class="f-textarea"
              style="min-height:64px"
              name="message"
              placeholder={`Leave a note for @${profile.username}...`}
              required
            />
            <button class="f-btn" type="submit">
              Sign guestbook
            </button>
          </form>
        ) : null}
        {props.guestbook.length === 0 ? (
          <p class="f-muted">No guestbook entries yet.</p>
        ) : (
          props.guestbook.map((g) => (
            <div key={g.id} class="f-chat-row">
              <a href={`/u/${encodeURIComponent(g.author_username)}`}>
                @{g.author_username}
              </a>
              <span class="f-muted"> · {g.created_at}</span>
              <div>{g.message}</div>
            </div>
          ))
        )}
      </div>
      </>
    ),
  });
}

export function renderFourmMemberPage(props: {
  profile: FourmUserRow;
  page: FourmPageRow;
  pages: FourmPageRow[];
  viewer: FourmUserRow | null;
  banner: FourmSiteBannerRow | null;
}) {
  if (props.page.layout === "raw") {
    return renderFourmRawPage({
      title: `${props.page.title} · ${props.profile.username} · 4orm`,
      customCss: props.profile.custom_css,
      html: props.page.content,
    });
  }
  return renderFourmLayout({
    title: `${props.page.title} · @${props.profile.username} · 4orm`,
    viewer: props.viewer,
    banner: props.banner,
    customCss: props.profile.custom_css,
    children: (
      <>
      <div class="f-card">
        <div class="f-muted">
          <a href={`/u/${encodeURIComponent(props.profile.username)}`}>
            ← @{props.profile.username}
          </a>
        </div>
        <h1 style="margin:6px 0 0;font-size:20px">{props.page.title}</h1>
      </div>
      <div
        class="f-card f-post-body"
        innerHTML={unsafeHTML(
          renderFourmContentHtml(props.page.content, props.page.content_format),
        )}
      />
      </>
    ),
  });
}

export function renderFourmForumList(props: {
  threads: Array<{
    id: number;
    title: string;
    author_username: string;
    is_pinned: number;
    is_locked: number;
    reply_count: number;
    last_reply_at: string | null;
    created_at: string;
  }>;
  viewer: FourmUserRow | null;
  banner: FourmSiteBannerRow | null;
}) {
  return renderFourmLayout({
    title: "Forum · 4orm",
    viewer: props.viewer,
    banner: props.banner,
    children: (
      <>
      <div class="f-card" style="display:flex;justify-content:space-between;align-items:center">
        <h1 style="margin:0;font-size:18px">Forum</h1>
        {props.viewer ? (
          <a class="f-btn" href="/forum/new">
            New thread
          </a>
        ) : (
          <a class="f-btn" href="/login">
            Sign in to post
          </a>
        )}
      </div>
      <div class="f-card">
        {props.threads.map((t) => (
          <div
            key={t.id}
            style="display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-bottom:1px dashed var(--border)"
          >
            <div>
              {t.is_pinned ? <span>📌 </span> : null}
              {t.is_locked ? <span>🔒 </span> : null}
              <a href={`/forum/${t.id}`}>{t.title}</a>
              <span class="f-muted"> by @{t.author_username}</span>
            </div>
            <span class="f-muted">
              {t.reply_count} replies · {t.last_reply_at ?? t.created_at}
            </span>
          </div>
        ))}
      </div>
      </>
    ),
  });
}

export function renderFourmNewThread(props: {
  viewer: FourmUserRow;
  banner: FourmSiteBannerRow | null;
}) {
  return renderFourmLayout({
    title: "New Thread · 4orm",
    viewer: props.viewer,
    banner: props.banner,
    children: (
      <div class="f-card">
        <h1 style="margin:0 0 12px;font-size:18px">Start a new thread</h1>
        <form method="post" action="/forum/new">
          <label class="f-muted">Title</label>
          <input class="f-input" name="title" maxLength={200} required />
          <label class="f-muted">Format</label>
          <select class="f-select" name="content_format">
            <option value="bbcode">BBCode</option>
            <option value="markdown">Markdown</option>
            <option value="html">HTML</option>
          </select>
          <label class="f-muted">Body</label>
          <textarea class="f-textarea" name="content" required />
          <button class="f-btn" type="submit">
            Create thread
          </button>
        </form>
      </div>
    ),
  });
}

export function renderFourmThread(props: {
  thread: {
    id: number;
    title: string;
    custom_css: string;
    is_pinned: number;
    is_locked: number;
    author_username: string;
    created_at: string;
  };
  posts: Array<{
    id: number;
    author_username: string;
    author_display_name: string;
    author_avatar: string | null;
    author_signature: string;
    content: string;
    content_format: string;
    quoted_author: string | null;
    quoted_content: string | null;
    quoted_content_format: string | null;
    created_at: string;
  }>;
  viewer: FourmUserRow | null;
  banner: FourmSiteBannerRow | null;
}) {
  return renderFourmLayout({
    title: `${props.thread.title} · 4orm`,
    viewer: props.viewer,
    banner: props.banner,
    customCss: props.thread.custom_css,
    children: (
      <>
      <div class="f-card">
        <div class="f-muted">
          <a href="/forum">← Forum</a>
        </div>
        <h1 style="margin:6px 0 0;font-size:20px">
          {props.thread.is_pinned ? "📌 " : ""}
          {props.thread.is_locked ? "🔒 " : ""}
          {props.thread.title}
        </h1>
      </div>

      {props.posts.map((p) => (
        <article key={p.id} id={`post-${p.id}`} class="f-post">
          <div class="f-post-head">
            <div style="display:flex;align-items:center;gap:8px">
              {p.author_avatar ? (
                <img
                  class="f-avatar"
                  style="width:24px;height:24px"
                  src={`/uploads/${p.author_avatar}`}
                  alt={p.author_username}
                />
              ) : null}
              <a href={`/u/${encodeURIComponent(p.author_username)}`}>
                {p.author_display_name || p.author_username} (@{p.author_username})
              </a>
            </div>
            <span class="f-muted">
              #{p.id} · {p.created_at}
            </span>
          </div>
          <div class="f-post-body">
            {p.quoted_content ? (
              <blockquote>
                {p.quoted_author ? <div class="f-muted">@{p.quoted_author} wrote:</div> : null}
                <div
                  innerHTML={unsafeHTML(
                    renderFourmContentHtml(
                      p.quoted_content,
                      p.quoted_content_format || "bbcode",
                    ),
                  )}
                />
              </blockquote>
            ) : null}
            <div
              innerHTML={unsafeHTML(
                renderFourmContentHtml(p.content, p.content_format),
              )}
            />
          </div>
          {p.author_signature ? (
            <div
              class="f-post-sig"
              innerHTML={unsafeHTML(
                renderFourmContentHtml(p.author_signature, "bbcode"),
              )}
            />
          ) : null}
        </article>
      ))}

      {props.viewer && !props.thread.is_locked ? (
        <div class="f-card">
          <h2 style="margin:0 0 10px;font-size:15px">Reply</h2>
          <form method="post" action={`/forum/${props.thread.id}/reply`}>
            <textarea class="f-textarea" name="content" required />
            <button class="f-btn" type="submit">
              Post reply
            </button>
          </form>
        </div>
      ) : null}
      </>
    ),
  });
}

export function renderFourmChat(props: {
  messages: Array<{
    id: number;
    author_username: string;
    author_display_name: string;
    message: string;
    created_at: string;
  }>;
  viewer: FourmUserRow | null;
  banner: FourmSiteBannerRow | null;
}) {
  return renderFourmLayout({
    title: "Chat · 4orm",
    viewer: props.viewer,
    banner: props.banner,
    children: (
      <div class="f-card">
        <h1 style="margin:0 0 12px;font-size:18px">Community Chat</h1>
        <div style="max-height:60vh;overflow-y:auto;margin-bottom:14px">
          {props.messages.map((m) => (
            <div key={m.id} class="f-chat-row">
              <a href={`/u/${encodeURIComponent(m.author_username)}`}>
                @{m.author_username}
              </a>
              <span class="f-muted"> · {m.created_at}</span>
              <div>{m.message}</div>
            </div>
          ))}
        </div>
        {props.viewer ? (
          <form method="post" action="/chat" style="display:flex;gap:8px">
            <input
              class="f-input"
              style="margin:0;flex:1"
              name="message"
              placeholder="Say something..."
              maxLength={1000}
              required
            />
            <button class="f-btn" type="submit">
              Send
            </button>
          </form>
        ) : (
          <a class="f-btn" href="/login">
            Sign in to chat
          </a>
        )}
      </div>
    ),
  });
}

export function renderFourmSettings(props: {
  viewer: FourmUserRow;
  pages: FourmPageRow[];
  media: FourmMediaRow[];
  banner: FourmSiteBannerRow | null;
}) {
  const { viewer } = props;
  return renderFourmLayout({
    title: "Settings · 4orm",
    viewer,
    banner: props.banner,
    children: (
      <>
      <div class="f-card">
        <h1 style="margin:0 0 12px;font-size:18px">Profile Settings (@{viewer.username})</h1>
        <form method="post" action="/settings">
          <label class="f-muted">Display Name</label>
          <input class="f-input" name="display_name" value={viewer.display_name} />
          <label class="f-muted">Status Emoji</label>
          <input class="f-input" name="status_emoji" value={viewer.status_emoji} />
          <label class="f-muted">Status Text</label>
          <input class="f-input" name="status_text" value={viewer.status_text} />
          <label class="f-muted">Profile Content</label>
          <textarea class="f-textarea" name="content" value={viewer.content} />
          <label class="f-muted">Custom CSS</label>
          <textarea class="f-textarea" name="custom_css" value={viewer.custom_css} />
          <label class="f-muted">Forum Signature</label>
          <input class="f-input" name="forum_signature" value={viewer.forum_signature} />
          <button class="f-btn" type="submit">
            Save profile
          </button>
        </form>
      </div>

      <div class="f-card">
        <h2 style="margin:0 0 10px;font-size:15px">Your Pages ({props.pages.length})</h2>
        {props.pages.map((p) => (
          <div key={p.id} style="padding:4px 0">
            <a href={`/u/${encodeURIComponent(viewer.username)}/page/${encodeURIComponent(p.slug)}`}>
              /{p.slug} — {p.title}
            </a>
          </div>
        ))}
      </div>

      <div class="f-card">
        <h2 style="margin:0 0 10px;font-size:15px">Your Media ({props.media.length})</h2>
        <div class="f-muted">
          {props.media.slice(0, 20).map((m) => (
            <div key={m.id}>
              <a href={`/uploads/${m.storage_path}`} target="_blank" rel="noopener noreferrer">
                /uploads/{m.storage_path}
              </a>{" "}
              ({Math.round(m.size_bytes / 1024)} KB)
            </div>
          ))}
        </div>
      </div>
      </>
    ),
  });
}
