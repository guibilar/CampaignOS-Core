import type { WorkspaceState as DomainWorkspaceState } from "@campaignos/domain";

export const WorkspaceState = {
  id: (workspaceState: DomainWorkspaceState) => workspaceState.Id.toString(),
  campaignId: (workspaceState: DomainWorkspaceState) =>
    workspaceState.CampaignId,
  layout: (workspaceState: DomainWorkspaceState) =>
    JSON.stringify(workspaceState.Layout),
  recentEntityIds: (workspaceState: DomainWorkspaceState) =>
    JSON.stringify(workspaceState.RecentEntityIds),
  theme: (workspaceState: DomainWorkspaceState) =>
    workspaceState.Theme ? JSON.stringify(workspaceState.Theme) : null,
  presets: (workspaceState: DomainWorkspaceState) =>
    workspaceState.Presets ? JSON.stringify(workspaceState.Presets) : null,
  preferences: (workspaceState: DomainWorkspaceState) =>
    workspaceState.Preferences
      ? JSON.stringify(workspaceState.Preferences)
      : null,
  createdAt: (workspaceState: DomainWorkspaceState) =>
    workspaceState.CreatedAt.toISOString(),
  updatedAt: (workspaceState: DomainWorkspaceState) =>
    workspaceState.UpdatedAt.toISOString(),
};
