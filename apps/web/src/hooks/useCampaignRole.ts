import { useQuery } from "urql";

import { CampaignDocument, MeDocument } from "../gql/graphql";
import type { CampaignQuery, CampaignRole } from "../gql/graphql";

// Every window that gates a control on "may this viewer write?" was pairing
// a MeDocument query with a CampaignDocument query and re-deriving the same
// three lines — thirteen copies across the app, three of them inside
// EntityWindow alone (its shell, its Relationships tab and its Notes tab),
// each with its own chance of drifting from the others. urql dedupes the two
// queries, so calling this from several components in one window costs one
// pair of requests, not one per caller.
const WRITING_ROLES: CampaignRole[] = [
  "OWNER",
  "STORYTELLER",
  "CO_STORYTELLER",
];

export function isWritingRole(role: CampaignRole | undefined): boolean {
  return role !== undefined && WRITING_ROLES.includes(role);
}

// Players author notes too (CREATE_NOTE is in their role's permission set) —
// theirs just default to PRIVATE, which the API reads as "the author and the
// Storyteller side", not the whole table. The single definition behind every
// "may this viewer create a note here?" gate (Explorer's notes branch, an
// entity's Notes tab, a note's Add sub-note button).
export function canAuthorNotes(role: CampaignRole | undefined): boolean {
  return isWritingRole(role) || role === "PLAYER";
}

/**
 * Whether this viewer may rename, move or delete a note they can already see.
 *
 * Mirrors `canEditNote` in packages/domain/src/permission/NoteAccess.ts rather
 * than approximating it: storyteller-tier edits any note it can view, a PLAYER
 * only the notes they authored, an OBSERVER never (they cannot create either,
 * so the author check can never be true for them). The visibility half of the
 * server's rule needs no mirror — the `notes` query has already filtered out
 * anything this viewer cannot read, so every row reaching a caller is one they
 * can view.
 *
 * The server enforces all of this regardless; this exists so the Explorer
 * doesn't offer a control that would fail.
 */
export function canEditNoteRow(
  note: { authorId: string },
  viewerId: string | undefined,
  role: CampaignRole | undefined,
): boolean {
  if (isWritingRole(role)) {
    return true;
  }
  return (
    role === "PLAYER" && viewerId !== undefined && note.authorId === viewerId
  );
}

// An OBSERVER reads the table without joining in — the split the server
// enforces for SEND_CHAT_MESSAGE. Mirrored here (rather than inline at the
// composer) for the same reason isWritingRole exists: a role tier written out
// at its call site is a role tier that drifts from the next call site.
export function canParticipate(role: CampaignRole | undefined): boolean {
  return role !== undefined && role !== "OBSERVER";
}

export type CampaignMemberRow = NonNullable<
  CampaignQuery["campaign"]
>["members"][number];

export interface CampaignRoleInfo {
  currentUserId: string | undefined;
  members: CampaignMemberRow[];
  myRole: CampaignRole | undefined;
  isWriter: boolean;
  // See canAuthorNotes above.
  canCreateNote: boolean;
  // Whether a player-owner's sheet save must go through a SheetChangeRequest
  // instead of applying directly — the campaign setting, exposed here since
  // the CampaignDocument this hook already reads carries it.
  requireSheetApproval: boolean;
}

export interface UseCampaignRoleOptions {
  // Skips both network requests. For callers that already hold the answer
  // from elsewhere (useCampaignContext's fallback path, which must call this
  // hook unconditionally to respect the rules of hooks) — urql's `pause`
  // keeps the hook mounted without fetching.
  pause?: boolean;
}

export function useCampaignRole(
  campaignId: string,
  options: UseCampaignRoleOptions = {},
): CampaignRoleInfo {
  const pause = options.pause ?? false;
  const [{ data: meData }] = useQuery({ query: MeDocument, pause });
  const [{ data: campaignData }] = useQuery({
    query: CampaignDocument,
    variables: { id: campaignId },
    pause,
  });

  const currentUserId = meData?.me?.id;
  const members = campaignData?.campaign?.members ?? [];
  const myRole = members.find(
    (member) => member.userId === currentUserId,
  )?.role;

  return {
    currentUserId,
    members,
    myRole,
    isWriter: isWritingRole(myRole),
    canCreateNote: canAuthorNotes(myRole),
    requireSheetApproval: Boolean(campaignData?.campaign?.requireSheetApproval),
  };
}
