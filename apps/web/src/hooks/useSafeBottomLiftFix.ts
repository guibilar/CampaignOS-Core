import { useLayoutEffect } from "react";

import { resolveSafeBottomLift } from "../lib/safeBottomLift";

// Applies resolveSafeBottomLift's correction on top of index.css's static
// `min(--safe-bottom, 34px)` clamp — see that function for why the clamp
// alone still leaves a real dead strip under MobileNavBar on Chrome/Android
// 3-button-nav devices. Mounted once by the mobile shell, since
// --safe-bottom-lift only matters there.
//
// Re-measures on resize/orientationchange: a phone rotating (or a
// foldable's screen changing) can change which case env() is even
// reporting, not just the viewport size.
export function useSafeBottomLiftFix() {
  useLayoutEffect(() => {
    const root = document.documentElement;

    function apply() {
      const raw = parseFloat(
        getComputedStyle(root).getPropertyValue("--safe-bottom"),
      );
      root.style.setProperty(
        "--safe-bottom-lift",
        `${resolveSafeBottomLift(raw)}px`,
      );
    }

    apply();
    window.addEventListener("resize", apply);
    window.addEventListener("orientationchange", apply);
    return () => {
      window.removeEventListener("resize", apply);
      window.removeEventListener("orientationchange", apply);
      // Falls back to index.css's static clamp once the mobile shell
      // (the only consumer) unmounts, rather than leaving an inline
      // override stuck at whatever the last reading was.
      root.style.removeProperty("--safe-bottom-lift");
    };
  }, []);
}
