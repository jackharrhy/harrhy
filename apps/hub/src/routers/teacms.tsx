import { currentLog } from "@harrhy/logger";
import {
  createHubStorageContract,
  siteMediaRuleId,
} from "../storage/contract.ts";
import {
  validateTeaCmsAssetUpload,
  type SiteId,
  type TeaCmsRouterDeps,
} from "@harrhy/teacms";
import type { SitePageRow } from "@harrhy/teacms/site-orb";
import {
  pageNeedsCrossOriginIsolation,
  type SitePluginDefinition,
} from "@harrhy/teacms/plugins";
import { brandOrigin, type SiteBrandId } from "../brand.ts";
import { reveal, type HubContext } from "../context.ts";
import { timingSafeEqualString } from "@harrhy/orbit/std";
import { warnCurrentLog } from "../logging.ts";
import { findCameraMediaInMarkdown } from "../plugins/camera/ssr.tsx";
import type { GuestbookEntryRow } from "../plugins/guestbook/orb.ts";
import type { PublicLettersData } from "../plugins/letters/ssr.tsx";
import type { SlideDeckRow } from "../plugins/slides/orb.ts";
import type {
  LetterIssueRow,
  LetterSettingsView,
  LetterSubmissionRow,
} from "../plugins/letters/orb.ts";
import { canonicalRouteId } from "@harrhy/teacms/site-orb";
import { buildNoteIndex } from "../shared/garden.ts";
import {
  getSiteKit,
  KNOWN_SITE_IDS,
  type HubSiteId,
  type SiteChrome,
} from "../shared/sites.ts";
import { sanitizeAssetPath } from "@harrhy/teacms";
import {
  buildSiteAssetUrl,
  kindFromName,
  sitePageRowToGardenNote,
} from "../site-adapter.ts";
import { fetchSiteAnalyticsFromTelemetry } from "../telemetry-enrichment.ts";
import { renderHtml } from "../views/html.ts";
import {
  CameraDarkroomPage,
  renderSitePreviewDocumentHtml,
  renderSitePreviewHtml,
  StandaloneSitePage,
} from "../views/standalone-site.tsx";
import { TeaCmsAssets } from "../views/teacms/assets.tsx";
import type { TeaCmsPluginTabItem } from "../views/teacms/chrome.tsx";
import { TeaCmsEditor } from "../views/teacms/editor.tsx";
import { TeaCmsPluginPage } from "../views/teacms/plugins.tsx";

const DEFAULT_STEVE_PAGES: readonly SitePageRow[] = [
  {
    rkey: "home",
    path: "home",
    title: "letters to steve",
    subtitle: "",
    og_image: "/asset/site/steve/steve.png",
    custom_layout: "",
    content: [
      "# letters to steve",
      "",
      "```component",
      "Image",
      "src: /asset/site/steve/steve.png",
      "alt: Steve",
      "align: center",
      "```",
      "",
      "```component",
      "Letters",
      "heading: dear steve,",
      "```",
    ].join("\n"),
    visibility: "public",
    theme: "steve",
    created_at: "",
    updated_at: 0,
    published_uri: "",
    space_uri: "",
  },
  {
    rkey: "closed",
    path: "closed",
    title: "closed",
    subtitle: "",
    og_image: "/asset/site/steve/steve.png",
    custom_layout: "",
    content: [
      "```component",
      "Image",
      "src: /asset/site/steve/steve.png",
      "alt: Steve",
      "align: center",
      "```",
    ].join("\n"),
    visibility: "public",
    theme: "steve",
    created_at: "",
    updated_at: 0,
    published_uri: "",
    space_uri: "",
  },
];

const DEFAULT_ROTUND_PAGES: readonly SitePageRow[] = [
  {
    rkey: "home",
    path: "home",
    title: "rotund.org",
    subtitle: "",
    og_image: "/asset/site/rotund/rotund.png",
    custom_layout: "",
    content: [
      "```component",
      "Image",
      "src: /asset/site/rotund/rotund.png",
      "alt: The rotund face",
      "width: 120",
      "align: center",
      "```",
      "",
      "rotund is out of commission right now. the synology nas got hit by some power outages so i'm waiting on a new power cord and a new ups.",
      "",
      "it'll be back up on a different system once that's sorted out. thanks for your patience.",
      "",
      '<span style="font-size:0.875rem;color:#555555">rotund.org team</span>',
    ].join("\n"),
    visibility: "public",
    theme: "rotund",
    created_at: "",
    updated_at: 0,
    published_uri: "",
    space_uri: "",
  },
];

