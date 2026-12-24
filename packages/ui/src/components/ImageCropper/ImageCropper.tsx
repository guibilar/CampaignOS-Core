import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import type { Area, Point } from "react-easy-crop";
import { RotateCw } from "lucide-react";

import { cx } from "../../lib/cx";
import {
  CropEncodeError,
  cropImageToFile,
  DEFAULT_MAX_OUTPUT_BYTES,
  DEFAULT_MAX_OUTPUT_PIXELS,
} from "../../lib/cropImageToFile";
import { Button } from "../Button/Button";
import { FormActions } from "../Form/FormActions";
import { FormError } from "../Form/FormError";
import { IconButton } from "../IconButton/IconButton";
import { Modal } from "../Modal/Modal";
import { Select } from "../Select/Select";
import styles from "./ImageCropper.module.css";

// Loaded on first render of the editor, not on import of this module.
// `packages/ui` has a single barrel, so a static import here would pull
// react-easy-crop (and its transform cost) into every consumer of
// @campaignos/ui — measurably so: it added ~55% to packages/lantern-plugin's
// test transform time, whose heaviest component tests already sit at the
// edge of that package's CI timeout (see its vitest.config.ts note). The
// type-only import above is erased, so it costs nothing.
const Cropper = lazy(() => import("react-easy-crop"));

/**
 * A width-to-height ratio, or "free" for the image's own shape.
 *
 * react-easy-crop has no unconstrained mode — an `aspect` left undefined falls
 * back to its 4:3 default — so "free" is resolved to the picture's natural
 * ratio (labelled "Original") rather than passed through as nothing.
 */
export type CropAspect = number | "free";

