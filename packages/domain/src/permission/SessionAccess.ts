import type { CampaignRole } from "../campaignMember";
import type { Session } from "../session";
import { SessionVisibility } from "../session";
import type { UserId } from "../user";
import { isStorytellerTier } from "./StorytellerTier";

export function canViewSession(
  session: Session,
  userId: UserId,
  role: CampaignRole,
  attendeeIds: string[],
): boolean {
  if (isStorytellerTier(role)) {
    return true;
  }

  if (session.Visibility === SessionVisibility.PUBLIC) {
    return true;
  }

  return attendeeIds.includes(userId.toString());
}
