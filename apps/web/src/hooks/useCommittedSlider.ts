import { useCallback, useRef, useState } from "react";

export interface CommittedSliderProps {
  value: number;
  onChange: (event: { target: { value: string } }) => void;
  onPointerUp: () => void;
  onKeyUp: () => void;
  onBlur: () => void;
}

/**
 * A range input that reports where it was let go, not everywhere it passed.
 *
 * The soundboard's faders drive mutations, and every soundscape mutation
 * re-reads the mix and broadcasts the whole thing to every member of the
 * campaign. Bound straight to `onChange` — which fires on `input`, i.e. per
 * pixel of a drag — one slow drag across a fader is dozens of round trips and
 * dozens of whole-mix pushes at everyone else's browser. For a seek it is
 * worse than chatty: each one re-anchors the playhead, so the table hears the
 * track stutter backwards for the length of the drag.
 *
 * While the pointer is down the pending value wins, so the thumb tracks the
 * finger with no server involved. On release it commits once.
 *
 * The pending value is held until the commit resolves rather than cleared
 * immediately: dropping it at commit time would snap the thumb back to the
 * server's old value for the length of the round trip, which reads as the
 * control fighting the hand that just moved it.
 */
export function useCommittedSlider(
  serverValue: number,
  commit: (value: number) => Promise<unknown> | unknown,
): CommittedSliderProps {
  const [pending, setPending] = useState<number | null>(null);
  // Read by the release handlers, which must see the value from the same
  // gesture rather than whatever a re-render happened to leave in state.
  const pendingRef = useRef<number | null>(null);

  const release = useCallback(() => {
    const value = pendingRef.current;

    if (value === null) {
      return;
    }

    pendingRef.current = null;

    // Cleared only once the server has the value, so the thumb never snaps
    // back mid-flight. Caught before that, and not merely `finally`d: a
    // rejected commit still has to hand control back rather than strand the
    // slider on a position nothing accepted, and `finally` alone re-throws
    // into nowhere. Reporting the failure is the caller's business — every
    // caller here funnels through the window's own error banner.
    void Promise.resolve(commit(value))
      .catch(() => {})
      // Not while a newer drag holds the thumb: its value is the one pending
      // now, and clearing it snapped the slider back under the pointer.
      .finally(() => {
        if (pendingRef.current === null) {
          setPending((current) => (current === value ? null : current));
        }
      });
  }, [commit]);

  return {
    value: pending ?? serverValue,
    onChange: (event) => {
      const next = Number(event.target.value);

      pendingRef.current = next;
      setPending(next);
    },
    // Three ways a drag can end, and all three have to commit or the value is
    // silently dropped: a pointer released, a key released (a range input is
    // arrow-key operable, and a keyboard user never fires a pointer event),
    // and focus lost mid-gesture.
    onPointerUp: release,
    onKeyUp: release,
    onBlur: release,
  };
}