export interface ImageCropperProps {
  /** The picked file. The component owns the object URL it renders from. */
  file: File;
  /** The aspect the editor opens on. Defaults to the first `aspectOptions`. */
  aspect?: CropAspect;
  /**
   * Offered in a picker. One entry (or none) hides the picker entirely, which
   * is how a call site locks the aspect.
   */
  aspectOptions?: CropAspect[];
  /** Cap on the longest edge of the cropped output. */
  maxOutputPixels?: number;
  /** Ceiling the cropped output must fit under — mirrors the server's cap. */
  maxOutputBytes?: number;
  /** True while the caller's upload is in flight; disables every action. */
  busy?: boolean;
  onCancel: () => void;
  onCropped: (file: File) => void;
  /** Uploads the picked file untouched — the escape hatch for animated GIFs. */
  onUseOriginal: (file: File) => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const ZOOM_STEP = 0.05;
const QUARTER_TURN = 90;

// Keys rather than numbers, because a <select> value is a string either way
// and 3/4 doesn't survive the round trip as a readable one.
const ASPECT_LABELS = new Map<CropAspect, string>([
  ["free", "Original"],
  [1, "Square"],
  [3 / 4, "Portrait (3:4)"],
  [4 / 3, "Landscape (4:3)"],
  [16 / 9, "Widescreen (16:9)"],
]);

function aspectLabel(aspect: CropAspect): string {
  return ASPECT_LABELS.get(aspect) ?? String(aspect);
}

/**
 * A crop step between picking an image and uploading it.
 *
 * Deliberately has no `open` prop: a <dialog> stays in the DOM when closed, so
 * an open flag would leave react-easy-crop mounted against a stale file
 * between uploads. Callers mount this only while there is a file to crop.
 */
export function ImageCropper({
  file,
  aspect,
  aspectOptions = [],
  maxOutputPixels = DEFAULT_MAX_OUTPUT_PIXELS,
  maxOutputBytes = DEFAULT_MAX_OUTPUT_BYTES,
  busy = false,
  onCancel,
  onCropped,
  onUseOriginal,
}: ImageCropperProps) {
  const baseId = useId();
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [crop, setCrop] = useState<Point>({ x: 0, y: 0 });
  const [zoom, setZoom] = useState(MIN_ZOOM);
  const [rotation, setRotation] = useState(0);
  const [croppedArea, setCroppedArea] = useState<Area | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [undecodable, setUndecodable] = useState(false);
  const [cropping, setCropping] = useState(false);
  const [activeAspect, setActiveAspect] = useState<CropAspect>(
    aspect ?? aspectOptions[0] ?? "free",
  );
  // width / height of the decoded picture, for resolving "free".
  const [naturalAspect, setNaturalAspect] = useState<number | null>(null);

  // The one object URL this component owns. Created *and* revoked inside the
  // same effect on purpose: creating it outside (a useMemo, a lazy useState)
  // and only revoking in the cleanup is not StrictMode-safe — React
  // double-invokes the effect on mount, so the cleanup revokes a URL the
  // re-run then has no way to re-create, and the cropper renders a blank
  // stage against a dead blob for the rest of its life. Pairing them here
  // means the second run simply mints a fresh one. That costs the one render
  // before the URL exists, which the null guard below covers.
  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setImageUrl(objectUrl);
    setUndecodable(false);

    // react-easy-crop has an onMediaLoaded but no onError, so a file the
    // browser can't decode (truncated, or an extension that lies about its
    // contents — `accept` only filters by name) would otherwise leave the
    // stage blank with Apply stuck and nothing said about why.
    const probe = new Image();
    probe.onerror = () => setUndecodable(true);
    probe.onload = () => {
      if (probe.naturalWidth > 0 && probe.naturalHeight > 0) {
        setNaturalAspect(probe.naturalWidth / probe.naturalHeight);
      }
    };
    probe.src = objectUrl;

    return () => {
      probe.onerror = null;
      probe.onload = null;
      URL.revokeObjectURL(objectUrl);
    };
  }, [file]);

  const onCropComplete = useCallback((_area: Area, areaPixels: Area) => {
    setCroppedArea(areaPixels);
  }, []);

  const showsAspectPicker = aspectOptions.length > 1;
  // Animation is the only thing a GIF has that a canvas can't reproduce, so
  // say so up front rather than after the fact.
  const warnsAboutGif = file.type === "image/gif";

  const options = useMemo(
    () =>
      aspectOptions.map((option) => ({
        value: String(option),
        label: aspectLabel(option),
        aspect: option,
      })),
    [aspectOptions],
  );

  // Each Apply is one attempt; cancelling (Escape or the backdrop, which the
  // disabled buttons don't cover) or unmounting retires the attempt in
  // flight. Without this the encode kept running after a Cancel and its
  // result still reached onCropped — the caller's upload — so the image the
  // user had just backed out of got saved anyway.
  const attemptRef = useRef(0);
  useEffect(
    () => () => {
      attemptRef.current += 1;
    },
    [],
  );

  function handleCancel() {
    attemptRef.current += 1;
    setCropping(false);
    onCancel();
  }

  async function handleApply() {
    if (!croppedArea) {
      return;
    }

    attemptRef.current += 1;
    const attempt = attemptRef.current;
    setError(null);
    setCropping(true);

    try {
      const cropped = await cropImageToFile({
        file,
        crop: croppedArea,
        rotation,
        maxPixels: maxOutputPixels,
        maxBytes: maxOutputBytes,
      });
      if (attempt !== attemptRef.current) {
        return;
      }
      onCropped(cropped);
    } catch (cause) {
      if (attempt !== attemptRef.current) {
        return;
      }
      setError(
        cause instanceof CropEncodeError
          ? cause.message
          : "Couldn't crop that image.",
      );
    } finally {
      if (attempt === attemptRef.current) {
        setCropping(false);
      }
    }
  }

  const disabled = busy || cropping;

  // A quarter turn swaps the picture's sides, so "the image's own shape"
  // swaps with it.
  const quarterTurned = Math.abs(rotation % 180) === 90;
  const resolvedAspect =
    activeAspect === "free"
      ? naturalAspect === null
        ? 1
        : quarterTurned
          ? 1 / naturalAspect
          : naturalAspect
      : activeAspect;

  return (
    <Modal
      open
      onClose={handleCancel}
      className={styles.modal}
      labelledBy={`${baseId}-title`}
    >
      <h2 className={styles.title} id={`${baseId}-title`}>
        Crop image
      </h2>
      <div
        className={cx(
          styles.stage,
          activeAspect === "free" && styles.stageFree,
        )}
        role="group"
        aria-label="Crop area"
      >
        {imageUrl ? (
          // No fallback: the stage is already a sized, neutral box, so the
          // brief gap before the chunk lands reads as the image loading
          // rather than as a flash of spinner.
          <Suspense fallback={null}>
            <Cropper
              image={imageUrl}
              crop={crop}
              zoom={zoom}
              rotation={rotation}
              aspect={resolvedAspect}
              minZoom={MIN_ZOOM}
              maxZoom={MAX_ZOOM}
              onCropChange={setCrop}
              onZoomChange={setZoom}
              onCropComplete={onCropComplete}
              onMediaLoaded={({ naturalWidth, naturalHeight }) => {
                if (naturalWidth > 0 && naturalHeight > 0) {
                  setNaturalAspect(naturalWidth / naturalHeight);
                }
              }}
            />
          </Suspense>
        ) : null}
      </div>

      <div className={styles.controls}>
        {/* The drag surface is pointer-only, so this range is the keyboard
            path to zooming, not a convenience duplicate of it. */}
        <label className={styles.zoom} htmlFor={`${baseId}-zoom`}>
          <span className={styles.controlLabel}>Zoom</span>
          <input
            id={`${baseId}-zoom`}
            className={styles.zoomRange}
            type="range"
            min={MIN_ZOOM}
            max={MAX_ZOOM}
            step={ZOOM_STEP}
            value={zoom}
            disabled={disabled}
            onChange={(event) => setZoom(Number(event.target.value))}
          />
        </label>

        {showsAspectPicker ? (
          <label className={styles.aspect} htmlFor={`${baseId}-aspect`}>
            <span className={styles.controlLabel}>Shape</span>
            <Select
              id={`${baseId}-aspect`}
              value={String(activeAspect)}
              disabled={disabled}
              onChange={(event) => {
                const next = options.find(
                  (option) => option.value === event.target.value,
                );
                if (next) {
                  setActiveAspect(next.aspect);
                }
              }}
            >
              {options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
          </label>
        ) : null}

        <IconButton
          icon={RotateCw}
          label="Rotate 90°"
          disabled={disabled}
          onClick={() =>
            setRotation((current) => (current + QUARTER_TURN) % 360)
          }
        />
      </div>

      {warnsAboutGif && !undecodable ? (
        <p className={styles.notice}>
          Cropping a GIF saves a still image. Use the original to keep the
          animation.
        </p>
      ) : null}

      <FormError>
        {undecodable
          ? "This browser couldn't read that image, so it can't be cropped."
          : error}
      </FormError>

      <FormActions className={styles.actions}>
        <Button variant="text" disabled={disabled} onClick={handleCancel}>
          Cancel
        </Button>
        {/* Left enabled even when this browser can't decode the file: the
            server's own format check is the authority, and refusing the
            upload here would block a valid-but-unrenderable image outright.
            Only the crop, which genuinely needs a decode, is ruled out. */}
        <Button
          variant="secondary"
          disabled={disabled}
          onClick={() => onUseOriginal(file)}
        >
          Use original
        </Button>
        <Button
          disabled={disabled || undecodable || !croppedArea}
          onClick={handleApply}
        >
          {cropping ? "Cropping…" : "Apply"}
        </Button>
      </FormActions>
    </Modal>
  );
}
