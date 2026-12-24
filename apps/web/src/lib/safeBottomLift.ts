// index.css's --safe-bottom-lift statically clamps env(safe-area-inset-bottom)
// to 34px (iOS's home indicator — the tallest inset that is ever genuinely
// hardware the page is drawn *underneath*). That protects real overlays
// (iOS's 34px indicator, Android's ~24px gesture pill) but Chrome on
// Android also reports the full height of a non-overlaying *3-button* nav
// bar (~48px) as the same inset, and a static clamp can only shrink that
// phantom value, not recognize it for what it is — MobileNavBar still ends
// up padded by a real 34px of dead space under its buttons on those
// devices, which is the "weird negative space" the clamp was meant to
// avoid, just a smaller helping of it.
//
// Anything above the tallest genuine value can only be that phantom report
// — real hardware never asks for more — so it collapses to 0 instead of
// being bounded down to 34.
export const MAX_GENUINE_SAFE_BOTTOM_PX = 34;

export function resolveSafeBottomLift(rawInsetPx: number): number {
  if (!Number.isFinite(rawInsetPx) || rawInsetPx <= 0) {
    return 0;
  }
  return rawInsetPx > MAX_GENUINE_SAFE_BOTTOM_PX ? 0 : rawInsetPx;
}
