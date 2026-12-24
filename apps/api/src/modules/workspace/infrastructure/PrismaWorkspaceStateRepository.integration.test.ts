import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { User, WorkspaceState } from "@campaignos/domain";
import { encryptEmail, hashEmailForLookup, prisma } from "@campaignos/database";
import { PrismaWorkspaceStateRepository } from "./PrismaWorkspaceStateRepository";
import { WorkspaceService } from "../application/WorkspaceService";

const repository = new PrismaWorkspaceStateRepository();
const createdCampaignIds: string[] = [];
const createdUserIds: string[] = [];

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

async function createUser(): Promise<string> {
  const rawEmail = `test-user-${randomUUID()}@example.com`;
  const user = await prisma.user.create({
    data: {
      id: randomUUID(),
      email: encryptEmail(rawEmail),
      emailHash: hashEmailForLookup(rawEmail),
      password: "hashed-password-placeholder",
      campaignOsNumber: User.generateCampaignOsNumber(),
      displayName: "test-user",
    },
  });
  createdUserIds.push(user.id);
  return user.id;
}

afterEach(async () => {
  // The workspace state cascades off both sides.
  if (createdCampaignIds.length > 0) {
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
    createdUserIds.length = 0;
  }
});

describe("PrismaWorkspaceStateRepository", () => {
  it("returns null before anything has been saved", async () => {
    const [userId, campaignId] = await Promise.all([
      createUser(),
      createCampaign(),
    ]);

    await expect(
      repository.findByUserAndCampaign(userId, campaignId),
    ).resolves.toBeNull();
  });

  it("round-trips every column on the first save", async () => {
    const [userId, campaignId] = await Promise.all([
      createUser(),
      createCampaign(),
    ]);
    const state = WorkspaceState.create({
      userId,
      campaignId,
      layout: { npcs: { x: 1, y: 2, width: 3, height: 4 } },
      recentEntityIds: ["entity-1"],
      theme: { presetKey: "midnight" },
      presets: { "Combat night": { combat: { x: 0 } } },
      preferences: { explorer: { sort: "name-asc" } },
    });

    await repository.upsert(state);
    const found = await repository.findByUserAndCampaign(userId, campaignId);

    expect(found?.Layout).toEqual({
      npcs: { x: 1, y: 2, width: 3, height: 4 },
    });
    expect(found?.RecentEntityIds).toEqual(["entity-1"]);
    expect(found?.Theme).toEqual({ presetKey: "midnight" });
    expect(found?.Presets).toEqual({ "Combat night": { combat: { x: 0 } } });
    expect(found?.Preferences).toEqual({ explorer: { sort: "name-asc" } });
  });

  // The `update` half of the upsert has to name every column the client can
  // change. `presets` was missing from it, so a saved layout preset survived
  // the first-ever insert and was silently discarded on every save after it.
  it("writes presets and preferences on a second save, not only on the first", async () => {
    const [userId, campaignId] = await Promise.all([
      createUser(),
      createCampaign(),
    ]);
    const state = WorkspaceState.create({
      userId,
      campaignId,
      layout: {},
      recentEntityIds: [],
    });
    await repository.upsert(state);

    state.applyLayoutPatch(
      { notes: { x: 5, y: 6, width: 7, height: 8 } },
      [],
      ["entity-2"],
      null,
      { "Combat night": { combat: { x: 0 } } },
      { explorer: { viewMode: { fine: "large" }, sort: "updated-desc" } },
    );
    await repository.upsert(state);

    const found = await repository.findByUserAndCampaign(userId, campaignId);

    expect(found?.Presets).toEqual({ "Combat night": { combat: { x: 0 } } });
    expect(found?.Preferences).toEqual({
      explorer: { viewMode: { fine: "large" }, sort: "updated-desc" },
    });
    // Still one row per (user, campaign) — an upsert, not an insert.
    await expect(
      prisma.workspaceState.count({ where: { userId, campaignId } }),
    ).resolves.toBe(1);
  });

  it("merges concurrent saves rather than letting one drop the other's patch", async () => {
    const campaignId = await createCampaign();
    const userId = await createUser();
    const service = new WorkspaceService(repository);
    const windows = Array.from({ length: 6 }, (_, index) => `window-${index}`);

    // Every save patches a different window; the first-ever insert races too.
    await Promise.all(
      windows.map((id) =>
        service.saveWorkspaceState(userId, {
          campaignId,
          layoutPatch: { [id]: { x: 1, y: 1, width: 100, height: 100 } },
          removedWindowIds: [],
          recentEntityIds: [],
          theme: null,
          presets: null,
          preferences: null,
        }),
      ),
    );

    const stored = await repository.findByUserAndCampaign(userId, campaignId);
    expect(Object.keys(stored!.Layout).sort()).toEqual(windows);
  });

  it("keeps one user's state out of another's", async () => {
    const [userId, otherUserId, campaignId] = await Promise.all([
      createUser(),
      createUser(),
      createCampaign(),
    ]);
    await repository.upsert(
      WorkspaceState.create({
        userId,
        campaignId,
        layout: { npcs: { x: 1, y: 1, width: 1, height: 1 } },
        recentEntityIds: [],
      }),
    );

    await expect(
      repository.findByUserAndCampaign(otherUserId, campaignId),
    ).resolves.toBeNull();
  });
});
