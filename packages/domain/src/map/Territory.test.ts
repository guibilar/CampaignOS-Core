import { afterEach, describe, expect, it, vi } from "vitest";
import { Territory } from "./Territory";
import { TerritoryId } from "./TerritoryId";

const validProps = {
  campaignId: "campaign-1",
  mapId: "map-1",
  name: "Thornwood",
  type: "region",
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [0, 0],
        [1, 0],
        [1, 1],
        [0, 1],
        [0, 0],
      ],
    ],
  },
  description: "The forest north of the river.",
};

describe("Territory", () => {
  it("creates a territory with defaults", () => {
    const territory = Territory.create(validProps);

    expect(territory.CampaignId).toBe(validProps.campaignId);
    expect(territory.Name).toBe(validProps.name);
    expect(territory.Type).toBe(validProps.type);
    expect(territory.Geometry).toEqual(validProps.geometry);
    expect(territory.Description).toBe(validProps.description);
  });

  it("defaults description to null when omitted", () => {
    const territory = Territory.create({
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Thornwood",
      type: "region",
      geometry: validProps.geometry,
    });

    expect(territory.Description).toBeNull();
  });

  it("rehydrates preserving id and timestamps", () => {
    const id = TerritoryId.create();
    const createdAt = new Date("2024-01-01T00:00:00Z");
    const updatedAt = new Date("2024-02-01T00:00:00Z");

    const territory = Territory.rehydrate({
      id,
      campaignId: validProps.campaignId,
      mapId: validProps.mapId,
      name: validProps.name,
      type: validProps.type,
      geometry: validProps.geometry,
      description: null,
      visibility: "PUBLIC",
      createdAt,
      updatedAt,
    });

    expect(territory.Id.equals(id)).toBe(true);
    expect(territory.CreatedAt).toBe(createdAt);
    expect(territory.UpdatedAt).toBe(updatedAt);
  });

  it("rejects an empty name", () => {
    expect(() => Territory.create({ ...validProps, name: " " })).toThrow(
      "Territory name cannot be empty.",
    );
  });

  it("rejects an empty type", () => {
    expect(() => Territory.create({ ...validProps, type: " " })).toThrow(
      "Territory type is required.",
    );
  });

  it("accepts any free-string type (district, region, territory, or custom)", () => {
    for (const type of ["district", "region", "territory", "kingdom"]) {
      expect(Territory.create({ ...validProps, type }).Type).toBe(type);
    }
  });

  it("rejects geometry that isn't an object", () => {
    expect(() =>
      Territory.create({
        ...validProps,
        geometry: "not-an-object" as unknown as Record<string, unknown>,
      }),
    ).toThrow("Territory geometry must be a JSON object.");
  });

  it("rejects geometry missing a GeoJSON type field", () => {
    expect(() =>
      Territory.create({ ...validProps, geometry: { coordinates: [] } }),
    ).toThrow('Territory geometry must have a GeoJSON "type" field.');
  });

  it("rejects geometry missing coordinates", () => {
    expect(() =>
      Territory.create({ ...validProps, geometry: { type: "Polygon" } }),
    ).toThrow('Territory geometry must have a "coordinates" field.');
  });

  it("rejects geometry whose serialized size exceeds the cap", () => {
    const huge = {
      type: "Polygon",
      // Well past MAX_GEOMETRY_JSON_LENGTH (50_000) once stringified.
      coordinates: Array.from({ length: 20_000 }, (_, i) => [i, i]),
    };

    expect(() => Territory.create({ ...validProps, geometry: huge })).toThrow(
      "Territory geometry is too large to save.",
    );
  });

  it("rejects a description longer than 1000 characters", () => {
    expect(() =>
      Territory.create({ ...validProps, description: "a".repeat(1001) }),
    ).toThrow("Territory description cannot exceed 1000 characters.");
  });

  describe("drawable geometry", () => {
    const ring = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 0],
    ];

    it.each([
      [
        "a ring one bracket level short",
        { type: "Polygon", coordinates: ring },
      ],
      ["an unknown type", { type: "Foo", coordinates: [] }],
      ["a Point", { type: "Point", coordinates: [1, 2] }],
      ["a polygon with no rings", { type: "Polygon", coordinates: [] }],
      [
        "an open ring",
        {
          type: "Polygon",
          coordinates: [
            [
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
            ],
          ],
        },
      ],
      [
        "a ring with too few positions",
        {
          type: "Polygon",
          coordinates: [
            [
              [0, 0],
              [1, 0],
              [0, 0],
            ],
          ],
        },
      ],
      [
        "a non-finite position",
        {
          type: "Polygon",
          coordinates: [
            [
              [0, 0],
              [1, 0],
              [Number.NaN, 1],
              [0, 0],
            ],
          ],
        },
      ],
      [
        "a string position",
        {
          type: "Polygon",
          coordinates: [
            [
              ["0", 0],
              [1, 0],
              [1, 1],
              ["0", 0],
            ],
          ],
        },
      ],
      ["an empty MultiPolygon", { type: "MultiPolygon", coordinates: [] }],
      [
        "a MultiPolygon holding a bare ring",
        { type: "MultiPolygon", coordinates: [ring] },
      ],
    ])("refuses %s on create", (_label, geometry) => {
      expect(() => Territory.create({ ...validProps, geometry })).toThrow(
        "Territory geometry can't be drawn",
      );
    });

    it("accepts a polygon with a hole and a MultiPolygon", () => {
      expect(() =>
        Territory.create({
          ...validProps,
          geometry: { type: "Polygon", coordinates: [ring, ring] },
        }),
      ).not.toThrow();
      expect(() =>
        Territory.create({
          ...validProps,
          geometry: { type: "MultiPolygon", coordinates: [[ring], [ring]] },
        }),
      ).not.toThrow();
    });

    it("refuses an undrawable shape on changeGeometry", () => {
      const territory = Territory.create(validProps);
      expect(() =>
        territory.changeGeometry({ type: "Polygon", coordinates: ring }),
      ).toThrow("Territory geometry can't be drawn");
      expect(territory.Geometry).toEqual(validProps.geometry);
    });

    it("still rehydrates a stored shape that predates the rule", () => {
      // Otherwise the one territory that needs fixing could not be read.
      const territory = Territory.rehydrate({
        id: TerritoryId.create(),
        campaignId: "campaign-1",
        mapId: "map-1",
        name: "Broken",
        type: "region",
        geometry: { type: "Polygon", coordinates: ring },
        description: null,
        entityId: null,
        visibility: "PUBLIC",
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      expect(territory.Name).toBe("Broken");
    });

    const bowtie = [
      [
        [0, 0],
        [2, 2],
        [2, 0],
        [0, 2],
        [0, 0],
      ],
    ];

    it("refuses a ring that crosses itself", () => {
      expect(() =>
        Territory.create({
          ...validProps,
          geometry: { type: "Polygon", coordinates: bowtie },
        }),
      ).toThrow("a ring can't cross itself");
    });

    it("still rehydrates a self-crossing shape saved before the rule", () => {
      const territory = Territory.rehydrate({
        id: TerritoryId.create(),
        campaignId: "campaign-1",
        mapId: "map-1",
        name: "Bowtie",
        type: "region",
        geometry: { type: "Polygon", coordinates: bowtie },
        description: null,
        entityId: null,
        visibility: "PUBLIC",
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      expect(territory.Name).toBe("Bowtie");
    });
  });

  it("renames, changes type, geometry, and description", () => {
    const territory = Territory.create(validProps);
    const newGeometry = {
      type: "Polygon",
      coordinates: [
        [
          [5, 5],
          [6, 5],
          [6, 6],
          [5, 5],
        ],
      ],
    };

    territory.rename("Blackwood");
    territory.changeType("district");
    territory.changeGeometry(newGeometry);
    territory.changeDescription("Updated.");

    expect(territory.Name).toBe("Blackwood");
    expect(territory.Type).toBe("district");
    expect(territory.Geometry).toEqual(newGeometry);
    expect(territory.Description).toBe("Updated.");
  });

  describe("entity link", () => {
    it("defaults to unlinked", () => {
      const territory = Territory.create({
        campaignId: "22222222-2222-2222-2222-222222222222",
        mapId: "map-1",
        name: "Thornwood",
        type: "region",
        geometry: validProps.geometry,
      });

      expect(territory.EntityId).toBeNull();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("links and unlinks, bumping updatedAt", () => {
      const territory = Territory.create({
        campaignId: "22222222-2222-2222-2222-222222222222",
        mapId: "map-1",
        name: "Thornwood",
        type: "region",
        geometry: validProps.geometry,
      });
      const before = territory.UpdatedAt;
      // Real timers can tie in the same millisecond on a fast run — advance
      // the clock deterministically instead of racing a real setTimeout.
      vi.useFakeTimers();
      vi.setSystemTime(new Date(before.getTime() + 1));

      territory.linkEntity("entity-1");
      expect(territory.EntityId).toBe("entity-1");
      expect(territory.UpdatedAt.getTime()).toBeGreaterThan(before.getTime());

      territory.linkEntity(null);
      expect(territory.EntityId).toBeNull();
    });

    it("accepts any id — belonging to the campaign is the service's question", () => {
      const territory = Territory.create({
        campaignId: "22222222-2222-2222-2222-222222222222",
        mapId: "map-1",
        name: "Thornwood",
        type: "region",
        geometry: validProps.geometry,
      });

      expect(() => territory.linkEntity("entity-from-anywhere")).not.toThrow();
    });
  });
});
