// The whole canvas side of ImageCropper, kept out of the component so it can
// be unit-tested without rendering anything. Everything here is deliberately
// framework-free: in, a File plus the crop rectangle react-easy-crop reported;
// out, a new File the existing upload mutations can take unchanged.

export interface CropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CropImageOptions {
  file: File;
  /** react-easy-crop's `croppedAreaPixels`, in source-image pixels. */
  crop: CropRect;
  /** Degrees clockwise, in multiples of 90. */
  rotation?: number;
  /** Cap on the longest edge of the output, before any size-driven downscale. */
  maxPixels?: number;
  /** Hard ceiling the result must fit under — mirrors the server's MAX_BYTES. */
  maxBytes?: number;
}

export const DEFAULT_MAX_OUTPUT_PIXELS = 2048;
export const DEFAULT_MAX_OUTPUT_BYTES = 5 * 1024 * 1024;

/**
 * Thrown when no combination of quality and scale gets the crop under
 * `maxBytes`. Typed so the modal can say something specific instead of
 * letting the server bounce the upload with a generic message.
 */
export class CropEncodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CropEncodeError";
  }
}

/**
 * What each accepted upload type re-encodes to.
 *
 * The server re-sniffs the bytes it receives and rejects anything whose real
 * format disagrees with the declared Content-Type (LocalImageStore's
 * assertContentMatchesType), so the output type has to be one a canvas can
 * actually produce. GIF isn't — hence the re-encode to PNG, and hence the
 * "Use original" action in the cropper for anyone who needs the animation.
 */
const OUTPUT_TYPE_BY_SOURCE_TYPE: Record<string, string> = {
  "image/jpeg": "image/jpeg",
  "image/png": "image/png",
  "image/webp": "image/webp",
  "image/gif": "image/png",
};

// Matches the server's own EXTENSION_BY_TYPE so the name we hand back lines up
// with the extension the file is ultimately stored under.
const EXTENSION_BY_OUTPUT_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

const FALLBACK_OUTPUT_TYPE = "image/png";

// The server's own cap (LocalImageStore rejects a longer name outright).
const MAX_FILE_NAME_LENGTH = 255;

interface EncodeAttempt {
  /** Multiplier on the output dimensions. */
  scale: number;
  type: string;
  quality?: number;
}

/**
 * Ordered fallbacks, tried until one lands under `maxBytes`.
 *
 * PNG has no quality knob, so the only lever is resolution — halving comes
 * before giving up its transparency, and dropping to JPEG is the last resort
 * rather than the first (a transparent PNG re-encoded as JPEG gains a black
 * background, which is a worse outcome than a smaller PNG).
 */
function encodeAttempts(outputType: string): EncodeAttempt[] {
  if (outputType === "image/png") {
    return [
      { scale: 1, type: "image/png" },
      { scale: 0.5, type: "image/png" },
      { scale: 0.5, type: "image/jpeg", quality: 0.82 },
    ];
  }

  const attempts: EncodeAttempt[] = [
    { scale: 1, type: outputType, quality: 0.92 },
    { scale: 1, type: outputType, quality: 0.8 },
    { scale: 0.5, type: outputType, quality: 0.8 },
  ];
  // A browser that can't encode WebP hands back PNG for every rung above —
  // the quality knob then does nothing — so a large WebP crop ran out of
  // attempts where JPEG would have fit. Same last resort the PNG ladder has.
  if (outputType === "image/webp") {
    attempts.push({ scale: 0.5, type: "image/jpeg", quality: 0.82 });
  }
  return attempts;
}

type DecodedImage = ImageBitmap | HTMLImageElement;

/**
 * Decodes the picked file to something drawable.
 *
 * createImageBitmap is preferred for `imageOrientation: "from-image"`: an
 * <img> is auto-oriented from EXIF by the browser, but drawImage of a bitmap
 * is not, so without this a photo taken in portrait would crop sideways. The
 * <img> path is the fallback for anywhere createImageBitmap isn't available.
 */
