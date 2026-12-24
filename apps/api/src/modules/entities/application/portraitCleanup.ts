/**
 * Whether `url` is a portrait this entity's own upload wrote — the only
 * kind of previous image it is safe to delete when the portrait is replaced
 * or removed.
 *
 * `Entity.image` is caller-settable (updateEntity takes any uploaded-file
 * url), so it may name another record's file: deleting whatever it pointed
 * at would be an arbitrary-delete primitive. Only a single file directly
 * under `/uploads/<entityId>/` qualifies.
 */
export function isOwnedPortraitUrl(url: string, entityId: string): boolean {
  const prefix = `/uploads/${entityId}/`;

  if (!url.startsWith(prefix)) {
    return false;
  }

  const fileName = url.slice(prefix.length);

  return (
    fileName.length > 0 &&
    !fileName.includes("/") &&
    !fileName.includes("\\") &&
    fileName !== "." &&
    fileName !== ".."
  );
}

/**
 * The previous portrait to delete once `next` has replaced it, or null when
 * nothing should be deleted (no previous image, unchanged, or not this
 * entity's own file).
 */
export function replacedPortraitToDelete(
  previous: string | null,
  next: string | null,
  entityId: string,
): string | null {
  if (!previous || previous === next) {
    return null;
  }

  return isOwnedPortraitUrl(previous, entityId) ? previous : null;
}
