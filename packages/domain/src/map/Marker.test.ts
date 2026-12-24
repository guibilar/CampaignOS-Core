import { afterEach, describe, expect, it, vi } from "vitest";
import { Marker } from "./Marker";
import { MarkerId } from "./MarkerId";

const validProps = {
  campaignId: "campaign-1",
  mapId: "map-1",
  name: "Old Mill",
  lat: 51.505,
  lng: -0.09,
  description: "Abandoned mill on the river.",
};

describe("Marker", () => {
  it("creates a marker with defaults", () => {
    const marker = Marker.create(validProps);

    expect(marker.CampaignId).toBe(validProps.campaignId);
    expect(marker.Name).toBe(validProps.name);
    expect(marker.Lat).toBe(validProps.lat);
    expect(marker.Lng).toBe(validProps.lng);
    expect(marker.Description).toBe(validProps.description);
  });

  it("defaults description to null when omitted", () => {
    const marker = Marker.create({
      campaignId: "campaign-1",
      mapId: "map-1",
      name: "Old Mill",
      lat: 51.505,
      lng: -0.09,
    });

    expect(marker.Description).toBeNull();
  });

  it("rehydrates preserving id and timestamps", () => {
    const id = MarkerId.create();
    const createdAt = new Date("2024-01-01T00:00:00Z");
    const updatedAt = new Date("2024-02-01T00:00:00Z");

    const marker = Marker.rehydrate({
      id,
      campaignId: validProps.campaignId,
      mapId: validProps.mapId,
      name: validProps.name,
      lat: validProps.lat,
      lng: validProps.lng,
      description: null,
      visibility: "PUBLIC",
      createdAt,
      updatedAt,
    });

    expect(marker.Id.equals(id)).toBe(true);
    expect(marker.CreatedAt).toBe(createdAt);
    expect(marker.UpdatedAt).toBe(updatedAt);
  });

  it("rejects an empty name", () => {
    expect(() => Marker.create({ ...validProps, name: "  " })).toThrow(
      "Marker name cannot be empty.",
    );
  });

  it("rejects a name longer than 255 characters", () => {
    expect(() =>
      Marker.create({ ...validProps, name: "a".repeat(256) }),
    ).toThrow("Marker name cannot exceed 255 characters.");
  });

  it.each([NaN, Infinity, -Infinity])(
    "rejects a non-finite latitude %j",
    (lat) => {
      expect(() => Marker.create({ ...validProps, lat })).toThrow(
        "Marker latitude must be a finite number.",
      );
    },
  );

  it.each([NaN, Infinity, -Infinity])(
    "rejects a non-finite longitude %j",
    (lng) => {
      expect(() => Marker.create({ ...validProps, lng })).toThrow(
        "Marker longitude must be a finite number.",
      );
    },
  );

  it.each([-91, 91, -181, 181, 12000, -8500.5])(
    "accepts coordinates well outside real-world geographic ranges (pixel space under a custom map image)",
    (lat) => {
      expect(Marker.create({ ...validProps, lat }).Lat).toBe(lat);
    },
  );

  it("rejects a description longer than 1000 characters", () => {
    expect(() =>
      Marker.create({ ...validProps, description: "a".repeat(1001) }),
    ).toThrow("Marker description cannot exceed 1000 characters.");
  });

  it("renames, moves, and changes description", () => {
    const marker = Marker.create(validProps);

    marker.rename("New Mill");
    marker.moveTo(10, 20);
    marker.changeDescription("Rebuilt.");

    expect(marker.Name).toBe("New Mill");
    expect(marker.Lat).toBe(10);
    expect(marker.Lng).toBe(20);
    expect(marker.Description).toBe("Rebuilt.");
  });

  it("rejects moving to a non-finite position", () => {
    const marker = Marker.create(validProps);

    expect(() => marker.moveTo(NaN, 0)).toThrow(
      "Marker latitude must be a finite number.",
    );
  });

  describe("entity link", () => {
    it("defaults to unlinked", () => {
      const marker = Marker.create({
        campaignId: "22222222-2222-2222-2222-222222222222",
        mapId: "map-1",
        name: "Old Mill",
        lat: 51.505,
        lng: -0.09,
      });

      expect(marker.EntityId).toBeNull();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("links and unlinks, bumping updatedAt", () => {
      const marker = Marker.create({
        campaignId: "22222222-2222-2222-2222-222222222222",
        mapId: "map-1",
        name: "Old Mill",
        lat: 51.505,
        lng: -0.09,
      });
      const before = marker.UpdatedAt;
      // Real timers can tie in the same millisecond on a fast run — advance
      // the clock deterministically instead of racing a real setTimeout.
      vi.useFakeTimers();
      vi.setSystemTime(new Date(before.getTime() + 1));

      marker.linkEntity("entity-1");
      expect(marker.EntityId).toBe("entity-1");
      expect(marker.UpdatedAt.getTime()).toBeGreaterThan(before.getTime());

      marker.linkEntity(null);
      expect(marker.EntityId).toBeNull();
    });

    it("accepts any id — belonging to the campaign is the service's question", () => {
      const marker = Marker.create({
        campaignId: "22222222-2222-2222-2222-222222222222",
        mapId: "map-1",
        name: "Old Mill",
        lat: 51.505,
        lng: -0.09,
      });

      expect(() => marker.linkEntity("entity-from-anywhere")).not.toThrow();
    });
  });
});
