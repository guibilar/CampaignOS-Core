import { describe, expect, it } from "vitest";
import { hasPermission } from "./CampaignPermissions";
import type { CampaignRole } from "../campaignMember";
import type { PermissionAction } from "./PermissionAction";

describe("hasPermission", () => {
  it.each([
    ["OWNER", "VIEW_ENTITY", true],
    ["OWNER", "EDIT_ENTITY", true],
    ["OWNER", "MANAGE_MEMBERS", true],
    ["OWNER", "MANAGE_CAMPAIGN_SETTINGS", true],
    ["OWNER", "BROADCAST_TO_PLAYERS", true],
    ["OWNER", "CREATE_DICE_ROLL", true],
    ["OWNER", "MANAGE_TIMERS", true],
    ["OWNER", "MANAGE_SOUNDSCAPE", true],
    ["OWNER", "SEND_CHAT_MESSAGE", true],
    ["STORYTELLER", "VIEW_ENTITY", true],
    ["STORYTELLER", "EDIT_ENTITY", true],
    ["STORYTELLER", "MANAGE_MEMBERS", false],
    ["STORYTELLER", "MANAGE_CAMPAIGN_SETTINGS", false],
    ["STORYTELLER", "BROADCAST_TO_PLAYERS", true],
    ["STORYTELLER", "CREATE_DICE_ROLL", true],
    ["STORYTELLER", "MANAGE_TIMERS", true],
    ["STORYTELLER", "MANAGE_SOUNDSCAPE", true],
    ["STORYTELLER", "SEND_CHAT_MESSAGE", true],
    ["CO_STORYTELLER", "VIEW_ENTITY", true],
    ["CO_STORYTELLER", "EDIT_ENTITY", true],
    ["CO_STORYTELLER", "MANAGE_MEMBERS", false],
    ["CO_STORYTELLER", "MANAGE_CAMPAIGN_SETTINGS", false],
    ["CO_STORYTELLER", "BROADCAST_TO_PLAYERS", true],
    ["CO_STORYTELLER", "CREATE_DICE_ROLL", true],
    ["CO_STORYTELLER", "MANAGE_TIMERS", true],
    ["CO_STORYTELLER", "MANAGE_SOUNDSCAPE", true],
    ["CO_STORYTELLER", "SEND_CHAT_MESSAGE", true],
    ["PLAYER", "VIEW_ENTITY", true],
    ["PLAYER", "EDIT_ENTITY", false],
    ["PLAYER", "MANAGE_MEMBERS", false],
    ["PLAYER", "MANAGE_CAMPAIGN_SETTINGS", false],
    ["PLAYER", "BROADCAST_TO_PLAYERS", false],
    ["PLAYER", "CREATE_DICE_ROLL", true],
    ["PLAYER", "MANAGE_TIMERS", false],
    ["PLAYER", "MANAGE_SOUNDSCAPE", false],
    ["PLAYER", "SEND_CHAT_MESSAGE", true],
    ["OBSERVER", "VIEW_ENTITY", true],
    ["OBSERVER", "EDIT_ENTITY", false],
    ["OBSERVER", "MANAGE_MEMBERS", false],
    ["OBSERVER", "MANAGE_CAMPAIGN_SETTINGS", false],
    ["OBSERVER", "BROADCAST_TO_PLAYERS", false],
    ["OBSERVER", "CREATE_DICE_ROLL", false],
    ["OBSERVER", "MANAGE_TIMERS", false],
    ["OBSERVER", "MANAGE_SOUNDSCAPE", false],
    ["OBSERVER", "SEND_CHAT_MESSAGE", false],
  ] satisfies Array<[CampaignRole, PermissionAction, boolean]>)(
    "hasPermission(%s, %s) === %s",
    (role, action, expected) => {
      expect(hasPermission(role, action)).toBe(expected);
    },
  );
});