const DEFAULT_CAMERA_PAGES: readonly SitePageRow[] = [
  {
    rkey: "home",
    path: "home",
    title: "jack.camera",
    subtitle: "",
    og_image: "",
    custom_layout: "",
    content: ["# jack.camera", ""].join("\n"),
    visibility: "public",
    theme: "camera",
    created_at: "",
    updated_at: 0,
    published_uri: "",
    space_uri: "",
  },
];

function withDefaultSitePages(
  siteId: SiteId,
  pages: SitePageRow[],
): SitePageRow[] {
  const defaults =
    siteId === "steve"
      ? DEFAULT_STEVE_PAGES
      : siteId === "rotund"
        ? DEFAULT_ROTUND_PAGES
        : siteId === "camera"
          ? DEFAULT_CAMERA_PAGES
          : null;
  if (!defaults) return pages;
  const existing = new Set(pages.map((p) => canonicalRouteId(p.path)));
  const missing = defaults.filter(
    (p) => !existing.has(canonicalRouteId(p.path)),
  );
  return missing.length > 0 ? [...missing, ...pages] : pages;
}

async function loadPluginTabItems(
  hub: HubContext,
  siteId: SiteId,
  plugins: readonly SitePluginDefinition[],
): Promise<TeaCmsPluginTabItem[]> {
  const items: TeaCmsPluginTabItem[] = [];
  for (const plugin of plugins) {
    const orb = plugin.orb
      ? hub.plugins.getClient(siteId, plugin.id)
      : undefined;
    for (const tab of plugin.cms?.tabs ?? []) {
      const badge = tab.badge ? await tab.badge({ siteId, orb }) : null;
      items.push({
        pluginId: plugin.id,
        tabId: tab.id,
        label: tab.label,
        badge,
      });
    }
  }
  return items;
}

async function loadSitePreviewPluginData(
  hub: HubContext,
  siteId: SiteId,
  plugins: readonly SitePluginDefinition[],
): Promise<{
  guestbookEntries?: GuestbookEntryRow[];
  slideDecks?: SlideDeckRow[];
  letters?: PublicLettersData;
}> {
  const [guestbookEntries, slideDecks, letters] = await Promise.all([
    plugins.some((p) => p.id === "guestbook")
      ? hub.plugins
          .getClient(siteId, "guestbook")
          .readViews()
          .then((v) => (v.entries as GuestbookEntryRow[]) ?? [])
      : Promise.resolve(undefined),
    plugins.some((p) => p.id === "slides")
      ? hub.plugins
          .getClient(siteId, "slides")
          .readViews()
          .then((v) => (v.decks as SlideDeckRow[]) ?? [])
      : Promise.resolve(undefined),
    plugins.some((p) => p.id === "letters")
      ? hub.plugins
          .getClient(siteId, "letters")
          .readViews()
          .then((v): PublicLettersData => ({
            settings: (v.settings as LetterSettingsView) ?? {
              is_enabled: false,
              updated_at: 0,
            },
            issues: (v.issues as LetterIssueRow[]) ?? [],
            submissions: (v.submissions as LetterSubmissionRow[]) ?? [],
          }))
      : Promise.resolve(undefined),
  ]);
  return { guestbookEntries, slideDecks, letters };
}

