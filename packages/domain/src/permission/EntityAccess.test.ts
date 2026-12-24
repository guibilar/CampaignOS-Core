import { describe, expect, it } from "vitest";

import type { CampaignRole } from "../campaignMember";
import { EntityCategory, EntityVisibility } from "../entity";
import {
  canViewEntity,
  canViewEntitySheet,
  filterEntitiesByAccess,
  OWNER_EDITABLE_ENTITY_FIELDS,
} from "./EntityAccess";

const WRITER_ROLES: CampaignRole[] = ["OWNER", "STORYTELLER", "CO_STORYTELLER"];
const RESTRICTED_ROLES: CampaignRole[] = ["PLAYER", "OBSERVER"];

function entity(overrides: {
  visibility?: EntityVisibility;
  ownerUserId?: string | null;
}) {
  return {
    Visibility: overrides.visibility ?? EntityVisibility.PUBLIC,
    OwnerUserId: overrides.ownerUserId ?? null,
  };
}

function sheetEntity(overrides: {
  category?: EntityCategory;
  ownerUserId?: string | null;
  sheetPublic?: boolean;
}) {
  return {
    Category: overrides.category ?? EntityCategory.CHARACTER,
    OwnerUserId: overrides.ownerUserId ?? null,
    SheetPublic: overrides.sheetPublic ?? false,
  };
}

describe("canViewEntity", () => {
  it.each(WRITER_ROLES)("lets a %s see any visibility", (role) => {
    expect(
      canViewEntity(
        entity({ visibility: EntityVisibility.PRIVATE }),
        role,
        "someone-else",
      ),
    ).toBe(true);
  });

  it.each(RESTRICTED_ROLES)("limits a %s to PUBLIC entities", (role) => {
    expect(canViewEntity(entity({}), role, "user-1")).toBe(true);
    expect(
      canViewEntity(
        entity({ visibility: EntityVisibility.STORYTELLER }),
        role,
        "user-1",
      ),
    ).toBe(false);
    expect(
      canViewEntity(
        entity({ visibility: EntityVisibility.PRIVATE }),
        role,
        "user-1",
      ),
    ).toBe(false);
  });

  it.each([EntityVisibility.STORYTELLER, EntityVisibility.PRIVATE])(
    "lets the owning player see their own %s PC",
    (visibility) => {
      expect(
        canViewEntity(
          entity({ visibility, ownerUserId: "user-1" }),
          "PLAYER",
          "user-1",
        ),
      ).toBe(true);
    },
  );

  it("does not extend ownership access to another player", () => {
    expect(
      canViewEntity(
        entity({
          visibility: EntityVisibility.STORYTELLER,
          ownerUserId: "user-1",
        }),
        "PLAYER",
        "user-2",
      ),
    ).toBe(false);
  });

  it("never matches a null viewer against a null owner", () => {
    expect(
      canViewEntity(
        entity({ visibility: EntityVisibility.STORYTELLER, ownerUserId: null }),
        "PLAYER",
        null,
      ),
    ).toBe(false);
  });
});

describe("filterEntitiesByAccess", () => {
  const roster = [
    entity({ visibility: EntityVisibility.PUBLIC }),
    entity({ visibility: EntityVisibility.STORYTELLER, ownerUserId: "user-1" }),
    entity({ visibility: EntityVisibility.PRIVATE }),
  ];

  it("returns the input array untouched for a storyteller-tier role", () => {
    expect(filterEntitiesByAccess(roster, "STORYTELLER", "user-9")).toBe(
      roster,
    );
  });

  it("keeps PUBLIC entities plus the viewer's own PC for a player", () => {
    expect(filterEntitiesByAccess(roster, "PLAYER", "user-1")).toEqual([
      roster[0],
      roster[1],
    ]);
  });

  it("keeps only PUBLIC entities for a non-owner player", () => {
    expect(filterEntitiesByAccess(roster, "PLAYER", "user-2")).toEqual([
      roster[0],
    ]);
  });
});

describe("canViewEntitySheet", () => {
  it.each(WRITER_ROLES)("lets a %s read any sheet", (role) => {
    expect(canViewEntitySheet(sheetEntity({}), role, "anyone")).toBe(true);
    expect(
      canViewEntitySheet(
        sheetEntity({ category: EntityCategory.ITEM, sheetPublic: false }),
        role,
        "anyone",
      ),
    ).toBe(true);
  });

  describe("CHARACTER entities (the hard rule)", () => {
    it("lets the owning player read their own PC's sheet", () => {
      expect(
        canViewEntitySheet(
          sheetEntity({ ownerUserId: "user-1" }),
          "PLAYER",
          "user-1",
        ),
      ).toBe(true);
    });

    it.each(RESTRICTED_ROLES)(
      "hides any other character's sheet from a %s",
      (role) => {
        expect(
          canViewEntitySheet(
            sheetEntity({ ownerUserId: "user-1" }),
            role,
            "user-2",
          ),
        ).toBe(false);
        expect(
          canViewEntitySheet(
            sheetEntity({ ownerUserId: null }),
            role,
            "user-2",
          ),
        ).toBe(false);
      },
    );

    it("ignores sheetPublic for a CHARACTER", () => {
      expect(
        canViewEntitySheet(
          sheetEntity({ sheetPublic: true }),
          "PLAYER",
          "user-2",
        ),
      ).toBe(false);
    });
  });

  describe("non-CHARACTER entities (writer's choice)", () => {
    it("follows sheetPublic for a player", () => {
      expect(
        canViewEntitySheet(
          sheetEntity({ category: EntityCategory.ITEM, sheetPublic: true }),
          "PLAYER",
          "user-1",
        ),
      ).toBe(true);
      expect(
        canViewEntitySheet(
          sheetEntity({ category: EntityCategory.ITEM, sheetPublic: false }),
          "PLAYER",
          "user-1",
        ),
      ).toBe(false);
    });

    it.each([EntityCategory.OTHER, EntityCategory.LOCATION])(
      "applies the same rule to %s",
      (category) => {
        expect(
          canViewEntitySheet(
            sheetEntity({ category, sheetPublic: false }),
            "OBSERVER",
            "user-1",
          ),
        ).toBe(false);
      },
    );
  });
});

describe("OWNER_EDITABLE_ENTITY_FIELDS", () => {
  it("is exactly description and the sheet's values, whole or patched", () => {
    expect([...OWNER_EDITABLE_ENTITY_FIELDS]).toEqual([
      "description",
      "extensionValues",
      "extensionValuesPatch",
    ]);
  });
});
