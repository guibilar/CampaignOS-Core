import { WorkspaceState } from "./WorkspaceState";

export interface WorkspaceStateRepository {
  findByUserAndCampaign(
    userId: string,
    campaignId: string,
  ): Promise<WorkspaceState | null>;

  /** Insert-or-update on the [userId, campaignId] unique constraint. */
  upsert(workspaceState: WorkspaceState): Promise<void>;

  /**
   * Reads the stored state (null on a first-ever save), lets `build` derive
   * the state to write, and upserts it — serialized per (user, campaign), so
   * two concurrent saves (two tabs, or a debounced save racing an unload
   * flush) each merge their patch into the other's result instead of the
   * later one writing back a stale read and dropping the earlier patch.
   */
  modify(
    userId: string,
    campaignId: string,
    build: (existing: WorkspaceState | null) => WorkspaceState,
  ): Promise<WorkspaceState>;
}
