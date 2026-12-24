import type { ComponentType } from "react";

// A theme-contributed replacement for one chrome icon slot (window
// controls, etc.) — same size/strokeWidth/className surface Icon already
// exposes, so a registered override is a drop-in swap for the lucide
// fallback ChromeIcon renders when nothing's registered.
export interface ChromeIconOverrideProps {
  size?: number;
  strokeWidth?: number;
  className?: string;
  "aria-hidden"?: boolean | "true" | "false";
}
export type ChromeIconOverrideComponent =
  ComponentType<ChromeIconOverrideProps>;

// Module-scoped, not a React context: ChromeIcon instances render inside
// Window (packages/ui itself), well below wherever apps/web would mount a
// provider, and there's exactly one active theme at a time app-wide. Kept
// framework-agnostic on the "name" side deliberately — packages/ui doesn't
// import plugin-sdk's ChromeIconName type, it just agrees on the same
// string values by convention (apps/web is the layer that knows both).
const overrides = new Map<string, ChromeIconOverrideComponent>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) {
    listener();
  }
}

export function setChromeIconOverride(
  name: string,
  component: ChromeIconOverrideComponent,
): void {
  overrides.set(name, component);
  notify();
}

export function clearChromeIconOverride(name: string): void {
  overrides.delete(name);
  notify();
}

export function clearAllChromeIconOverrides(): void {
  overrides.clear();
  notify();
}

export function getChromeIconOverride(
  name: string,
): ChromeIconOverrideComponent | undefined {
  return overrides.get(name);
}

export function subscribeChromeIconOverrides(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
