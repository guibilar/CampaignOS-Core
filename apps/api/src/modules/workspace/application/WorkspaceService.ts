import { WorkspaceState, WorkspaceStateRepository } from "@campaignos/domain";

import { assertShallowJson } from "../../../shared/shallowJson";

export interface SaveWorkspaceStateDto {
  campaignId: string;
  // Only the layout entries that changed since the caller's last save
  // (KAN-183) — merged into what's already stored, not a full replace. See
  // WorkspaceState.applyLayoutPatch.
  layoutPatch: Record<string, unknown>;
  removedWindowIds: string[];
  // The four whole-blob fields: undefined keeps what is stored, null clears
  // it (recentEntityIds is never null). See WorkspaceState.applyLayoutPatch.
  recentEntityIds?: string[];
  theme?: Record<string, unknown> | null;
  // Named layout snapshots, replaced outright like theme rather than patched
  // like layout — they're small and change only when the user saves one.
  presets?: Record<string, unknown> | null;
  // Per-user UI preferences, namespaced by surface. Replaced outright too.
  preferences?: Record<string, unknown> | null;
}

export class WorkspaceService {
  constructor(private readonly repository: WorkspaceStateRepository) {}

  async getWorkspaceState(
    userId: string,
    campaignId: string,
  ): Promise<WorkspaceState | null> {
    return this.repository.findByUserAndCampaign(userId, campaignId);
  }

  async saveWorkspaceState(
    userId: string,
    dto: SaveWorkspaceStateDto,
  ): Promise<WorkspaceState> {
    // Checked before anything serializes it: the domain's size bounds
    // measure with JSON.stringify, which V8 parses 200,000 levels deep but
    // stringifies by recursion — so a deeply nested blob threw a RangeError,
    // which no domain error mapping covers and the client saw as a 500.
    assertShallowJson(
      [
        dto.layoutPatch,
        dto.removedWindowIds,
        dto.recentEntityIds,
        dto.theme,
        dto.presets,
        dto.preferences,
      ],
      MAX_WORKSPACE_JSON_DEPTH,
      "Workspace data is nested too deeply.",
    );

    // Read, merge and write under one per-(user, campaign) lock: the layout
    // is a patch merged into what is stored, so two saves computed from the
    // same read would each drop the other's patch.
    return this.repository.modify(userId, dto.campaignId, (existing) => {
      // A first-ever save has nothing to merge into — the "patch" the client
      // sent is the full initial state (see the SaveWorkspaceStateInput.layout
      // doc comment), so it's used as-is rather than through applyLayoutPatch.
      if (!existing) {
        return WorkspaceState.create({
          userId,
          campaignId: dto.campaignId,
          layout: dto.layoutPatch,
          recentEntityIds: dto.recentEntityIds ?? [],
          theme: dto.theme,
          presets: dto.presets,
          preferences: dto.preferences,
        });
      }

      existing.applyLayoutPatch(
        dto.layoutPatch,
        dto.removedWindowIds,
        dto.recentEntityIds,
        dto.theme,
        dto.presets,
        dto.preferences,
      );

      return existing;
    });
  }
}

/**
 * Deeper than any workspace blob the app writes (a layout entry with its
 * restore geometry is four levels down) by a wide margin.
 */
export const MAX_WORKSPACE_JSON_DEPTH = 32;
