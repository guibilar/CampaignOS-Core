import { Campaign } from "./Campaign";
import { CampaignId } from "./CampaignId";
import type { UserId } from "../user";

/**
 * Passed to `update` when the campaign's game system changes, and applied in
 * the same transaction as the change:
 *
 * - Theme keys are the only per-campaign settings a plugin contributes, and
 *   the domain can't know which ones a system offers (it has no plugin
 *   registry), so the caller answers that; any stored key no longer offered
 *   is reset to the built-in default.
 * - Every plugin-state slot belonging to a plugin other than the new system
 *   is deleted. Plugin state is only ever served for the campaign's own
 *   system, so the old system's slots (a combat encounter, say) sat unread —
 *   and came back exactly as they were if the owner switched back.
 */
export interface CampaignSystemChange {
  keepsThemePresetKey(presetKey: string): boolean;
  keepsTimerSoundKey(timerSoundKey: string): boolean;
}

export interface CampaignRepository {
  findById(id: CampaignId): Promise<Campaign | null>;

  /**
   * With `ownerUserId`, the OWNER membership row is written in the same
   * statement as the campaign, so a campaign can never exist without the
   * owner who created it (a failed second write used to leave it orphaned
   * and unreachable).
   */
  create(
    entity: Campaign,
    options?: { ownerUserId?: UserId },
  ): Promise<Campaign>;

  update(
    entity: Campaign,
    options?: { systemChange?: CampaignSystemChange },
  ): Promise<Campaign>;

  archive(campaign: Campaign): Promise<void>;

  listCampaigns(userId: string): Promise<Campaign[]>;

  // Non-archived SCENARIO workspaces the user owns. Separate from
  // listCampaigns (which only ever returns kind CAMPAIGN) because scenarios
  // are private prep — membership isn't enough, OWNER is the bar.
  listScenarios(userId: string): Promise<Campaign[]>;
}
