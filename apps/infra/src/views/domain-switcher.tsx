import { StudioDomainSwitcher } from "@harrhy/ui/studio";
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

export function DomainSwitcher(handle: Handle<DomainSwitcherProps>) {
  return () => {
    const {
      currentId,
      requestUrl,
      enabled = true,
      homeHref,
      icon,
    } = handle.props;
    const currentDomain = requestUrl
      ? currentDomainLabel(requestUrl, currentId)
      : brandDomain(currentId, new URL("https://harrhy.xyz"));
    return (
      <StudioDomainSwitcher
        currentDomain={currentDomain}
        homeHref={homeHref ?? "/"}
        icon={icon}
        items={
          requestUrl && enabled
            ? buildDomainSwitcherItems(requestUrl, { currentId })
            : undefined
        }
      />
    );
  };
}
