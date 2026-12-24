import { describe, expect, it } from "vitest";
import { Relationship } from "./Relationship";
import { RelationshipEndpoint } from "./RelationshipEndpoint";
import { RelationshipVisibility } from "./RelationshipVisibility";
import { RelationshipId } from "./RelationshipId";

const validProps = {
  campaignId: "campaign-1",
  sourceEntityId: "entity-1",
  targetEntityId: "entity-2",
  type: "ALLY",
  description: "Mutual protection pact",
};

describe("Relationship", () => {
  it("creates a relationship with defaults", () => {
    const relationship = Relationship.create(validProps);

    expect(relationship.CampaignId).toBe(validProps.campaignId);
    expect(relationship.SourceEntityId).toBe(validProps.sourceEntityId);
    expect(relationship.TargetEntityId).toBe(validProps.targetEntityId);
    expect(relationship.Type).toBe(validProps.type);
    expect(relationship.Description).toBe(validProps.description);
    expect(relationship.DeletedAt).toBeNull();
    expect(relationship.isDeleted()).toBe(false);
    expect(relationship.ConcealedEndpoint).toBeNull();
  });

  it("defaults description to null when omitted", () => {
    const relationship = Relationship.create({
      campaignId: "campaign-1",
      sourceEntityId: "entity-1",
      targetEntityId: "entity-2",
      type: "ENEMY",
    });

    expect(relationship.Description).toBeNull();
  });

  it("rehydrates preserving id and timestamps", () => {
    const id = RelationshipId.create();
    const createdAt = new Date("2024-01-01T00:00:00Z");
    const updatedAt = new Date("2024-02-01T00:00:00Z");

    const relationship = Relationship.rehydrate({
      id,
      campaignId: validProps.campaignId,
      sourceEntityId: validProps.sourceEntityId,
      targetEntityId: validProps.targetEntityId,
      type: validProps.type,
      description: null,
      visibility: RelationshipVisibility.PUBLIC,
      recipientIds: [],
      concealedEndpoint: null,
      createdAt,
      updatedAt,
      deletedAt: null,
    });

    expect(relationship.Id.equals(id)).toBe(true);
    expect(relationship.CreatedAt).toBe(createdAt);
    expect(relationship.UpdatedAt).toBe(updatedAt);
  });

  it("reads a TARGETED row with no recipients as STORYTELLER instead of failing", () => {
    const relationship = Relationship.rehydrate({
      id: RelationshipId.create(),
      campaignId: validProps.campaignId,
      sourceEntityId: validProps.sourceEntityId,
      targetEntityId: validProps.targetEntityId,
      type: validProps.type,
      description: null,
      visibility: RelationshipVisibility.TARGETED,
      recipientIds: [],
      concealedEndpoint: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      deletedAt: null,
    });

    expect(relationship.Visibility).toBe(RelationshipVisibility.STORYTELLER);
  });

  it("rejects a self-relationship", () => {
    expect(() =>
      Relationship.create({
        ...validProps,
        sourceEntityId: "entity-1",
        targetEntityId: "entity-1",
      }),
    ).toThrow("Relationship source and target cannot be the same entity.");
  });

  it("accepts an arbitrary plugin-defined type", () => {
    const relationship = Relationship.create({
      ...validProps,
      type: "Mentor",
    });

    expect(relationship.Type).toBe("Mentor");
  });

  it.each(["", "   "])("rejects an empty type %j", (type) => {
    expect(() => Relationship.create({ ...validProps, type })).toThrow(
      "Relationship type is required.",
    );
  });

  it("rejects a type longer than 100 characters", () => {
    expect(() =>
      Relationship.create({ ...validProps, type: "a".repeat(101) }),
    ).toThrow("Relationship type is too long.");
  });

  it("rejects a description longer than 1000 characters", () => {
    expect(() =>
      Relationship.create({ ...validProps, description: "a".repeat(1001) }),
    ).toThrow("Relationship description cannot exceed 1000 characters.");
  });

  it("trims the type on create and on change, so spacing never forks an edge type", () => {
    const relationship = Relationship.create({ ...validProps, type: " ALLY " });
    expect(relationship.Type).toBe("ALLY");

    relationship.changeType("ENEMY  ");
    expect(relationship.Type).toBe("ENEMY");
  });

  it("changes type and description", () => {
    const relationship = Relationship.create(validProps);

    relationship.changeType("MEMBER_OF");
    relationship.changeDescription("New description");

    expect(relationship.Type).toBe("MEMBER_OF");
    expect(relationship.Description).toBe("New description");
  });

  it("soft-deletes and restores", () => {
    const relationship = Relationship.create(validProps);

    relationship.delete();
    expect(relationship.isDeleted()).toBe(true);
    expect(relationship.DeletedAt).toBeInstanceOf(Date);

    relationship.restore();
    expect(relationship.isDeleted()).toBe(false);
    expect(relationship.DeletedAt).toBeNull();
  });

  it("deleting twice keeps the original deletedAt", () => {
    const relationship = Relationship.create(validProps);

    relationship.delete();
    const firstDeletedAt = relationship.DeletedAt;
    relationship.delete();

    expect(relationship.DeletedAt).toBe(firstDeletedAt);
  });

  it("creates with a concealed endpoint", () => {
    const relationship = Relationship.create({
      ...validProps,
      concealedEndpoint: RelationshipEndpoint.TARGET,
    });

    expect(relationship.ConcealedEndpoint).toBe(RelationshipEndpoint.TARGET);
  });

  it("repoints both endpoints at once", () => {
    const relationship = Relationship.create(validProps);
    const createdUpdatedAt = relationship.UpdatedAt;

    relationship.repoint("entity-3", "entity-4");

    expect(relationship.SourceEntityId).toBe("entity-3");
    expect(relationship.TargetEntityId).toBe("entity-4");
    expect(relationship.UpdatedAt).not.toBe(createdUpdatedAt);
  });

  it("repoints one endpoint while the other stays put", () => {
    const relationship = Relationship.create(validProps);

    relationship.repoint("entity-1", "entity-3");

    expect(relationship.SourceEntityId).toBe("entity-1");
    expect(relationship.TargetEntityId).toBe("entity-3");
  });

  // Both ends move in one call precisely so this works: setting source to
  // entity-2 first and target to entity-1 afterwards would trip the
  // self-relationship guard halfway through an entirely legal swap.
  it("swaps its two endpoints", () => {
    const relationship = Relationship.create(validProps);

    relationship.repoint("entity-2", "entity-1");

    expect(relationship.SourceEntityId).toBe("entity-2");
    expect(relationship.TargetEntityId).toBe("entity-1");
  });

  it("keeps the concealment on the hidden entity when the ends are swapped", () => {
    const relationship = Relationship.create({
      ...validProps,
      concealedEndpoint: RelationshipEndpoint.SOURCE,
    });

    relationship.repoint("entity-2", "entity-1");

    // entity-1 was the hidden source; it is now the target.
    expect(relationship.ConcealedEndpoint).toBe(RelationshipEndpoint.TARGET);
  });

  it("follows the hidden entity when only the other end moves", () => {
    const relationship = Relationship.create({
      ...validProps,
      concealedEndpoint: RelationshipEndpoint.TARGET,
    });

    relationship.repoint("entity-2", "entity-3");

    expect(relationship.ConcealedEndpoint).toBe(RelationshipEndpoint.SOURCE);
  });

  it("keeps the side concealed when the hidden entity is repointed away", () => {
    const relationship = Relationship.create({
      ...validProps,
      concealedEndpoint: RelationshipEndpoint.SOURCE,
    });

    relationship.repoint("entity-3", "entity-2");

    expect(relationship.ConcealedEndpoint).toBe(RelationshipEndpoint.SOURCE);
  });

  it("rejects a repoint that would make it point at itself", () => {
    const relationship = Relationship.create(validProps);

    expect(() => relationship.repoint("entity-3", "entity-3")).toThrow(
      "Relationship source and target cannot be the same entity.",
    );
    expect(relationship.SourceEntityId).toBe("entity-1");
    expect(relationship.TargetEntityId).toBe("entity-2");
  });

  it("conceals and reveals an endpoint", () => {
    const relationship = Relationship.create(validProps);
    const createdUpdatedAt = relationship.UpdatedAt;

    relationship.changeConcealedEndpoint(RelationshipEndpoint.SOURCE);
    expect(relationship.ConcealedEndpoint).toBe(RelationshipEndpoint.SOURCE);
    expect(relationship.UpdatedAt).not.toBe(createdUpdatedAt);

    relationship.changeConcealedEndpoint(null);
    expect(relationship.ConcealedEndpoint).toBeNull();
  });
});
