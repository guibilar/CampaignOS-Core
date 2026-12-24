// Pure helpers behind the Counters window. They live here rather than in the
// components so those files export components only (react-refresh) and so the
// rules are unit-testable without mounting anything.

// Mirrors the domain's MIN_COUNTER_STEPS/MAX_COUNTER_STEPS. Client-side
// clamping is a nicety — the API rejects anything outside this range too.
export const MIN_COUNTER_STEPS = 1;
export const MAX_COUNTER_STEPS = 24;
export const DEFAULT_COUNTER_STEPS = 6;

export function clampStepCount(value: number): number {
  if (!Number.isFinite(value)) {
    return DEFAULT_COUNTER_STEPS;
  }

  return Math.min(
    MAX_COUNTER_STEPS,
    Math.max(MIN_COUNTER_STEPS, Math.trunc(value)),
  );
}

/**
 * Clicking the segment that's currently last-filled un-ticks it, so one
 * control both fills and empties the track. Clicking anywhere else jumps
 * straight to that step.
 */
export function progressForSegmentClick(
  segmentIndex: number,
  filled: number,
): number {
  return segmentIndex === filled ? segmentIndex - 1 : segmentIndex;
}
