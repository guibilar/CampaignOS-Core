import { expect } from "vitest";

/** How long a push may take, publish to delivery, and still feel live. */
export const FLUID_MS = Number(process.env.E2E_FLUID_MS ?? 2_000);

const samples: { label: string; ms: number }[] = [];

/**
 * Records publish→delivery latency for one assertion and fails it past the
 * fluid bound. `startedAt` is taken just before the triggering mutation was
 * sent, so the figure includes the mutation's own round trip.
 */
export function latency(label: string, startedAt: number, at: number): number {
  const ms = at - startedAt;
  samples.push({ label, ms });
  expect(ms, `${label} took ${ms}ms`).toBeLessThan(FLUID_MS);
  return ms;
}

export function timingSummary(file: string): string {
  if (samples.length === 0) {
    return `${file}: no timed deliveries`;
  }
  const sorted = samples.map((s) => s.ms).sort((a, b) => a - b);
  const p = (q: number) =>
    sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))];
  const worst = samples.reduce((a, b) => (b.ms > a.ms ? b : a));
  return (
    `${file}: ${samples.length} timed deliveries, median ${p(0.5)}ms, ` +
    `p95 ${p(0.95)}ms, max ${worst.ms}ms (${worst.label})`
  );
}
