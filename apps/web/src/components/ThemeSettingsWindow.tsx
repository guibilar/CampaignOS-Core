import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery } from "urql";
import { ImagePlus, Trash2, Volume2 } from "lucide-react";
import {
  Button,
  FilePickerButton,
  FormError,
  Icon,
  IconButton,
  ImageCropper,
} from "@campaignos/ui";
import type { CropAspect } from "@campaignos/ui";

import {
  CampaignThemeDocument,
  DeleteCampaignBackgroundImageDocument,
  SetCampaignThemePresetDocument,
  SetCampaignTimerSoundStyleDocument,
  UploadCampaignBackgroundImageDocument,
} from "../gql/graphql";
import type { CampaignThemeQuery } from "../gql/graphql";
import { useImageCropUpload } from "../hooks/useImageCropUpload";
import { useCampaignContext } from "../lib/CampaignContext";
import { resolveUploadUrl } from "../lib/apiOrigin";
import { formatGraphQLError } from "../lib/graphqlError";
import { ACCEPTED_IMAGE_TYPES } from "../lib/imageUploads";
import { themePresetsForSystem } from "../lib/themeAssets";
import { availableThemePresetKey } from "../lib/themePresets";
import { previewTimerCompleteSound } from "../lib/timerSound";
import { timerSoundStylesForSystem } from "../lib/timerSoundStyles";
import { useWindowChromeSync } from "../lib/WindowChromeContext";
import { windowQueryGate } from "./WindowQueryGate";
import { StaleNotice } from "./StaleNotice";
import { useLatestError } from "../hooks/useLatestError";
import styles from "./ThemeSettingsWindow.module.css";

// This one fills a desktop viewport, so widescreen is the shape that isn't
// re-cropped by CSS afterwards; free covers a tiling or portrait background.
const BACKGROUND_ASPECT_OPTIONS: CropAspect[] = [16 / 9, "free"];

