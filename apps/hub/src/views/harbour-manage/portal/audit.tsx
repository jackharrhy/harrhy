import type { Handle } from "remix/component";
import type { HarbourManageSnapshot } from "../../../orbs/harbour/store/index.ts";
import { AuditActivitySection } from "../audit.tsx";
import type { HarbourHrefBuilder } from "../helpers.ts";

export function PortalAuditTab(
  handle: Handle<{
    snapshot: HarbourManageSnapshot;
    memberDirectory?: Record<string, { name: string; contact: string }>;
    searchQuery?: string;
    page?: number;
    channelFilter?: string;
    basePath: string;
    extraQueryParams?: Record<string, string | undefined>;
    buildHref: HarbourHrefBuilder;
  }>,
) {
  return () => (
    <AuditActivitySection
      {...handle.props}
      description="Shared audit log of moderation, edits, MCP actions, and submissions."
    />
  );
}