async function decodeImage(file: File): Promise<DecodedImage> {
  if (typeof createImageBitmap === "function") {
    try {
      return await createImageBitmap(file, { imageOrientation: "from-image" });
    } catch {
      // Older Safari rejects the options bag (and some engines reject a
      // format createImageBitmap can't decode while <img> can). The <img>
      // path below is auto-oriented by the browser, so nothing is lost.
    }
  }

  const url = URL.createObjectURL(file);

  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () =>
        reject(new CropEncodeError("That image couldn't be read."));
      image.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

function releaseImage(image: DecodedImage): void {
  if ("close" in image && typeof image.close === "function") {
    image.close();
  }
}

function createCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas;
}

function context2d(canvas: HTMLCanvasElement): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d");

  if (!ctx) {
    throw new CropEncodeError("This browser can't render the cropped image.");
  }

  return ctx;
}

/**
 * Rotates the whole image onto its own canvas first, so the crop rectangle can
 * then be read straight off it.
 *
 * react-easy-crop reports `croppedAreaPixels` in the coordinate space of the
 * *rotated* image, not the source — so cropping first and rotating after gets
 * a different region. This is the order the library's own docs use.
 */
/**
 * Largest intermediate canvas the rotation step will allocate. iOS Safari
 * refuses (blank output, or an error) past roughly 16.7 megapixels, which a
 * modern phone photo exceeds on its own; beyond this the rotated copy is
 * drawn downscaled, and the crop rectangle is scaled to match.
 */
export const MAX_ROTATION_CANVAS_PIXELS = 16_000_000;

function rotateToCanvas(
  image: DecodedImage,
  rotation: number,
): { canvas: HTMLCanvasElement; scale: number } {
  const radians = (rotation * Math.PI) / 180;
  const cos = Math.abs(Math.cos(radians));
  const sin = Math.abs(Math.sin(radians));
  const width = image.width * cos + image.height * sin;
  const height = image.width * sin + image.height * cos;
  const scale = Math.min(
    1,
    Math.sqrt(MAX_ROTATION_CANVAS_PIXELS / Math.max(1, width * height)),
  );

  const canvas = createCanvas(width * scale, height * scale);
  const ctx = context2d(canvas);

  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate(radians);
  ctx.scale(scale, scale);
  ctx.drawImage(image, -image.width / 2, -image.height / 2);

  return { canvas, scale };
}

/**
 * Whether the cropped region has any non-opaque pixel, sampled at a small
 * size. Decides whether the size ladder may fall back to JPEG, which has no
 * alpha channel and turns transparency black. Unknown (no getImageData, or a
 * canvas the browser won't read back) counts as opaque — the old behaviour.
 */
/** Alpha below this counts as see-through; above it is anti-aliasing noise. */
const TRANSPARENT_BELOW_ALPHA = 250;

function cropHasTransparency(
  source: CanvasImageSource,
  crop: CropRect,
): boolean {
  const SAMPLE = 128;
  const scale = Math.min(1, SAMPLE / Math.max(crop.width, crop.height));
  const canvas = createCanvas(crop.width * scale, crop.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx || typeof ctx.getImageData !== "function") {
    return false;
  }
  try {
    ctx.drawImage(
      source,
      crop.x,
      crop.y,
      crop.width,
      crop.height,
      0,
      0,
      canvas.width,
      canvas.height,
    );
    const { width, height } = canvas;
    const { data } = ctx.getImageData(0, 0, width, height);
    // The outermost ring of the sample is skipped and near-opaque alpha is
    // tolerated: a rotation canvas that was downscaled leaves anti-aliased,
    // slightly translucent pixels along an opaque image's own edge, and
    // reading those as "transparent" kept an opaque photo on the PNG rungs
    // of the ladder instead of letting JPEG shrink it.
    const skipEdges = width > 2 && height > 2;
    for (let pixel = 0; pixel * 4 + 3 < data.length; pixel += 1) {
      if (skipEdges) {
        const x = pixel % width;
        const y = Math.floor(pixel / width);
        if (x === 0 || y === 0 || x === width - 1 || y === height - 1) {
          continue;
        }
      }
      if (data[pixel * 4 + 3]! < TRANSPARENT_BELOW_ALPHA) {
        return true;
      }
    }
  } catch {
    return false;
  }
  return false;
}

