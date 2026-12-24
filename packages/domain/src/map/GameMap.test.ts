import { describe, expect, it } from "vitest";
import { GameMap } from "./GameMap";
import { GameMapId } from "./GameMapId";

const validProps = {
  campaignId: "campaign-1",
  name: "Overworld",
};

const validImage = {
  url: "/uploads/map-1/abc.png",
  fileName: "fantasy-map.png",
  mimeType: "image/png",
  sizeBytes: 12345,
  width: 2000,
  height: 1500,
};

describe("GameMap", () => {
  it("creates a map with no image", () => {
    const map = GameMap.create(validProps);

    expect(map.CampaignId).toBe(validProps.campaignId);
    expect(map.Name).toBe(validProps.name);
    expect(map.ImageUrl).toBeNull();
    expect(map.ImageFileName).toBeNull();
    expect(map.ImageMimeType).toBeNull();
    expect(map.ImageSizeBytes).toBeNull();
    expect(map.ImageWidth).toBeNull();
    expect(map.ImageHeight).toBeNull();
  });

  it("rehydrates preserving id, timestamps, and image fields", () => {
    const id = GameMapId.create();
    const createdAt = new Date("2024-01-01T00:00:00Z");
    const updatedAt = new Date("2024-02-01T00:00:00Z");

    const map = GameMap.rehydrate({
      id,
      campaignId: validProps.campaignId,
      name: validProps.name,
      imageUrl: validImage.url,
      imageFileName: validImage.fileName,
      imageMimeType: validImage.mimeType,
      imageSizeBytes: validImage.sizeBytes,
      imageWidth: validImage.width,
      imageHeight: validImage.height,
      visibility: "PUBLIC",
      createdAt,
      updatedAt,
    });

    expect(map.Id.equals(id)).toBe(true);
    expect(map.CreatedAt).toBe(createdAt);
    expect(map.UpdatedAt).toBe(updatedAt);
    expect(map.ImageUrl).toBe(validImage.url);
  });

  it("rejects an empty name", () => {
    expect(() => GameMap.create({ ...validProps, name: "  " })).toThrow(
      "Map name cannot be empty.",
    );
  });

  it("rejects a name longer than 255 characters", () => {
    expect(() =>
      GameMap.create({ ...validProps, name: "a".repeat(256) }),
    ).toThrow("Map name cannot exceed 255 characters.");
  });

  it("renames the map", () => {
    const map = GameMap.create(validProps);

    map.rename("Dungeon Level 2");

    expect(map.Name).toBe("Dungeon Level 2");
  });

  it("rejects renaming to an empty name", () => {
    const map = GameMap.create(validProps);

    expect(() => map.rename("  ")).toThrow("Map name cannot be empty.");
  });

  it("sets an image on a map that had none", () => {
    const map = GameMap.create(validProps);

    map.setImage(validImage);

    expect(map.ImageUrl).toBe(validImage.url);
    expect(map.ImageFileName).toBe(validImage.fileName);
    expect(map.ImageMimeType).toBe(validImage.mimeType);
    expect(map.ImageSizeBytes).toBe(validImage.sizeBytes);
    expect(map.ImageWidth).toBe(validImage.width);
    expect(map.ImageHeight).toBe(validImage.height);
  });

  it.each(["image/svg+xml", "application/pdf", "text/plain"])(
    "rejects an invalid mime type %s",
    (mimeType) => {
      const map = GameMap.create(validProps);

      expect(() => map.setImage({ ...validImage, mimeType })).toThrow(
        "Invalid file type. Only JPEG, PNG, GIF, and WEBP are allowed.",
      );
    },
  );

  it.each([0, -1, 1.5])("rejects a non-positive-integer width %j", (width) => {
    const map = GameMap.create(validProps);

    expect(() => map.setImage({ ...validImage, width })).toThrow(
      "Map image width must be a positive integer.",
    );
  });

  it("replaces an existing image in place", () => {
    const map = GameMap.create(validProps);
    map.setImage(validImage);

    const replacement = {
      url: "/uploads/map-1/def.png",
      fileName: "new-map.png",
      mimeType: "image/webp",
      sizeBytes: 999,
      width: 800,
      height: 600,
    };
    map.setImage(replacement);

    expect(map.ImageUrl).toBe(replacement.url);
    expect(map.ImageFileName).toBe(replacement.fileName);
  });

  it("clears the image back to the geographic tile layer", () => {
    const map = GameMap.create(validProps);
    map.setImage(validImage);

    map.clearImage();

    expect(map.ImageUrl).toBeNull();
    expect(map.ImageFileName).toBeNull();
    expect(map.ImageMimeType).toBeNull();
    expect(map.ImageSizeBytes).toBeNull();
    expect(map.ImageWidth).toBeNull();
    expect(map.ImageHeight).toBeNull();
  });
});
