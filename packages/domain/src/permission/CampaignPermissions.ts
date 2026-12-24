import type { CampaignRole } from "../campaignMember";
import type { PermissionAction } from "./PermissionAction";

const ROLE_PERMISSIONS: Record<CampaignRole, ReadonlySet<PermissionAction>> = {
  OWNER: new Set<PermissionAction>([
    "VIEW_ENTITY",
    "EDIT_ENTITY",
    "CREATE_NOTE",
    "CREATE_DICE_ROLL",
    "SEND_CHAT_MESSAGE",
    "MANAGE_MEMBERS",
    "MANAGE_CAMPAIGN_SETTINGS",
    "BROADCAST_TO_PLAYERS",
    "MANAGE_TIMERS",
    "MANAGE_SOUNDSCAPE",
  ]),
  STORYTELLER: new Set<PermissionAction>([
    "VIEW_ENTITY",
    "EDIT_ENTITY",
    "CREATE_NOTE",
    "CREATE_DICE_ROLL",
    "SEND_CHAT_MESSAGE",
    "BROADCAST_TO_PLAYERS",
    "MANAGE_TIMERS",
    "MANAGE_SOUNDSCAPE",
  ]),
  CO_STORYTELLER: new Set<PermissionAction>([
    "VIEW_ENTITY",
    "EDIT_ENTITY",
    "CREATE_NOTE",
    "CREATE_DICE_ROLL",
    "SEND_CHAT_MESSAGE",
    "BROADCAST_TO_PLAYERS",
    "MANAGE_TIMERS",
    "MANAGE_SOUNDSCAPE",
  ]),
  PLAYER: new Set<PermissionAction>([
    "VIEW_ENTITY",
    "CREATE_NOTE",
    "CREATE_DICE_ROLL",
    "SEND_CHAT_MESSAGE",
  ]),
  OBSERVER: new Set<PermissionAction>(["VIEW_ENTITY"]),
};

export function hasPermission(
  role: CampaignRole,
  action: PermissionAction,
): boolean {
  return ROLE_PERMISSIONS[role].has(action);
}
