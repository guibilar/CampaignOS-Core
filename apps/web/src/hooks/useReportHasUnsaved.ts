import { useEffect, useRef } from "react";

// Lifts a shell's "some window holds unsaved work" bit to whoever renders the
// shell (CampaignDesktopPage), which needs it for two things neither shell can
// do for itself: holding off a desktop↔mobile shell swap — the swap remounts
// every window and would drop the drafts — and the leave-the-page guards.
// Reports false on unmount, so a shell that goes away never leaves the page
// believing a draft still exists.
export function useReportHasUnsaved(
  hasUnsaved: boolean,
  onChange: ((hasUnsaved: boolean) => void) | undefined,
) {
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    onChangeRef.current?.(hasUnsaved);
  }, [hasUnsaved]);
  useEffect(() => () => onChangeRef.current?.(false), []);
}
