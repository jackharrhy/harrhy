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
  requestUrl?: URL | string;
  enabled?: boolean;
  homeHref?: string;
  icon?: RemixNode;
}

function parseRequestUrl(
  input: URL | string | undefined,
  currentId: SiteBrandId,
): URL | null {
  if (input instanceof URL) return input;
  if (typeof input === "string" && input.trim()) {
    try {
      return new URL(input);
    } catch {
      return null;
    }
  }
  void currentId;
  return null;
}

export function DomainSwitcher(handle: Handle<DomainSwitcherProps>) {
  return () => {
    const {
      currentId,
      requestUrl,
      enabled = false,
      homeHref,
      icon,
    } = handle.props;
    const url = parseRequestUrl(requestUrl, currentId);
    const currentDomain = url
      ? currentDomainLabel(url, currentId)
      : brandDomain(currentId, new URL("https://harrhy.xyz"));
    return (
      <StudioDomainSwitcher
        currentDomain={currentDomain}
        homeHref={homeHref ?? "/"}
        icon={icon}
        items={
          url && enabled
            ? buildDomainSwitcherItems(url, { currentId })
            : undefined
        }
      />
    );
  };
}
