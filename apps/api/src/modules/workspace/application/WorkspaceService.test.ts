import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkspaceState, WorkspaceStateRepository } from "@campaignos/domain";
import { WorkspaceService } from "./WorkspaceService";

function makeRepository(): WorkspaceStateRepository {
  const repository: WorkspaceStateRepository = {
    findByUserAndCampaign: vi.fn(),
    upsert: vi.fn(),
    // Behaves as the real one does — read, build, write — routed through the
    // two mocks above so tests can steer the read and observe the write.
    modify: vi.fn(async (userId, campaignId, build) => {
      const next = build(
        await repository.findByUserAndCampaign(userId, campaignId),
      );
      await repository.upsert(next);
      return next;
    }),
  };
  return repository;
}

const saveDto = {
  campaignId: "campaign-1",
  layoutPatch: {
    npcs: { x: 28, y: 24, width: 310, height: 280, hidden: false, z: 2 },
  },
  removedWindowIds: [],
  recentEntityIds: ["entity-1"],
  theme: null,
};

describe("WorkspaceService", () => {
  let repository: WorkspaceStateRepository;
  let service: WorkspaceService;

  beforeEach(() => {
    repository = makeRepository();
    service = new WorkspaceService(repository);
  });

  describe("getWorkspaceState", () => {
    it("delegates to the repository", async () => {
      const state = WorkspaceState.create({
        userId: "user-1",
        campaignId: saveDto.campaignId,
        layout: saveDto.layoutPatch,
        recentEntityIds: saveDto.recentEntityIds,
        theme: saveDto.theme,
      });
      vi.mocked(repository.findByUserAndCampaign).mockResolvedValue(state);

      await expect(
        service.getWorkspaceState("user-1", "campaign-1"),
      ).resolves.toBe(state);
      expect(repository.findByUserAndCampaign).toHaveBeenCalledWith(
        "user-1",
        "campaign-1",
      );
    });

    it("returns null when nothing has been saved yet", async () => {
      vi.mocked(repository.findByUserAndCampaign).mockResolvedValue(null);

      await expect(
        service.getWorkspaceState("user-1", "campaign-1"),
      ).resolves.toBeNull();
    });
  });

  describe("saveWorkspaceState", () => {
    it("creates a new workspace state when none exists yet", async () => {
      vi.mocked(repository.findByUserAndCampaign).mockResolvedValue(null);

      const state = await service.saveWorkspaceState("user-1", saveDto);

      expect(state.UserId).toBe("user-1");
      expect(state.Layout).toEqual(saveDto.layoutPatch);
      expect(state.RecentEntityIds).toEqual(saveDto.recentEntityIds);
      expect(repository.upsert).toHaveBeenCalledWith(state);
    });

    it("merges the patch into the existing workspace state (same row, not a new one)", async () => {
      const existing = WorkspaceState.create({
        userId: "user-1",
        campaignId: "campaign-1",
        layout: { old: { x: 0, y: 0, width: 1, height: 1 } },
        recentEntityIds: ["stale-entity"],
      });
      vi.mocked(repository.findByUserAndCampaign).mockResolvedValue(existing);

      const state = await service.saveWorkspaceState("user-1", saveDto);

      expect(state).toBe(existing);
      // Unrelated to the patch — a window this save's diff didn't mention —
      // survives the merge instead of being dropped like a full replace
      // would drop it.
      expect(state.Layout).toEqual({
        old: { x: 0, y: 0, width: 1, height: 1 },
        ...saveDto.layoutPatch,
      });
      expect(state.RecentEntityIds).toEqual(saveDto.recentEntityIds);
      expect(repository.upsert).toHaveBeenCalledWith(existing);
    });

    it("drops entries named in removedWindowIds even though it's a merge", async () => {
      const existing = WorkspaceState.create({
        userId: "user-1",
        campaignId: "campaign-1",
        layout: {
          old: { x: 0, y: 0, width: 1, height: 1 },
          "entity:gone": { x: 1, y: 1, width: 1, height: 1 },
        },
        recentEntityIds: [],
      });
      vi.mocked(repository.findByUserAndCampaign).mockResolvedValue(existing);

      const state = await service.saveWorkspaceState("user-1", {
        ...saveDto,
        removedWindowIds: ["entity:gone"],
      });

      expect(state.Layout).toEqual({
        old: { x: 0, y: 0, width: 1, height: 1 },
        ...saveDto.layoutPatch,
      });
    });

    it("carries preferences onto a new state and onto an existing one", async () => {
      const preferences = { explorer: { sort: "updated-desc" } };
      vi.mocked(repository.findByUserAndCampaign).mockResolvedValue(null);

      const created = await service.saveWorkspaceState("user-1", {
        ...saveDto,
        preferences,
      });
      expect(created.Preferences).toEqual(preferences);

      const existing = WorkspaceState.create({
        userId: "user-1",
        campaignId: "campaign-1",
        layout: {},
        recentEntityIds: [],
        preferences: { explorer: { sort: "name-asc" } },
      });
      vi.mocked(repository.findByUserAndCampaign).mockResolvedValue(existing);

      const patched = await service.saveWorkspaceState("user-1", {
        ...saveDto,
        preferences,
      });
      expect(patched.Preferences).toEqual(preferences);
    });

    it("propagates validation errors from the domain (e.g. too many recents)", async () => {
      vi.mocked(repository.findByUserAndCampaign).mockResolvedValue(null);
      const tooMany = Array.from({ length: 51 }, (_, i) => `entity-${i}`);

      await expect(
        service.saveWorkspaceState("user-1", {
          ...saveDto,
          recentEntityIds: tooMany,
        }),
      ).rejects.toThrow("Too many recent entities to save.");
      expect(repository.upsert).not.toHaveBeenCalled();
    });
    it("refuses a blob nested too deep to serialize, as a validation error rather than a crash", async () => {
      vi.mocked(repository.findByUserAndCampaign).mockResolvedValue(null);
      let deep: Record<string, unknown> = {};
      for (let i = 0; i < 200_000; i += 1) {
        deep = { d: deep };
      }

      await expect(
        service.saveWorkspaceState("user-1", {
          ...saveDto,
          preferences: deep,
        }),
      ).rejects.toThrow("Workspace data is nested too deeply.");
      expect(repository.modify).not.toHaveBeenCalled();
    });
  });
});