function toBlob(
  canvas: HTMLCanvasElement,
  type: string,
  quality?: number,
): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

/** Swaps the extension for the one matching `type`, respecting the name cap. */
export function renameForType(name: string, type: string): string {
  const extension = EXTENSION_BY_OUTPUT_TYPE[type] ?? "png";
  const base = name.replace(/\.[^./\\]+$/, "") || "image";
  const available = MAX_FILE_NAME_LENGTH - extension.length - 1;

  return `${base.slice(0, available)}.${extension}`;
}

/** The type a cropped file will come back as, for messaging before the crop. */
export function outputTypeFor(sourceType: string): string {
  return OUTPUT_TYPE_BY_SOURCE_TYPE[sourceType] ?? FALLBACK_OUTPUT_TYPE;
}

export async function cropImageToFile({
  file,
  crop,
  rotation = 0,
  maxPixels = DEFAULT_MAX_OUTPUT_PIXELS,
  maxBytes = DEFAULT_MAX_OUTPUT_BYTES,
}: CropImageOptions): Promise<File> {
  const image = await decodeImage(file);

  try {
    // Only pay for the intermediate full-size canvas when there is a rotation
    // to bake in; unrotated crops draw straight from the decoded image.
    const rotated =
      rotation % 360 === 0 ? null : rotateToCanvas(image, rotation);
    const source = rotated?.canvas ?? image;
    // A downscaled rotation canvas holds the image at `scale`, so the crop
    // rectangle (reported in full-size rotated pixels) shrinks with it.
    const sourceScale = rotated?.scale ?? 1;
    const sourceCrop: CropRect = {
      x: crop.x * sourceScale,
      y: crop.y * sourceScale,
      width: crop.width * sourceScale,
      height: crop.height * sourceScale,
    };
    const outputType = outputTypeFor(file.type);

    // Cap the longest edge first, so a 12MP source doesn't produce a 12MP
    // output for a 160px portrait slot.
    const cap = Math.min(1, maxPixels / Math.max(crop.width, crop.height));

    let transparency: boolean | null = null;
    const attempts = encodeAttempts(outputType).flatMap(
      (attempt): EncodeAttempt[] => {
        if (attempt.type !== "image/jpeg" || outputType === "image/jpeg") {
          return [attempt];
        }
        // The JPEG last resort would black out a transparent crop; keep
        // shrinking the alpha-capable format instead.
        transparency ??= cropHasTransparency(source, sourceCrop);
        return transparency
          ? [
              { scale: 0.35, type: "image/png" },
              { scale: 0.25, type: "image/png" },
            ]
          : [attempt];
      },
    );

    for (const attempt of attempts) {
      const scale = cap * attempt.scale;
      const canvas = createCanvas(crop.width * scale, crop.height * scale);

      context2d(canvas).drawImage(
        source,
        sourceCrop.x,
        sourceCrop.y,
        sourceCrop.width,
        sourceCrop.height,
        0,
        0,
        canvas.width,
        canvas.height,
      );

      const blob = await toBlob(canvas, attempt.type, attempt.quality);

      // A browser that can't encode the requested format hands back null (or,
      // per spec, a PNG). Either way the declared type would no longer match
      // the bytes, which is exactly what the server rejects — so trust the
      // blob's own type over the one we asked for.
      if (!blob) {
        continue;
      }

      if (blob.size <= maxBytes) {
        const type = blob.type || attempt.type;
        return new File([blob], renameForType(file.name, type), { type });
      }
    }

    throw new CropEncodeError(
      `The cropped image is still larger than ${formatMegabytes(maxBytes)}. Try a smaller selection.`,
    );
  } finally {
    releaseImage(image);
  }
}

/** "5MB", "2.5MB", "500KB" — the cap as a person would say it. */
function formatMegabytes(bytes: number): string {
  const megabytes = bytes / (1024 * 1024);
  if (megabytes < 1) {
    return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  }
  const rounded = Math.round(megabytes * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded.toFixed(0) : rounded}MB`;
}
