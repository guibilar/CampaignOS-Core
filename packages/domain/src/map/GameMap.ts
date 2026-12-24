import { normalizeDisplayText } from "../shared/displayName";
import { ValidationError } from "../shared";
import { GameMapId } from "./GameMapId";
import { MapVisibility, normalizeMapVisibility } from "./MapVisibility";
import { assertUploadedFileUrl } from "../shared/uploadedFileUrl";
import { assertDisplayName } from "../shared/textRules";

const VALID_MIME_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

export interface CreateGameMapProps {
  campaignId: string;
  name: string;
  visibility?: MapVisibility;
}

export interface RehydrateGameMapProps {
  id: GameMapId;
  campaignId: string;
  name: string;
  imageUrl: string | null;
  imageFileName: string | null;
  imageMimeType: string | null;
  imageSizeBytes: number | null;
  imageWidth: number | null;
  imageHeight: number | null;
  visibility: MapVisibility | string;
  createdAt: Date;
  updatedAt: Date;
}

export interface SetMapImageProps {
  url: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
}

// One of a campaign's maps. A campaign can have any number of these
// (0..N — replacing the old MapImage's implicit "at most one per campaign",
// enforced only by a Prisma @unique(campaignId) that no longer applies).
//
// The image fields are all six null together, or all six set — a map with
// no image renders the default geographic Leaflet tile layer (KAN-50); a
// map with an image renders it as a Leaflet CRS.Simple ImageOverlay instead
// (KAN-52). Markers/Territories reference a specific GameMap by id, since a
// pixel-space marker on one custom image is meaningless on another.
export class GameMap {
  private constructor(
    private readonly idValue: GameMapId,
    private readonly campaignIdValue: string,
    private nameValue: string,
    private imageUrlValue: string | null,
    private imageFileNameValue: string | null,
    private imageMimeTypeValue: string | null,
    private imageSizeBytesValue: number | null,
    private imageWidthValue: number | null,
    private imageHeightValue: number | null,
    private visibilityValue: MapVisibility,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
  ) {
    this.validateName(nameValue);
  }

  static create(props: CreateGameMapProps): GameMap {
    return new GameMap(
      GameMapId.create(),
      props.campaignId,
      normalizeDisplayText(props.name),
      null,
      null,
      null,
      null,
      null,
      null,
      normalizeMapVisibility(props.visibility ?? MapVisibility.PUBLIC),
      new Date(),
      new Date(),
    );
  }

  static rehydrate(props: RehydrateGameMapProps): GameMap {
    return new GameMap(
      props.id,
      props.campaignId,
      props.name,
      props.imageUrl,
      props.imageFileName,
      props.imageMimeType,
      props.imageSizeBytes,
      props.imageWidth,
      props.imageHeight,
      normalizeMapVisibility(props.visibility),
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): GameMapId {
    return this.idValue;
  }

  get CampaignId(): string {
    return this.campaignIdValue;
  }

  get Name(): string {
    return this.nameValue;
  }

  get ImageUrl(): string | null {
    return this.imageUrlValue;
  }

  get ImageFileName(): string | null {
    return this.imageFileNameValue;
  }

  get ImageMimeType(): string | null {
    return this.imageMimeTypeValue;
  }

  get ImageSizeBytes(): number | null {
    return this.imageSizeBytesValue;
  }

  get ImageWidth(): number | null {
    return this.imageWidthValue;
  }

  get ImageHeight(): number | null {
    return this.imageHeightValue;
  }

  get Visibility(): MapVisibility {
    return this.visibilityValue;
  }

  changeVisibility(visibility: MapVisibility): void {
    this.visibilityValue = normalizeMapVisibility(visibility);
    this.updatedAtValue = new Date();
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  rename(name: string): void {
    this.validateName(name);

    this.nameValue = normalizeDisplayText(name);
    this.updatedAtValue = new Date();
  }

  setImage(props: SetMapImageProps): void {
    // The url was the one field this validated nothing about, while fileName,
    // mimeType and dimensions were all checked. It is rendered for every
    // campaign member and later fed to fileStore.delete() on replace, so an
    // off-origin or traversing value is both a beacon and a delete primitive.
    assertUploadedFileUrl(props.url, "Map image");
    this.validateFileName(props.fileName);
    this.validateMimeType(props.mimeType);
    this.validateDimensions(props.width, props.height);

    this.imageUrlValue = props.url;
    this.imageFileNameValue = props.fileName;
    this.imageMimeTypeValue = props.mimeType;
    this.imageSizeBytesValue = props.sizeBytes;
    this.imageWidthValue = props.width;
    this.imageHeightValue = props.height;
    this.updatedAtValue = new Date();
  }

  clearImage(): void {
    this.imageUrlValue = null;
    this.imageFileNameValue = null;
    this.imageMimeTypeValue = null;
    this.imageSizeBytesValue = null;
    this.imageWidthValue = null;
    this.imageHeightValue = null;
    this.updatedAtValue = new Date();
  }

  private validateName(name: string): void {
    assertDisplayName(name, "Map name");
  }

  private validateFileName(fileName: string): void {
    if (!fileName.trim()) {
      throw new ValidationError("Map image file name cannot be empty.");
    }

    if (fileName.length > 255) {
      throw new ValidationError(
        "Map image file name cannot exceed 255 characters.",
      );
    }
  }

  private validateMimeType(mimeType: string): void {
    if (!VALID_MIME_TYPES.includes(mimeType)) {
      throw new ValidationError(
        "Invalid file type. Only JPEG, PNG, GIF, and WEBP are allowed.",
      );
    }
  }

  private validateDimensions(width: number, height: number): void {
    if (!Number.isInteger(width) || width <= 0) {
      throw new ValidationError("Map image width must be a positive integer.");
    }

    if (!Number.isInteger(height) || height <= 0) {
      throw new ValidationError("Map image height must be a positive integer.");
    }
  }
}
