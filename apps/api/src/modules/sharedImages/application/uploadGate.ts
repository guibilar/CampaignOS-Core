import {
  canViewEntity,
  canViewEventVisibility,
  canViewMapVisibility,
  canViewNoteRecord,
  type CampaignRole,
  type EntityVisibility,
  type EventVisibility,
  type MapVisibility,
  type NoteVisibility,
} from "@campaignos/domain";

/** The owning record's own read rule, carried as the fields it is decided on. */
export type UploadGate =
  | { kind: "map"; visibility: MapVisibility }
  | { kind: "event"; visibility: EventVisibility }
  | {
      kind: "entity";
      visibility: EntityVisibility;
      ownerUserId: string | null;
    }
  | {
      kind: "note";
      authorId: string;
      visibility: NoteVisibility;
      recipientIds: string[];
    };

/**
 * Whether a member may read a file whose owning record carries `gate` — the
 * same predicate the record's own GraphQL read uses.
 *
 * One function for both questions that need it: the `/uploads` route serving
 * a file, and SharedImageService deciding whether the sharer may hand it on.
 * Two copies of this rule would drift, and the one that drifted would be an
 * access-control check.
 */
export function mayReadUploadGate(
  gate: UploadGate,
  role: CampaignRole,
  userId: string,
): boolean {
  switch (gate.kind) {
    case "map":
      return canViewMapVisibility(gate.visibility, role);
    case "entity":
      return canViewEntity(
        { Visibility: gate.visibility, OwnerUserId: gate.ownerUserId },
        role,
        userId,
      );
    case "note":
      return canViewNoteRecord(gate, userId, role);
    case "event":
      return canViewEventVisibility(gate.visibility, role);
  }
}
