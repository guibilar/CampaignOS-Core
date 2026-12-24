import { ValidationError } from "../shared";
import { CampaignThemeId } from "./CampaignThemeId";
import { DEFAULT_THEME_PRESET_KEY } from "./ThemePresetKeys";
import { DEFAULT_TIMER_SOUND_KEY } from "./TimerSoundKeys";
import { assertUploadedFileUrl } from "../shared/uploadedFileUrl";

const PRESET_KEY_PATTERN = /^[a-z][a-z0-9-]*$/;

const VALID_MIME_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"];

export interface CampaignBackgroundImageProps {
  url: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
}

export interface CreateCampaignThemeProps {
  campaignId: string;
  presetKey?: string;
}

export interface RehydrateCampaignThemeProps {
  id: CampaignThemeId;
  campaignId: string;
  presetKey: string;
  timerSoundKey: string;
  backgroundImage: CampaignBackgroundImageProps | null;
  createdAt: Date;
  updatedAt: Date;
}

// A campaign's appearance settings — one per campaign (@@unique([campaignId])
// at the Prisma layer), same "replace in place" idiom as MapImage: there's no
// history/audit need for "what the theme used to be". presetKey only gets a
// structural (kebab-case) check here — same reasoning as PluginManifest's id
// pattern — rather than a closed-set membership check, since a plugin can
// register a preset key this package has no way to know about. Whether a key
// is actually a *known* preset (built-in or plugin-contributed) is checked
// one layer up, in CampaignThemeService, against an injected PluginRegistry
// — the same split EntityService already applies to entityType.
export class CampaignTheme {
  private constructor(
    private readonly idValue: CampaignThemeId,
    private readonly campaignIdValue: string,
    private presetKeyValue: string,
    private timerSoundKeyValue: string,
    private backgroundImageValue: CampaignBackgroundImageProps | null,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
  ) {
    this.validatePresetKey(presetKeyValue);
    this.validateTimerSoundKey(timerSoundKeyValue);
    if (backgroundImageValue) {
      this.validateBackgroundImage(backgroundImageValue);
    }
  }

  static create(props: CreateCampaignThemeProps): CampaignTheme {
    return new CampaignTheme(
      CampaignThemeId.create(),
      props.campaignId,
      props.presetKey ?? DEFAULT_THEME_PRESET_KEY,
      DEFAULT_TIMER_SOUND_KEY,
      null,
      new Date(),
      new Date(),
    );
  }

  static rehydrate(props: RehydrateCampaignThemeProps): CampaignTheme {
    return new CampaignTheme(
      props.id,
      props.campaignId,
      props.presetKey,
      props.timerSoundKey,
      props.backgroundImage,
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): CampaignThemeId {
    return this.idValue;
  }

  get CampaignId(): string {
    return this.campaignIdValue;
  }

  get PresetKey(): string {
    return this.presetKeyValue;
  }

  get TimerSoundKey(): string {
    return this.timerSoundKeyValue;
  }

  get BackgroundImage(): CampaignBackgroundImageProps | null {
    return this.backgroundImageValue ? { ...this.backgroundImageValue } : null;
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  changePreset(presetKey: string): void {
    this.validatePresetKey(presetKey);
    this.presetKeyValue = presetKey;
    this.updatedAtValue = new Date();
  }

  changeTimerSoundKey(timerSoundKey: string): void {
    this.validateTimerSoundKey(timerSoundKey);
    this.timerSoundKeyValue = timerSoundKey;
    this.updatedAtValue = new Date();
  }

  replaceBackgroundImage(props: CampaignBackgroundImageProps): void {
    this.validateBackgroundImage(props);
    this.backgroundImageValue = props;
    this.updatedAtValue = new Date();
  }

  clearBackgroundImage(): void {
    this.backgroundImageValue = null;
    this.updatedAtValue = new Date();
  }

  private validatePresetKey(presetKey: string): void {
    if (!PRESET_KEY_PATTERN.test(presetKey)) {
      throw new ValidationError(
        `Theme preset key "${presetKey}" must be lowercase kebab-case (e.g. "midnight", "lantern-dusk").`,
      );
    }
  }

  // Structural check only, like presetKey and for the same reason: a plugin
  // can register a sound pack key this package has no way to know about.
  private validateTimerSoundKey(timerSoundKey: string): void {
    if (!PRESET_KEY_PATTERN.test(timerSoundKey)) {
      throw new ValidationError(
        `Timer sound key "${timerSoundKey}" must be lowercase kebab-case (e.g. "wood", "lantern-bell").`,
      );
    }
  }

  private validateBackgroundImage(props: CampaignBackgroundImageProps): void {
    // Same threat model as Entity and Event images, and the same guard — a
    // stored off-origin URL renders for every member of the campaign.
    assertUploadedFileUrl(props.url, "Background image");

    if (!props.fileName.trim()) {
      throw new ValidationError("Background image file name cannot be empty.");
    }

    if (props.fileName.length > 255) {
      throw new ValidationError(
        "Background image file name cannot exceed 255 characters.",
      );
    }

    if (!VALID_MIME_TYPES.includes(props.mimeType)) {
      throw new ValidationError(
        "Invalid file type. Only JPEG, PNG, GIF, and WEBP are allowed.",
      );
    }

    if (!Number.isInteger(props.width) || props.width <= 0) {
      throw new ValidationError(
        "Background image width must be a positive integer.",
      );
    }

    if (!Number.isInteger(props.height) || props.height <= 0) {
      throw new ValidationError(
        "Background image height must be a positive integer.",
      );
    }
  }
}
