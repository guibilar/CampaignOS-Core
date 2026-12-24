import { describe, expect, it } from "vitest";
import { Campaign } from "./Campaign";
import { CampaignId } from "./CampaignId";
import { CampaignMember } from "../campaignMember";
import { Entity } from "../entity";
import { EntityCategory, EntityVisibility } from "../entity";
import { UserId } from "../user";
import { ValidationError } from "../shared";

const validProps = { name: "My Campaign", description: "A tale" };

function makeMember() {
  return CampaignMember.create({
    campaignId: "campaign-1",
    userId: UserId.create(),
    role: "PLAYER",
  });
}

function makeEntity() {
  return Entity.create({
    campaignId: "campaign-1",
    type: "npc",
    category: EntityCategory.CHARACTER,
    name: "Goblin",
    visibility: EntityVisibility.PUBLIC,
  });
}

describe("Campaign", () => {
  it("trims the name on create, as rename does", () => {
    expect(Campaign.create({ name: " Masks " }).Name).toBe("Masks");
  });

  it("creates a campaign with defaults", () => {
    const campaign = Campaign.create(validProps);

    expect(campaign.Name).toBe(validProps.name);
    expect(campaign.Description).toBe(validProps.description);
    expect(campaign.ArchivedAt).toBeNull();
    expect(campaign.Members).toEqual([]);
    expect(campaign.Entities).toEqual([]);
  });

  it("defaults description to null when omitted", () => {
    const campaign = Campaign.create({ name: "No description" });

    expect(campaign.Description).toBeNull();
  });

  it("defaults disabledWindows to empty when omitted", () => {
    const campaign = Campaign.create(validProps);

    expect(campaign.DisabledWindows).toEqual([]);
  });

  it("disables a toggleable window", () => {
    const campaign = Campaign.create(validProps);

    campaign.setDisabledWindows(["timeline", "relationships"]);

    expect(campaign.DisabledWindows).toEqual(["timeline", "relationships"]);
  });

  it("dedupes disabled window ids", () => {
    const campaign = Campaign.create(validProps);

    campaign.setDisabledWindows(["notes", "notes"]);

    expect(campaign.DisabledWindows).toEqual(["notes"]);
  });

  it("disables the counters window", () => {
    const campaign = Campaign.create(validProps);

    campaign.setDisabledWindows(["counters"]);

    expect(campaign.DisabledWindows).toEqual(["counters"]);
  });

  it("rejects disabling a non-toggleable window", () => {
    const campaign = Campaign.create(validProps);

    expect(() => campaign.setDisabledWindows(["members"])).toThrow(
      "Cannot disable non-toggleable window(s): members.",
    );
  });

  it("lets the Combat window be disabled, as the web feature toggles offer", () => {
    const campaign = Campaign.create({
      ...validProps,
      disabledWindows: ["combat"],
    });

    expect(campaign.DisabledWindows).toEqual(["combat"]);
    // A later settings save that keeps Combat off must not be refused.
    expect(() => campaign.setDisabledWindows(["combat", "maps"])).not.toThrow();
  });

  it("validates disabledWindows on create, not only on update", () => {
    expect(() =>
      Campaign.create({ ...validProps, disabledWindows: ["members"] }),
    ).toThrow("Cannot disable non-toggleable window(s): members.");
  });

  it("dedupes disabledWindows on create", () => {
    const campaign = Campaign.create({
      ...validProps,
      disabledWindows: ["notes", "notes"],
    });

    expect(campaign.DisabledWindows).toEqual(["notes"]);
  });

  it("bounds the error for a huge list of invalid ids", () => {
    const ids = Array.from(
      { length: 1000 },
      (_, i) => `${"x".repeat(5000)}${i}`,
    );

    let message = "";
    try {
      Campaign.create({ ...validProps, disabledWindows: ids });
    } catch (error) {
      message = (error as Error).message;
    }

    expect(message).toMatch(/^Cannot disable non-toggleable window/);
    expect(message.length).toBeLessThan(400);
  });

  it("defaults combat mode to AUTOMATED", () => {
    const campaign = Campaign.create(validProps);

    expect(campaign.CombatMode).toBe("AUTOMATED");
  });

  it("switches to MANUAL combat mode", () => {
    const campaign = Campaign.create(validProps);

    campaign.setCombatMode("MANUAL");

    expect(campaign.CombatMode).toBe("MANUAL");
  });

  it("rejects an invalid combat mode", () => {
    const campaign = Campaign.create(validProps);

    expect(() =>
      // @ts-expect-error deliberately invalid input
      campaign.setCombatMode("FREEFORM"),
    ).toThrow("Invalid combat mode: FREEFORM.");
  });

  it("rehydrates preserving id and timestamps", () => {
    const id = CampaignId.create();
    const createdAt = new Date("2024-01-01T00:00:00Z");
    const updatedAt = new Date("2024-02-01T00:00:00Z");

    const campaign = Campaign.rehydrate({
      id,
      name: validProps.name,
      description: null,
      createdAt,
      updatedAt,
      archivedAt: null,
      campaignMembers: [],
      entities: [],
      disabledWindows: [],
      combatMode: "AUTOMATED",
      combatTurnSeconds: 0,
      requireSheetApproval: false,
      systemId: null,
      kind: "CAMPAIGN",
    });

    expect(campaign.Id.equals(id)).toBe(true);
    expect(campaign.CreatedAt).toBe(createdAt);
    expect(campaign.UpdatedAt).toBe(updatedAt);
  });

  it("defaults systemId to null", () => {
    const campaign = Campaign.create(validProps);

    expect(campaign.SystemId).toBeNull();
  });

  it("defaults requireSheetApproval to false", () => {
    const campaign = Campaign.create(validProps);

    expect(campaign.RequireSheetApproval).toBe(false);
  });

  it("toggles requireSheetApproval", () => {
    const campaign = Campaign.create(validProps);

    campaign.setRequireSheetApproval(true);
    expect(campaign.RequireSheetApproval).toBe(true);

    campaign.setRequireSheetApproval(false);
    expect(campaign.RequireSheetApproval).toBe(false);
  });

  it("accepts a kebab-case systemId", () => {
    const campaign = Campaign.create({
      ...validProps,
      systemId: "lanternfall",
    });

    expect(campaign.SystemId).toBe("lanternfall");
  });

  it("updates systemId and allows clearing it", () => {
    const campaign = Campaign.create(validProps);

    campaign.setSystemId("lanternfall");
    expect(campaign.SystemId).toBe("lanternfall");

    campaign.setSystemId(null);
    expect(campaign.SystemId).toBeNull();
  });

  it.each(["Lantern-Fall", "lantern_fall", "-lantern", "lantern-", ""])(
    "rejects a non-kebab-case systemId %j",
    (systemId) => {
      expect(() => Campaign.create({ ...validProps, systemId })).toThrow(
        "System id must be kebab-case",
      );
    },
  );

  it("rejects a systemId longer than 64 characters", () => {
    expect(() =>
      Campaign.create({ ...validProps, systemId: "a".repeat(65) }),
    ).toThrow("System id cannot exceed 64 characters.");
  });

  it.each(["", "   "])("rejects an empty name %j", (name) => {
    expect(() => Campaign.create({ ...validProps, name })).toThrow(
      "Campaign name cannot be empty.",
    );
  });

  it("rejects a name longer than 255 characters", () => {
    expect(() =>
      Campaign.create({ ...validProps, name: "a".repeat(256) }),
    ).toThrow("Campaign name cannot exceed 255 characters.");
  });

  it("rejects a description longer than 1000 characters", () => {
    expect(() =>
      Campaign.create({ ...validProps, description: "a".repeat(1001) }),
    ).toThrow("Campaign description cannot exceed 1000 characters.");
  });

  it("trims the name on rename", () => {
    const campaign = Campaign.create(validProps);

    campaign.rename("  New Name  ");

    expect(campaign.Name).toBe("New Name");
  });

  it("rejects renaming to an empty name", () => {
    const campaign = Campaign.create(validProps);

    expect(() => campaign.rename("   ")).toThrow(ValidationError);
  });

  it("archives an active campaign", () => {
    const campaign = Campaign.create(validProps);

    campaign.archive();

    expect(campaign.ArchivedAt).toBeInstanceOf(Date);
  });

  it("rejects archiving an already archived campaign", () => {
    const campaign = Campaign.create(validProps);
    campaign.archive();

    expect(() => campaign.archive()).toThrow("Campaign is already archived.");
  });

  it("adds a member", () => {
    const campaign = Campaign.create(validProps);
    const member = makeMember();

    campaign.addMember(member);

    expect(campaign.Members).toHaveLength(1);
    expect(campaign.Members[0]?.UserId.equals(member.UserId)).toBe(true);
  });

  it("rejects adding a duplicate member", () => {
    const campaign = Campaign.create(validProps);
    const member = makeMember();
    campaign.addMember(member);

    expect(() => campaign.addMember(member)).toThrow(
      `User with ID ${member.UserId.toString()} is already a member of the campaign.`,
    );
  });

  it("removes a member", () => {
    const campaign = Campaign.create(validProps);
    const member = makeMember();
    campaign.addMember(member);

    campaign.removeMember(member.UserId);

    expect(campaign.Members).toHaveLength(0);
  });

  it("rejects removing a member that does not exist", () => {
    const campaign = Campaign.create(validProps);
    const userId = UserId.create();

    expect(() => campaign.removeMember(userId)).toThrow(
      `User with ID ${userId.toString()} is not a member of the campaign.`,
    );
  });

  it("Members returns a defensive copy", () => {
    const campaign = Campaign.create(validProps);
    campaign.addMember(makeMember());

    campaign.Members.pop();

    expect(campaign.Members).toHaveLength(1);
  });

  it("adds an entity", () => {
    const campaign = Campaign.create(validProps);
    const entity = makeEntity();

    campaign.addEntity(entity);

    expect(campaign.Entities).toHaveLength(1);
  });

  it("rejects adding a duplicate entity", () => {
    const campaign = Campaign.create(validProps);
    const entity = makeEntity();
    campaign.addEntity(entity);

    expect(() => campaign.addEntity(entity)).toThrow(
      `Entity with ID ${entity.Id.toString()} already exists in the campaign.`,
    );
  });

  it("removes an entity", () => {
    const campaign = Campaign.create(validProps);
    const entity = makeEntity();
    campaign.addEntity(entity);

    campaign.removeEntity(entity.Id);

    expect(campaign.Entities).toHaveLength(0);
  });

  it("rejects removing an entity that does not exist", () => {
    const campaign = Campaign.create(validProps);
    const entity = makeEntity();

    expect(() => campaign.removeEntity(entity.Id)).toThrow(
      `Entity with ID ${entity.Id.toString()} does not exist in the campaign.`,
    );
  });
});

