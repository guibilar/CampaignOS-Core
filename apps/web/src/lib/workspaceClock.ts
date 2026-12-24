/**
 * Which parts of this browser's workspace state hold a change the server may
 * not have yet.
 *
 * Read by useWorkspaceStateSync on load to decide, field by field, whether the
 * server snapshot or the local copy wins: a field with an unsent local change
 * keeps it (and sends it), every other field takes the server's. This used to
 * be one wall-clock timestamp compared against the server's `updatedAt` — two
 * clocks on two machines, so a browser running fast never hydrated and pushed
 * its stale copy over another device's work, and one running slow let the
 * server roll back a change this browser had not sent yet. Nothing here reads a
 * clock now.
 *
 * Each mark carries a fresh token, so a save can clear exactly the marks it
 * carried: a field edited again while that save was in flight keeps its newer
 * mark, and the change it describes is not lost behind the acknowledgement.
 */

export type WorkspaceField =
  "layout" | "recents" | "theme" | "presets" | "preferences";

export type WorkspaceDirtyMarks = Partial<Record<WorkspaceField, string>>;

function key(campaignId: string): string {
  return `campaignos:desktop:${campaignId}:dirty`;
}

// The single-timestamp key this replaced. Removed on the next write so it
// doesn't sit in storage forever; never read.
function legacyKey(campaignId: string): string {
  return `campaignos:desktop:${campaignId}:updatedAt`;
}

let tokenCounter = 0;

function newToken(): string {
  tokenCounter += 1;
  const random =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : String(Date.now());
  return `${random}:${tokenCounter}`;
}

function write(campaignId: string, marks: WorkspaceDirtyMarks): void {
  try {
    if (Object.keys(marks).length === 0) {
      localStorage.removeItem(key(campaignId));
    } else {
      localStorage.setItem(key(campaignId), JSON.stringify(marks));
    }
    localStorage.removeItem(legacyKey(campaignId));
  } catch {
    // Storage full or blocked — the sync falls back to trusting the server.
  }
}

const FIELDS: readonly WorkspaceField[] = [
  "layout",
  "recents",
  "theme",
  "presets",
  "preferences",
];

/** Records a genuine local edit to one workspace field. */
export function markLocalWorkspaceWrite(
  campaignId: string,
  field: WorkspaceField,
): void {
  const marks = readLocalWorkspaceWrite(campaignId) ?? {};
  marks[field] = newToken();
  write(campaignId, marks);
}

/** The fields with an unsent local change, or null when there are none. */
export function readLocalWorkspaceWrite(
  campaignId: string,
): WorkspaceDirtyMarks | null {
  try {
    const raw = localStorage.getItem(key(campaignId));
    if (!raw) {
      return null;
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return null;
    }
    const marks: WorkspaceDirtyMarks = {};
    for (const field of FIELDS) {
      const token = (parsed as Record<string, unknown>)[field];
      if (typeof token === "string") {
        marks[field] = token;
      }
    }
    return Object.keys(marks).length > 0 ? marks : null;
  } catch {
    return null;
  }
}

/**
 * Clears the marks a save carried, once the server has acknowledged it. A
 * field marked again since (its token changed) stays marked.
 */
export function clearLocalWorkspaceWrites(
  campaignId: string,
  carried: WorkspaceDirtyMarks,
): void {
  const marks = readLocalWorkspaceWrite(campaignId);
  if (!marks) {
    return;
  }
  let changed = false;
  for (const field of FIELDS) {
    if (carried[field] !== undefined && marks[field] === carried[field]) {
      delete marks[field];
      changed = true;
    }
  }
  if (changed) {
    write(campaignId, marks);
  }
}