export function buildTeaCmsDeps(hub: HubContext): TeaCmsRouterDeps {
  const deps: TeaCmsRouterDeps = {
    knownSiteIds: KNOWN_SITE_IDS,
    defaultSiteId: "jack",
    getSession: (req) => hub.auth.readSession(req),
    getAuthOrigin: (url) => hub.auth.buildSubdomainOrigin(url, "auth"),
    getSitePublicOrigin: (url, siteId) =>
      brandOrigin(`hub:${siteId}` as SiteBrandId, url, hub.config.localDomain),
    getLocalDomain: () => hub.config.localDomain,
    getSessionSecret: () => reveal(hub.secrets.sessionSecret),
    isDevLocalPds: () => hub.config.isDevLocalPds,
    verifyAdminImportBearer(request) {
      const expected = hub.env.ORBIT_PDS_ADMIN_PASSWORD?.trim();
      if (!expected) return false;
      const auth = request.headers.get("Authorization") ?? "";
      const provided = auth.startsWith("Bearer ")
        ? auth.slice("Bearer ".length).trim()
        : "";
      return Boolean(provided && timingSafeEqualString(provided, expected));
    },
    isOperator: (session) =>
      Boolean(hub.config.operatorDid && session.did === hub.config.operatorDid),
    canAccessSite: (session, siteId) => {
      currentLog()?.set({ "site.id": siteId });
      return hub.sites.canAccess(session, siteId);
    },
    async getAccessibleSiteIds(session) {
      if (hub.config.operatorDid && session.did === hub.config.operatorDid) {
        return [...KNOWN_SITE_IDS];
      }
      const checks = await Promise.all(
        KNOWN_SITE_IDS.map(async (id) =>
          (await hub.sites.canAccess(session, id)) ? id : null,
        ),
      );
      return checks.filter((id): id is HubSiteId => id !== null);
    },
    canonicalRouteId,
    listSitePages: async (siteId) =>
      withDefaultSitePages(siteId, (await hub.sites.getViews(siteId)).pages),
    getSiteChrome: (siteId) => hub.sites.getChrome(siteId),
    getSiteStats: (siteId, origin) => hub.sites.getStorageStats(siteId, origin),
    connectSiteWs: (siteId, session, request) =>
      hub.sites.connectWs(siteId, session, request),
    async uploadSiteAssetToR2(siteId, session, file, folder) {
      currentLog()?.set({ "site.id": siteId });
      if (!deps.isOperator(session)) {
        const access = await hub.sites.checkManagedSpaceAccess(
          siteId,
          session.did,
        );
        if (!access.write) {
          return {
            ok: false,
            status: 403,
            error: "Forbidden: editor role required to upload assets.",
          };
        }
      }
      const rawCheck = validateTeaCmsAssetUpload(file.name, file.type);
      if (!rawCheck.ok) {
        return rawCheck;
      }
      const rawPath = folder ? `${folder}/${file.name}` : file.name;
      const safeName = sanitizeAssetPath(rawPath);
      if (!safeName) {
        return {
          ok: false,
          status: 400,
          error: "Invalid asset filename",
        };
      }
      const safeCheck = validateTeaCmsAssetUpload(safeName, file.type);
      if (!safeCheck.ok) {
        return safeCheck;
      }
      const stats = await hub.sites.getStorageStats(siteId, "http://localhost");
      const existingUploaded = stats.assets.find(
        (a) => a.name === safeName && a.source === "uploaded",
      );
      const existingBytes = existingUploaded?.size ?? 0;
      if (stats.totalBytes - existingBytes + file.size > stats.quotaBytes) {
        return {
          ok: false,
          status: 413,
          error: `Upload (${Math.ceil(file.size / 1024)} KB) exceeds site storage limit (${Math.round(stats.quotaBytes / (1024 * 1024))} MB).`,
        };
      }
      const bytes = await file.arrayBuffer();
      if (
        stats.totalBytes - existingBytes + bytes.byteLength >
        stats.quotaBytes
      ) {
        return {
          ok: false,
          status: 413,
          error: `Upload (${Math.ceil(bytes.byteLength / 1024)} KB) exceeds site storage limit (${Math.round(stats.quotaBytes / (1024 * 1024))} MB).`,
        };
      }
      const bucket = hub.media.getBucket(siteId);
      const bucketName =
        siteId === "andrew"
          ? "andrew-media"
          : siteId === "luke"
            ? "luke-media"
            : "harrhy-media";
      const storage = createHubStorageContract(hub.env, {
        bucketOverrides: { [bucketName]: bucket },
      });
      const isRefKey = siteId === "jack" && safeName.startsWith("ref/");
      const principal = { did: session.did, hasCapability: true };
      const contentType = file.type || "application/octet-stream";
      const uploadedAt = new Date().toISOString();

      const rpcHolder: {
        current: { ok: boolean; status: number; error?: string } | null;
      } = { current: null };
      const registerAsset = async (r: { r2Key: string }) => {
        const rpc = await hub.sites.callRpc(
          siteId,
          { did: session.did, handle: session.handle },
          "registerAsset",
          {
            name: safeName,
            mimeType: contentType,
            sizeBytes: bytes.byteLength,
            r2Key: r.r2Key,
            uploadedAt,
          },
        );
        rpcHolder.current = rpc;
        if (!rpc.ok) {
          throw new Error(rpc.error ?? "Upload failed");
        }
        return rpc;
      };
      const putOpts = {
        httpMetadata: { contentType },
        rawFilename: file.name,
      };
      try {
        const { receipt } = isRefKey
          ? await (() => {
              const rest = safeName.slice("ref/".length);
              const slash = rest.indexOf("/");
              return storage.openScope("ref-board-media", principal).putAndTrack(
                {
                  segment: slash === -1 ? rest : rest.slice(0, slash),
                  path: slash === -1 ? "" : rest.slice(slash + 1),
                },
                bytes,
                putOpts,
                registerAsset,
              );
            })()
          : await storage
              .openScope(siteMediaRuleId(siteId), principal)
              .putAndTrack({ path: safeName }, bytes, putOpts, registerAsset);
        const url = receipt.publicUrl ?? buildSiteAssetUrl(siteId, safeName);
        return {
          ok: true,
          asset: {
            name: safeName,
            size: bytes.byteLength,
            kind: kindFromName(safeName),
            url,
            source: "uploaded",
          },
        };
      } catch (err) {
        const failedRpc = rpcHolder.current;
        if (failedRpc && !failedRpc.ok) {
          const status =
            failedRpc.status === 400 &&
            failedRpc.error &&
            /storage quota|storage limit|exceed/i.test(failedRpc.error)
              ? 413
              : failedRpc.status;
          return {
            ok: false,
            status,
            error: failedRpc.error ?? "Upload failed",
          };
        }
        return {
          ok: false,
          status: 400,
          error: err instanceof Error ? err.message : "Upload failed",
        };
      }
    },
    async devImportSite(siteId, body) {
      currentLog()?.set({ "site.id": siteId });
      if (!hub.config.operatorDid) {
        throw new Error("Operator DID not configured");
      }
      const operatorActor = {
        did: hub.config.operatorDid,
        handle: `jack.${hub.config.localDomain}`,
      };
      const bucket = hub.media.getBucket(siteId);
      if (body.chrome) {
        await hub.sites.callRpc(siteId, operatorActor, "setSetting", {
          key: "chrome_json",
          value: JSON.stringify(body.chrome),
        });
      }
      if (body.replaceAssets) {
        const cleared = await hub.sites.callRpc(
          siteId,
          operatorActor,
          "clearAssets",
          {},
        );
        const oldKeys =
          (cleared.result as { r2Keys?: string[] } | undefined)?.r2Keys ?? [];
        for (const k of oldKeys) {
          await bucket.delete(k);
        }
      }
      for (const asset of body.assets ?? []) {
        if (!asset.name || !asset.base64) continue;
        const safeName = sanitizeAssetPath(asset.name);
        if (!safeName) continue;
        const binary = atob(asset.base64);
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) {
          bytes[i] = binary.charCodeAt(i);
        }
        const contentType = asset.contentType || "application/octet-stream";
        const r2Key = hub.media.mediaKey(siteId, safeName);
        const importBucketName =
          siteId === "andrew"
            ? "andrew-media"
            : siteId === "luke"
              ? "luke-media"
              : "harrhy-media";
        const importStorage = createHubStorageContract(hub.env, {
          bucketOverrides: { [importBucketName]: bucket },
        });
        const importScope = importStorage.openScope(
          siteId === "jack" && safeName.startsWith("ref/")
            ? "ref-board-media"
            : siteMediaRuleId(siteId),
          { did: operatorActor.did, isOperator: true },
        );
        await importScope.putExistingKey(r2Key, bytes, {
          httpMetadata: { contentType },
        });
        await hub.sites.callRpc(siteId, operatorActor, "registerAsset", {
          name: safeName,
          mimeType: contentType,
          sizeBytes: bytes.byteLength,
          r2Key,
          uploadedAt: new Date().toISOString(),
        });
      }
      if (body.replace) {
        await hub.sites.callRpc(siteId, operatorActor, "clearPages", {});
      }
      let imported = 0;
      for (const entry of body.entries ?? []) {
        if (!entry.rkey || !entry.title) continue;
        await hub.sites.callRpc(siteId, operatorActor, "savePage", {
          rkey: entry.rkey,
          path: entry.path ?? entry.rkey,
          title: entry.title,
          subtitle: entry.subtitle ?? "",
          ogImage: entry.ogImage ?? "",
          customLayout: entry.customLayout ?? "",
          content: entry.content ?? "",
          visibility: "public",
          theme: siteId,
          createdAt: entry.createdAt ?? new Date().toISOString(),
          publishedUri: "",
        });
        imported += 1;
      }
      const operatorSession = {
        ...operatorActor,
        accessJwt: "",
        refreshJwt: "",
        pdsUrl: "",
        isLocal: false,
      };
      for (const board of body.refBoards ?? []) {
        if (!board.title || !board.canvas) continue;
        const rpc = await hub.plugins
          .getClient(siteId, "ref")
          .callRpc(operatorSession, "importCanvas", {
            boardId: board.boardId,
            title: board.title,
            canvas: board.canvas,
            linkPreviews: board.linkPreviews,
            replace: board.replace ?? true,
          });
        if (!rpc.ok) {
          throw new Error(
            `Ref importCanvas failed for ${board.title}: ${rpc.error ?? rpc.status}`,
          );
        }
        imported += 1;
      }
      return { imported };
    },
    async renderEditorHtml(props) {
      const allNotes = withDefaultSitePages(props.siteId, props.pages).map(
        sitePageRowToGardenNote,
      );
      const index = buildNoteIndex(allNotes);
      const note = index.byRouteId.get(props.routeId);
      const [plugins, themeTokens] = await Promise.all([
        hub.plugins.getEnabled(props.siteId),
        hub.sites.getThemeTokens(props.siteId),
      ]);
      const site = getSiteKit(props.siteId);
      const [pluginTabs, pluginData] = await Promise.all([
        loadPluginTabItems(hub, props.siteId, plugins),
        loadSitePreviewPluginData(hub, props.siteId, plugins),
      ]);
      const pluginComponents = plugins.flatMap((p) => p.components ?? []);
      const pageInspectors = plugins
        .filter((p) => p.cms?.pageInspector)
        .map((p) => ({
          id: p.cms!.pageInspector!.id,
          label: p.cms!.pageInspector!.label,
          text: p.cms!.pageInspector!.render({
            siteId: props.siteId,
            routeId: props.routeId,
          }),
        }));
      const previewTitle =
        note?.title ??
        (props.routeId
          .split("/")
          .at(-1)
          ?.replace(/-/g, " ")
          .replace(/\b\w/g, (c) => c.toUpperCase()) ||
          "Untitled");
      const ssrPreviewDocHtml = await renderSitePreviewDocumentHtml({
        site,
        path: props.routeId,
        title: previewTitle,
        subtitle: note?.subtitle ?? "",
        content: note?.content ?? "",
        allNotes,
        chrome: props.chrome as SiteChrome | undefined,
        themeTokens,
        origin: props.origin,
        ...pluginData,
      });
      return renderHtml(
        <TeaCmsEditor
          user={props.user}
          isOperator={Boolean(
            hub.config.operatorDid && props.user.did === hub.config.operatorDid,
          )}
          localDomain={props.localDomain}
          site={site}
          sites={props.siteIds.map(getSiteKit)}
          routeId={props.routeId}
          note={note}
          allNotes={allNotes}
          stats={props.stats}
          chrome={props.chrome as SiteChrome | undefined}
          themeTokens={themeTokens}
          origin={props.origin}
          sitePublicOrigin={props.sitePublicOrigin}
          pluginTabs={pluginTabs}
          pluginComponents={pluginComponents}
          pageInspectors={pageInspectors}
          ssrPreviewDocHtml={ssrPreviewDocHtml}
        />,
      );
    },
    async renderAssetsHtml(props) {
      const plugins = await hub.plugins.getEnabled(props.siteId);
      const pluginTabs = await loadPluginTabItems(hub, props.siteId, plugins);
      return renderHtml(
        <TeaCmsAssets
          user={props.user}
          isOperator={props.isOperator}
          localDomain={props.localDomain}
          origin={props.origin}
          site={getSiteKit(props.siteId)}
          sites={props.siteIds.map(getSiteKit)}
          allNotes={props.pages.map(sitePageRowToGardenNote)}
          stats={props.stats}
          sitePublicOrigin={props.sitePublicOrigin}
          pluginTabs={pluginTabs}
        />,
      );
    },
    async renderPreviewHtml(props) {
      const [plugins, themeTokens] = await Promise.all([
        hub.plugins.getEnabled(props.siteId),
        hub.sites.getThemeTokens(props.siteId),
      ]);
      const pluginData = await loadSitePreviewPluginData(
        hub,
        props.siteId,
        plugins,
      );
      return renderSitePreviewHtml({
        site: getSiteKit(props.siteId),
        path: props.path,
        title: props.title,
        subtitle: props.subtitle,
        content: props.content,
        allNotes: withDefaultSitePages(props.siteId, props.pages).map(
          sitePageRowToGardenNote,
        ),
        chrome: props.chrome as SiteChrome | undefined,
        themeTokens,
        origin: props.origin,
        ...pluginData,
      });
    },
    async renderStandaloneSiteHtml(props) {
      const allNotes = withDefaultSitePages(props.siteId, props.pages).map(
        sitePageRowToGardenNote,
      );
      const index = buildNoteIndex(allNotes);
      const [plugins, themeTokens] = await Promise.all([
        hub.plugins.getEnabled(props.siteId),
        hub.sites.getThemeTokens(props.siteId),
      ]);
      let letters: PublicLettersData | undefined;
      if (plugins.some((p) => p.id === "letters")) {
        const letterViews = await hub.plugins
          .getClient(props.siteId, "letters")
          .readViews();
        letters = {
          settings: (letterViews.settings as LetterSettingsView) ?? {
            is_enabled: false,
            updated_at: 0,
          },
          issues: (letterViews.issues as LetterIssueRow[]) ?? [],
          submissions: (letterViews.submissions as LetterSubmissionRow[]) ?? [],
        };
      }
      const effectiveRouteId =
        props.siteId === "steve" &&
        props.routeId === "home" &&
        letters &&
        !letters.settings.is_enabled &&
        index.byRouteId.has("closed")
          ? "closed"
          : props.routeId;
      const matched =
        index.byRouteId.get(effectiveRouteId) ??
        (effectiveRouteId === "home"
          ? (index.byRouteId.get("about") ?? allNotes[0])
          : undefined);
      if (!matched) {
        if (props.siteId === "camera") {
          const segments = props.routeId.split("/").filter(Boolean);
          if (segments.length === 2) {
            const [gallerySlug, mediaKey] = segments;
            const gallery = index.byRouteId.get(gallerySlug!);
            if (gallery) {
              if (gallery.visibility === "private" && !props.canViewPrivate) {
                return { status: 403, needsAuth: true };
              }
              const media = findCameraMediaInMarkdown(
                gallery.content,
                mediaKey!,
              );
              if (media) {
                const res = await renderHtml(
                  <CameraDarkroomPage
                    site={getSiteKit(props.siteId)}
                    gallerySlug={gallerySlug!}
                    galleryTitle={gallery.title}
                    media={media}
                  />,
                );
                return { status: 200, response: res };
              }
            }
          }
        }
        const visible = allNotes.filter((n) => n.visibility !== "private");
        const res = await renderHtml(
          <StandaloneSitePage
            site={getSiteKit(props.siteId)}
            path={props.routeId}
            title="Page not found"
            content={
              "# Page not found\n\nNothing lives at this address. It may have moved, or the link has a typo.\n\n[Back to the home page](/)"
            }
            allNotes={props.canViewPrivate ? allNotes : visible}
            chrome={props.chrome as SiteChrome | undefined}
            themeTokens={themeTokens}
            linkBase=""
          />,
          404,
        );
        return { status: 404, response: res };
      }
      if (matched.visibility === "private" && !props.canViewPrivate) {
        return { status: 403, needsAuth: true };
      }
      const visibleNotes = props.canViewPrivate
        ? allNotes
        : allNotes.filter((n) => n.visibility !== "private");
      let guestbookEntries: GuestbookEntryRow[] | undefined;
      if (plugins.some((p) => p.id === "guestbook")) {
        const gbViews = await hub.plugins
          .getClient(props.siteId, "guestbook")
          .readViews();
        guestbookEntries = (gbViews.entries as GuestbookEntryRow[]) ?? [];
      }
      let slideDecks: SlideDeckRow[] | undefined;
      if (plugins.some((p) => p.id === "slides")) {
        const slideViews = await hub.plugins
          .getClient(props.siteId, "slides")
          .readViews();
        slideDecks = (slideViews.decks as SlideDeckRow[]) ?? [];
      }
      const res = await renderHtml(
        <StandaloneSitePage
          site={getSiteKit(props.siteId)}
          path={matched.path ?? effectiveRouteId}
          title={matched.title}
          content={matched.content}
          allNotes={visibleNotes}
          chrome={props.chrome as SiteChrome | undefined}
          themeTokens={themeTokens}
          linkBase=""
          searchParams={props.url.searchParams}
          guestbookEntries={guestbookEntries}
          slideDecks={slideDecks}
          letters={letters}
        />,
      );
      if (pageNeedsCrossOriginIsolation(matched.content, plugins)) {
        res.headers.set("Cross-Origin-Opener-Policy", "same-origin");
        res.headers.set("Cross-Origin-Embedder-Policy", "require-corp");
      }
      return { status: 200, response: res };
    },
    async handlePluginAdminTab(props) {
      const plugins = await hub.plugins.getEnabled(props.siteId);
      const plugin = plugins.find((p) => p.id === props.pluginId);
      const tab = plugin?.cms?.tabs?.find((t) => t.id === props.tabId);
      if (!plugin || !tab) {
        return new Response("Plugin tab not found", { status: 404 });
      }
      const orb = plugin.orb
        ? hub.plugins.getClient(props.siteId, plugin.id)
        : undefined;
      const ctx = {
        request: props.request,
        url: props.url,
        siteId: props.siteId,
        siteIds: props.siteIds,
        session: props.session,
        localDomain: props.localDomain,
        sitePublicOrigin: props.sitePublicOrigin,
        authOrigin: props.authOrigin,
        orb,
        fetchSiteAnalytics: (days?: number) =>
          fetchSiteAnalyticsFromTelemetry(hub.env, props.siteId, days),
        getSiteChrome: () => hub.sites.getChrome(props.siteId),
        async setSiteChrome(chrome: unknown) {
          await hub.sites.callRpc(
            props.siteId,
            { did: props.session.did, handle: props.session.handle },
            "setSetting",
            {
              key: "chrome_json",
              value: JSON.stringify(chrome ?? {}),
            },
          );
        },
        async renderSiteHomePreview() {
          const [views, chrome, themeTokens] = await Promise.all([
            hub.sites.getViews(props.siteId),
            hub.sites.getChrome(props.siteId),
            hub.sites.getThemeTokens(props.siteId),
          ]);
          const pluginData = await loadSitePreviewPluginData(
            hub,
            props.siteId,
            plugins,
          );
          const pages = withDefaultSitePages(props.siteId, views.pages);
          const allNotes = pages.map(sitePageRowToGardenNote);
          const index = buildNoteIndex(allNotes);
          const home =
            index.byRouteId.get("home") ??
            index.byRouteId.get("about") ??
            allNotes[0];
          return renderSitePreviewDocumentHtml({
            site: getSiteKit(props.siteId),
            path: home?.path ?? "home",
            title: home?.title ?? getSiteKit(props.siteId).name,
            subtitle: home?.subtitle,
            content: home?.content ?? "",
            allNotes,
            chrome: chrome as SiteChrome | undefined,
            themeTokens,
            origin: props.url.origin,
            ...pluginData,
          });
        },
        uploadSiteAsset: async (file: File, folder?: string) => {
          const out = await deps.uploadSiteAssetToR2(
            props.siteId,
            props.session,
            file,
            folder,
          );
          if (!out.ok) {
            return {
              ok: false,
              status: out.status,
              error: out.error,
            };
          }
          const uploaded = out.asset as {
            name: string;
            url: string;
            size: number;
          };
          return {
            ok: true,
            status: 200,
            asset: {
              name: uploaded.name,
              url: uploaded.url,
              mimeType: file.type || "application/octet-stream",
              sizeBytes: uploaded.size,
            },
          };
        },
      };
      if (props.request.method === "POST") {
        if (!deps.isOperator(props.session)) {
          const access = await hub.sites.checkManagedSpaceAccess(
            props.siteId,
            props.session.did,
          );
          if (!access.write) {
            return new Response(
              "Forbidden: editor role required for plugin actions.",
              { status: 403 },
            );
          }
        }
        if (!tab.handleAction) {
          return new Response("Method not allowed", { status: 405 });
        }
        return tab.handleAction(ctx);
      }
      const fragmentRes = await tab.render(ctx);
      const isFrameReq =
        props.url.searchParams.get("frame") === "1" ||
        props.request.headers.get("X-Remix-Frame") === "cms-main";
      const contentType = fragmentRes.headers.get("Content-Type") ?? "";
      const isHtml = contentType.includes("text/html");
      if (isFrameReq || !fragmentRes.ok || !isHtml) {
        return fragmentRes;
      }
      const fragmentHtml = await fragmentRes.text();
      const [siteViews, stats, pluginTabs] = await Promise.all([
        hub.sites.getViews(props.siteId),
        hub.sites.getStorageStats(props.siteId, props.url.origin),
        loadPluginTabItems(hub, props.siteId, plugins),
      ]);
      const allNotes = withDefaultSitePages(props.siteId, siteViews.pages).map(
        sitePageRowToGardenNote,
      );
      const res = await renderHtml(
        <TeaCmsPluginPage
          user={{ did: props.session.did, handle: props.session.handle }}
          isOperator={deps.isOperator(props.session)}
          localDomain={props.localDomain}
          origin={props.url.origin}
          site={getSiteKit(props.siteId)}
          sites={props.siteIds.map(getSiteKit)}
          allNotes={allNotes}
          stats={stats}
          sitePublicOrigin={props.sitePublicOrigin}
          authOrigin=""
          pluginTabs={pluginTabs}
          pluginKey={`${plugin.id}:${tab.id}`}
          pluginLabel={tab.label}
          slot={tab.slot ?? "main"}
          fragmentHtml={fragmentHtml}
        />,
      );
      if (plugin.components?.some((c) => c.isolated)) {
        res.headers.set("Cross-Origin-Opener-Policy", "same-origin");
        res.headers.set("Cross-Origin-Embedder-Policy", "require-corp");
      }
      return res;
    },
    async handlePublicPluginRequest(props) {
      const plugins = await hub.plugins.getEnabled(props.siteId);
      const plugin = plugins.find((p) => p.id === props.pluginId);
      if (!plugin?.public) {
        return new Response("Plugin not enabled for this site", {
          status: 404,
        });
      }
      const orb = plugin.orb
        ? hub.plugins.getClient(props.siteId, plugin.id)
        : undefined;
      return plugin.public.handleRequest({
        request: props.request,
        url: props.url,
        siteId: props.siteId,
        subpath: props.subpath,
        orb,
        async getRuntimeAsset(key) {
          const obj = await hub.media.getBucket("jack").get(`_runtime/${key}`);
          if (!obj) return null;
          return {
            body: obj.body,
            contentType: obj.httpMetadata?.contentType,
          };
        },
      });
    },
    async serveDefaultSiteAsset(request, name) {
      const staticRes = await hub.media.fetchStaticAsset(request);
      if (staticRes.status !== 404) return staticRes;
      return hub.media.serveR2Asset("jack", name);
    },
    async serveSiteAsset(siteId, request, name) {
      if (siteId === "jack") {
        const staticRes = await hub.media.fetchStaticAsset(request);
        if (staticRes.status !== 404) return staticRes;
      }
      return hub.media.serveR2Asset(siteId, name);
    },
  };
  return deps;
}
