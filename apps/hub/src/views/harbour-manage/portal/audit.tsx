import type { RemixNode } from "remix/component";
import type { HarbourManageSnapshot } from "../../../orbs/harbour/store/index.ts";
import { renderAuditActivitySection } from "../audit.tsx";
import type { HarbourHrefBuilder } from "../helpers.ts";

export function renderPortalAuditTab(params: {
  snapshot: HarbourManageSnapshot;
  memberDirectory?: Record<string, { name: string; contact: string }>;
  searchQuery?: string;
  channelFilter?: string;
  basePath: string;
  extraQueryParams?: Record<string, string | undefined>;
  buildHref: HarbourHrefBuilder;
}): RemixNode {
  return renderAuditActivitySection({
    ...params,
    description:
      "Shared audit log of moderation, edits, MCP actions, and submissions.",
  });
}