describe("Campaign setters given an explicit null", () => {
  // GraphQL accepts `null` for any optional input field, so these reach the
  // aggregate as values the types say can't exist. Each must be a
  // ValidationError, not a TypeError (or a null reaching the database).
  const cases: [string, (campaign: Campaign) => void][] = [
    ["rename", (c) => c.rename(null as unknown as string)],
    [
      "setDisabledWindows",
      (c) => c.setDisabledWindows(null as unknown as string[]),
    ],
    [
      "setRequireSheetApproval",
      (c) => c.setRequireSheetApproval(null as unknown as boolean),
    ],
    ["setCombatMode", (c) => c.setCombatMode(null as never)],
    [
      "setCombatTurnSeconds",
      (c) => c.setCombatTurnSeconds(null as unknown as number),
    ],
  ];

  it.each(cases)("%s throws a ValidationError", (_name, act) => {
    const campaign = Campaign.create(validProps);
    expect(() => act(campaign)).toThrow(ValidationError);
    expect(campaign.Name).toBe("My Campaign");
    expect(campaign.DisabledWindows).toEqual([]);
    expect(campaign.RequireSheetApproval).toBe(false);
  });

  it("still accepts null where null means 'none'", () => {
    const campaign = Campaign.create(validProps);
    campaign.changeDescription(null);
    campaign.setSystemId(null);
    expect(campaign.Description).toBeNull();
    expect(campaign.SystemId).toBeNull();
  });
});
