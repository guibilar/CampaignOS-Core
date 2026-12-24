/**
 * A file size a reader can hold in their head, not an exact one.
 *
 * KB below a megabyte and one decimal place above it, which is the
 * granularity that matters when the question is "will this fit" or "which of
 * these is the big one". Rounds up to 1 KB rather than reporting 0 KB, since
 * a file that exists is never nothing.
 *
 * Shared rather than redeclared: note attachments and the soundboard's
 * library allowance both report sizes, and two private copies is how the same
 * number ends up rendered two different ways in one app.
 */
export function formatBytes(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