// Owner-only (MANAGE_CAMPAIGN_SETTINGS) panel for the campaign's default
// theme (KAN-142): a curated color preset plus an optional desktop
// background image. Both take effect immediately for every member who
// hasn't set a personal override (see the Taskbar's preset picker).
export function ThemeSettingsWindow() {
  const { campaignId, systemId } = useCampaignContext();
  const availablePresets = themePresetsForSystem(systemId);
  const availableTimerSoundStyles = timerSoundStylesForSystem(systemId);

  const [{ data, fetching, error }, refetch] = useQuery({
    query: CampaignThemeDocument,
    variables: { campaignId },
  });
  const [setPresetState, setPreset] = useMutation(
    SetCampaignThemePresetDocument,
  );
  const [setTimerSoundState, setTimerSoundStyle] = useMutation(
    SetCampaignTimerSoundStyleDocument,
  );
  const [uploadState, uploadBackgroundImage] = useMutation(
    UploadCampaignBackgroundImageDocument,
  );
  const [deleteState, deleteBackgroundImage] = useMutation(
    DeleteCampaignBackgroundImageDocument,
  );
  // A picked file goes through the crop editor before it is uploaded; the
  // hook owns that step, the size check, and the pending file.
  const backgroundUpload = useImageCropUpload({
    aspect: 16 / 9,
    aspectOptions: BACKGROUND_ASPECT_OPTIONS,
    onUpload: handleUpload,
  });

  useWindowChromeSync(fetching, () =>
    refetch({ requestPolicy: "network-only" }),
  );

  type Theme = NonNullable<CampaignThemeQuery["campaignTheme"]>;

  // Mirrors the query, but only ever moves forward in time: refetchTheme()
  // below fires a second, unawaited network-only request after every
  // mutation (see the comment on it for why), and nothing otherwise stops a
  // slower response — the initial mount fetch, or an overlapping manual
  // refresh from the window chrome — from resolving after it and clobbering
  // a just-applied pick with the pre-mutation snapshot it fetched. Every
  // mutation here already returns the updated row with its own updatedAt,
  // so a response older than the newest one we've seen is provably stale
  // and gets dropped instead of applied.
  const [theme, setTheme] = useState<Theme | null>(null);
  const latestUpdatedAtRef = useRef(-Infinity);
  const lastCampaignIdRef = useRef<string | null>(null);

  function acceptTheme(next: Theme) {
    const updatedAt = Date.parse(next.updatedAt);
    const isNewCampaign = lastCampaignIdRef.current !== campaignId;
    if (
      !isNewCampaign &&
      Number.isFinite(updatedAt) &&
      updatedAt < latestUpdatedAtRef.current
    ) {
      return;
    }
    lastCampaignIdRef.current = campaignId;
    latestUpdatedAtRef.current = Number.isFinite(updatedAt)
      ? updatedAt
      : latestUpdatedAtRef.current;
    setTheme(next);
  }

  useEffect(() => {
    if (data?.campaignTheme) {
      acceptTheme(data.campaignTheme);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data, campaignId]);

  // What the campaign actually wears, not the raw stored key: a key the
  // campaign's system doesn't offer (left by an older system change, or a
  // removed plugin) falls back to the default on the desktop, so the picker
  // shows that default as selected rather than nothing at all.
  const activePresetKey = availableThemePresetKey(theme?.presetKey, systemId);
  const activeTimerSoundKey =
    theme?.timerSoundKey &&
    availableTimerSoundStyles.some((style) => style.key === theme.timerSoundKey)
      ? theme.timerSoundKey
      : "default";
  const backgroundImage = theme?.backgroundImage;

  // CampaignTheme has no `id` field (see its .graphql doc comment), so
  // urql's default document cache can't key it for automatic invalidation —
  // without this, the picker (and useCampaignTheme, which shares this same
  // query+variables and so also picks up the refetch) would keep showing
  // the pre-mutation preset/image until something else happened to
  // re-trigger a fetch.
  function refetchTheme() {
    refetch({ requestPolicy: "network-only" });
  }

  async function handlePresetSelect(presetKey: string) {
    if (presetKey === activePresetKey) {
      return;
    }
    const result = await setPreset({ campaignId, presetKey });
    const next = result.data?.setCampaignThemePreset;
    if (next) {
      // The mutation doesn't echo backgroundImage back (it doesn't change
      // it), so carry the current one forward rather than dropping it.
      acceptTheme({ ...next, backgroundImage: theme?.backgroundImage ?? null });
      refetchTheme();
    }
  }

  async function handleTimerSoundSelect(timerSoundKey: string) {
    if (timerSoundKey === activeTimerSoundKey) {
      return;
    }
    const result = await setTimerSoundStyle({ campaignId, timerSoundKey });
    const next = result.data?.setCampaignTimerSoundStyle;
    if (next) {
      // Same carry-forward as handlePresetSelect: the mutation doesn't echo
      // backgroundImage back.
      acceptTheme({ ...next, backgroundImage: theme?.backgroundImage ?? null });
      refetchTheme();
    }
  }

  async function handleUpload(file: File) {
    const result = await uploadBackgroundImage({ campaignId, file });
    const next = result.data?.uploadCampaignBackgroundImage;
    if (next) {
      acceptTheme(next);
      refetchTheme();
    }
  }

  async function handleRemoveBackgroundImage() {
    const result = await deleteBackgroundImage({ campaignId });
    if (result.data?.deleteCampaignBackgroundImage) {
      refetchTheme();
    }
  }
  const actionError = useLatestError(
    backgroundUpload.error ?? undefined,
    formatGraphQLError(setPresetState.error),
    formatGraphQLError(setTimerSoundState.error),
    formatGraphQLError(uploadState.error),
    formatGraphQLError(deleteState.error),
  );

  const gate = windowQueryGate({
    fetching: fetching && !data,
    error,
    loaded: Boolean(data),
    noun: "theme",
    errorNoun: "the theme",
  });
  if (gate) {
    return gate;
  }

  return (
    <div className={styles.wrap}>
      <StaleNotice error={error} noun="theme" onRetry={refetchTheme} />
      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>Color preset</h3>
        <p className={styles.sectionHint}>
          The default look for every member who hasn't chosen a personal
          override.
        </p>
        <div className={styles.presetGrid}>
          {availablePresets.map((preset) => (
            <button
              key={preset.key}
              type="button"
              className={styles.presetOption}
              aria-pressed={preset.key === activePresetKey}
              disabled={setPresetState.fetching}
              onClick={() => handlePresetSelect(preset.key)}
            >
              <span
                className={styles.swatch}
                style={{ backgroundColor: preset.swatch }}
                aria-hidden="true"
              />
              {preset.label}
            </button>
          ))}
        </div>
      </section>

      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>Timer sounds</h3>
        <p className={styles.sectionHint}>
          The sound style for this campaign's timers — heard by everyone at the
          table.
        </p>
        <ul className={styles.soundStyleList}>
          {availableTimerSoundStyles.map((style) => (
            <li key={style.key} className={styles.soundStyleRow}>
              <button
                type="button"
                className={styles.soundStyleOption}
                aria-pressed={style.key === activeTimerSoundKey}
                disabled={setTimerSoundState.fetching}
                onClick={() => handleTimerSoundSelect(style.key)}
              >
                <span className={styles.soundStyleLabel}>{style.label}</span>
                <span className={styles.soundStyleDescription}>
                  {style.description}
                </span>
              </button>
              {/* Plays the style's time's-up cue. Also, being a real click,
                  it unlocks that style's audio element against autoplay
                  policy — see previewTimerCompleteSound. */}
              <IconButton
                icon={Volume2}
                label={`Preview ${style.label} time's-up sound`}
                variant="ghost"
                onClick={() => previewTimerCompleteSound(style.key)}
              />
            </li>
          ))}
        </ul>
      </section>

      <section className={styles.section}>
        <h3 className={styles.sectionTitle}>Desktop background</h3>
        <p className={styles.sectionHint}>
          An image shown behind every window on the campaign desktop.
        </p>
        {backgroundImage ? (
          <img
            className={styles.preview}
            src={resolveUploadUrl(backgroundImage.url)}
            alt={`Current background: ${backgroundImage.fileName}`}
          />
        ) : (
          <div className={styles.previewEmpty}>No background image set.</div>
        )}

        <div className={styles.imageActions}>
          <FilePickerButton
            accept={ACCEPTED_IMAGE_TYPES}
            onFileSelected={backgroundUpload.pickFile}
            disabled={uploadState.fetching}
          >
            <Icon icon={ImagePlus} size={15} aria-hidden="true" />
            {backgroundImage ? "Replace Image" : "Upload Image"}
          </FilePickerButton>
          {backgroundUpload.cropperProps ? (
            <ImageCropper
              {...backgroundUpload.cropperProps}
              busy={uploadState.fetching}
            />
          ) : null}
          {backgroundImage ? (
            <Button
              type="button"
              variant="secondary"
              disabled={deleteState.fetching}
              onClick={handleRemoveBackgroundImage}
            >
              <Icon icon={Trash2} size={15} aria-hidden="true" />
              Remove
            </Button>
          ) : null}
        </div>
      </section>

      {actionError ? <FormError>{actionError}</FormError> : null}
    </div>
  );
}
