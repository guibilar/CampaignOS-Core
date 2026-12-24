import { createElement, useSyncExternalStore } from "react";
import type { LucideIcon } from "lucide-react";

import { Icon } from "../Icon/Icon";
import {
  getChromeIconOverride,
  subscribeChromeIconOverrides,
} from "./chromeIconRegistry";

export interface ChromeIconProps {
  // Matches the string values plugin-sdk's ChromeIconName constants use
  // (e.g. "windowClose") — kept a plain string here rather than importing
  // that type, so packages/ui stays plugin-agnostic; apps/web is the layer
  // that knows both vocabularies and keeps them in sync.
  name: string;
  fallback: LucideIcon;
  size?: number;
  strokeWidth?: number;
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}

// A theme-overridable icon slot: renders whatever a plugin theme has
// registered against `name` (see chromeIconRegistry), falling back to the
// given lucide icon when nothing's registered — which is every preset
// today, so this is a no-op swap until a theme actually overrides a name.
export function ChromeIcon({
  name,
  fallback,
  size,
  strokeWidth,
  ...rest
}: ChromeIconProps) {
  const override = useSyncExternalStore(
    subscribeChromeIconOverrides,
    () => getChromeIconOverride(name),
    () => getChromeIconOverride(name),
  );

  if (override) {
    // createElement rather than JSX: the component reference is resolved
    // dynamically from the registry, not declared during this render, but
    // react-hooks' static-components rule can't tell the difference from a
    // JSX tag alone.
    return createElement(override, { size, strokeWidth, ...rest });
  }

  return (
    <Icon icon={fallback} size={size} strokeWidth={strokeWidth} {...rest} />
  );
}
