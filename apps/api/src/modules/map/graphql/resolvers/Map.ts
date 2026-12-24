import type { GameMap as DomainMap } from "@campaignos/domain";

export const Map = {
  id: (map: DomainMap) => map.Id.toString(),
  campaignId: (map: DomainMap) => map.CampaignId,
  name: (map: DomainMap) => map.Name,
  imageUrl: (map: DomainMap) => map.ImageUrl,
  imageFileName: (map: DomainMap) => map.ImageFileName,
  imageMimeType: (map: DomainMap) => map.ImageMimeType,
  imageSizeBytes: (map: DomainMap) => map.ImageSizeBytes,
  imageWidth: (map: DomainMap) => map.ImageWidth,
  imageHeight: (map: DomainMap) => map.ImageHeight,
  visibility: (map: DomainMap) => map.Visibility,
  createdAt: (map: DomainMap) => map.CreatedAt.toISOString(),
  updatedAt: (map: DomainMap) => map.UpdatedAt.toISOString(),
};
