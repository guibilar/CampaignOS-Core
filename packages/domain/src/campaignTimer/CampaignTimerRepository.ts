import { CampaignTimer } from "./CampaignTimer";
import { CampaignTimerId } from "./CampaignTimerId";

export interface CampaignTimerRepository {
  findById(id: CampaignTimerId): Promise<CampaignTimer | null>;

  // Oldest first — the same reasoning as counters: a short, stable list read
  // top to bottom, so creation order is the ordering.
  findByCampaign(campaignId: string): Promise<CampaignTimer[]>;

  // The campaign's round clock, if it has one. At most one ROUND timer may
  // exist per campaign (a partial unique index enforces it), which is what
  // lets the combat UI find "the" turn clock without a pointer column.
  findRoundTimerByCampaign(campaignId: string): Promise<CampaignTimer | null>;

  create(timer: CampaignTimer): Promise<void>;

  update(timer: CampaignTimer): Promise<void>;

  /**
   * Load, mutate and save as one serialized step. Concurrent callers for the
   * same timer queue up, so each sees the previous one's result - a plain
   * findById + update lets two quick round advances (or a start racing a
   * pause) read the same state and one change vanishes. Returns null when the
   * timer does not exist. If `mutate` throws, nothing is saved.
   */
  modify(
    id: CampaignTimerId,
    mutate: (timer: CampaignTimer) => void,
  ): Promise<CampaignTimer | null>;

  /**
   * Resolves to the timer as it was when it went: who hears of the deletion
   * depends on its visibility, which may have changed since the caller read it.
   */
  delete(id: CampaignTimerId): Promise<CampaignTimer>;
}
