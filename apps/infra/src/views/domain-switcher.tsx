import { StudioDomainSwitcher, type StudioDomainItem } from "@harrhy/ui/studio";
import type { Handle, RemixNode } from "remix/component";
import {
  brandDomain,
  buildDomainSwitcherItems,
  currentDomainLabel,
  type SiteBrandId,
} from "../brand.ts";

export interface DomainSwitcherProps {
  currentId: SiteBrandId;
  requestUrl?: URL;
  enabled?: boolean;
  homeHref?: string;
  icon?: RemixNode;
}

export function resolveDomainSwitcherData(
  currentId: SiteBrandId,
  requestUrl?: URL,
  enabled = true,
): { currentDomain: string; items: StudioDomainItem[] } {
  const currentDomain = requestUrl
    ? currentDomainLabel(requestUrl, currentId)
    : brandDomain(currentId, new URL("https://harrhy.xyz"));
  const items =
    requestUrl && enabled
      ? buildDomainSwitcherItems(requestUrl, { currentId })
      : [];
  return { currentDomain, items };
}

export function DomainSwitcher(handle: Handle<DomainSwitcherProps>) {
  return () => {
    const {
      currentId,
      requestUrl,
      enabled = true,
      homeHref,
      icon,
    } = handle.props;
    const { currentDomain, items } = resolveDomainSwitcherData(
      currentId,
      requestUrl,
      enabled,
    );
    return (
      <StudioDomainSwitcher
        currentDomain={currentDomain}
        homeHref={homeHref ?? "/"}
        icon={icon}
        items={items}
      />
    );
  };
}
