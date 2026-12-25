import { afterEach, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ValidationError } from "@campaignos/domain";
import { prisma } from "../../client";
import {
  MAX_PLUGIN_STATE_BYTES,
  createPluginStateStore,
} from "./PrismaPluginStateStore";

const store = createPluginStateStore("lanternfall");
const otherPluginStore = createPluginStateStore("otherworld");
const createdCampaignIds: string[] = [];

async function createCampaign(): Promise<string> {
  const campaign = await prisma.campaign.create({
    data: { id: randomUUID(), name: `test-campaign-${randomUUID()}` },
  });
  createdCampaignIds.push(campaign.id);
  return campaign.id;
}

afterEach(async () => {
  if (createdCampaignIds.length > 0) {
    await prisma.campaign.deleteMany({
      where: { id: { in: createdCampaignIds } },
    });
    createdCampaignIds.length = 0;
  }
});

describe("createPluginStateStore", () => {
  it("returns null for a slot that was never written", async () => {
    const campaignId = await createCampaign();

    expect(await store.load(campaignId, "combatEncounter")).toBeNull();
  });

  it("round-trips a state string verbatim", async () => {
    const campaignId = await createCampaign();
    // Deliberately not re-serialized by the store — key order and all.
    const state = '{"round":3,"participants":["e2","e1"],"pending":null}';

    await store.save(campaignId, "combatEncounter", state);

    expect(await store.load(campaignId, "combatEncounter")).toBe(state);
  });

  it("overwrites an existing slot rather than adding a second row", async () => {
    const campaignId = await createCampaign();

    await store.save(campaignId, "combatEncounter", '{"round":1}');
    await store.save(campaignId, "combatEncounter", '{"round":2}');

    expect(await store.load(campaignId, "combatEncounter")).toBe('{"round":2}');
    expect(await prisma.pluginState.count({ where: { campaignId } })).toBe(1);
  });

  it("keeps a plugin's slots separate from another plugin's", async () => {
    const campaignId = await createCampaign();

    await store.save(campaignId, "combatEncounter", '{"from":"lantern"}');
    await otherPluginStore.save(
      campaignId,
      "combatEncounter",
      '{"from":"otherworld"}',
    );

    expect(await store.load(campaignId, "combatEncounter")).toBe(
      '{"from":"lantern"}',
    );
    expect(await otherPluginStore.load(campaignId, "combatEncounter")).toBe(
      '{"from":"otherworld"}',
    );
  });

  it("keeps one plugin's keys separate from each other", async () => {
    const campaignId = await createCampaign();

    await store.save(campaignId, "combatEncounter", '{"slot":"combat"}');
    await store.save(campaignId, "chase", '{"slot":"chase"}');

    expect(await store.load(campaignId, "combatEncounter")).toBe(
      '{"slot":"combat"}',
    );
    expect(await store.load(campaignId, "chase")).toBe('{"slot":"chase"}');
  });

  it("keeps the same slot separate across campaigns", async () => {
    const first = await createCampaign();
    const second = await createCampaign();

    await store.save(first, "combatEncounter", '{"campaign":"first"}');
    await store.save(second, "combatEncounter", '{"campaign":"second"}');

    expect(await store.load(first, "combatEncounter")).toBe(
      '{"campaign":"first"}',
    );
    expect(await store.load(second, "combatEncounter")).toBe(
      '{"campaign":"second"}',
    );
  });

  it("clears a slot", async () => {
    const campaignId = await createCampaign();
    await store.save(campaignId, "combatEncounter", '{"round":1}');

    await store.clear(campaignId, "combatEncounter");

    expect(await store.load(campaignId, "combatEncounter")).toBeNull();
  });

  it("treats clearing an unwritten slot as a no-op", async () => {
    const campaignId = await createCampaign();

    await expect(
      store.clear(campaignId, "combatEncounter"),
    ).resolves.toBeUndefined();
  });

  it("clears only the named slot", async () => {
    const campaignId = await createCampaign();
    await store.save(campaignId, "combatEncounter", '{"slot":"combat"}');
    await store.save(campaignId, "chase", '{"slot":"chase"}');

    await store.clear(campaignId, "combatEncounter");

    expect(await store.load(campaignId, "combatEncounter")).toBeNull();
    expect(await store.load(campaignId, "chase")).toBe('{"slot":"chase"}');
  });

  describe("modify", () => {
    it("creates an unwritten slot from null", async () => {
      const campaignId = await createCampaign();

      const result = await store.modify(campaignId, "combat", (current) =>
        current === null ? "first" : "unexpected",
      );

      expect(result).toBe("first");
      expect(await store.load(campaignId, "combat")).toBe("first");
    });

    it("writes nothing when mutate returns undefined", async () => {
      const campaignId = await createCampaign();
      await store.save(campaignId, "combat", "kept");

      const result = await store.modify(campaignId, "combat", () => undefined);

      expect(result).toBe("kept");
      expect(await store.load(campaignId, "combat")).toBe("kept");
    });

    it("writes nothing when mutate throws", async () => {
      const campaignId = await createCampaign();
      await store.save(campaignId, "combat", "kept");

      await expect(
        store.modify(campaignId, "combat", () => {
          throw new ValidationError("refused");
        }),
      ).rejects.toThrow(ValidationError);
      expect(await store.load(campaignId, "combat")).toBe("kept");
    });

    it("refuses an oversize result", async () => {
      const campaignId = await createCampaign();

      await expect(
        store.modify(campaignId, "combat", () =>
          "x".repeat(MAX_PLUGIN_STATE_BYTES + 1),
        ),
      ).rejects.toThrow(ValidationError);
      expect(await store.load(campaignId, "combat")).toBeNull();
    });

    // The lost-update case load/save cannot prevent: concurrent writers each
    // append to the slot, and every append survives — including the race on
    // the very first insert, where there is no row to lock.
    it("serializes concurrent read-modify-writes, losing none", async () => {
      const campaignId = await createCampaign();
      const writers = Array.from({ length: 8 }, (_, index) => String(index));

      await Promise.all(
        writers.map((value) =>
          store.modify(campaignId, "combat", (current) =>
            JSON.stringify([...(current ? JSON.parse(current) : []), value]),
          ),
        ),
      );

      const stored = JSON.parse((await store.load(campaignId, "combat"))!);
      expect([...stored].sort()).toEqual(writers);
    });
  });

  // End Combat used to delete with no lock at all, so a modify that had
  // already read the slot re-inserted it after the delete committed — the
  // fight came back. clear now waits for the same per-slot lock.
  it("waits for a held slot lock before clearing", async () => {
    const campaignId = await createCampaign();
    await store.save(campaignId, "combat", '{"round":1}');

    let cleared = false;
    let clearing: Promise<void> | undefined;
    await prisma.$transaction(
      async (tx) => {
        await tx.$executeRaw`
          SELECT pg_advisory_xact_lock(hashtext(${`plugin-state:${campaignId}:lanternfall:combat`}))
        `;
        clearing = store.clear(campaignId, "combat").then(() => {
          cleared = true;
        });
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(cleared).toBe(false);
      },
      { timeout: 10_000 },
    );
    await clearing;
    expect(cleared).toBe(true);
    expect(await store.load(campaignId, "combat")).toBeNull();
  });

  it("is cascade-deleted with its campaign", async () => {
    const campaignId = await createCampaign();
    await store.save(campaignId, "combatEncounter", '{"round":1}');

    await prisma.campaign.delete({ where: { id: campaignId } });
    createdCampaignIds.length = 0;

    expect(await prisma.pluginState.count({ where: { campaignId } })).toBe(0);
  });
});

it("makes a save wait for a modify in progress", async () => {
  const campaignId = await createCampaign();
  await store.save(campaignId, "slot", "0");
  let release!: () => void;
  let locked!: () => void;
  const holds = new Promise<void>((resolve) => (release = resolve));
  const held = new Promise<void>((resolve) => (locked = resolve));
  const key = `plugin-state:${campaignId}:lanternfall:slot`;
  const holder = prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${key}))`;
    locked();
    await holds;
  });
  await held;

  let saved = false;
  const saving = store.save(campaignId, "slot", "1").then(() => {
    saved = true;
  });
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(saved).toBe(false);

  release();
  await Promise.all([holder, saving]);
  expect(await store.load(campaignId, "slot")).toBe("1");
});
