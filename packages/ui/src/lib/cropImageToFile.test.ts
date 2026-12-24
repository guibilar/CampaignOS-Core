import { afterEach, describe, expect, it, vi } from "vitest";

import {
  CropEncodeError,
  MAX_ROTATION_CANVAS_PIXELS,
  cropImageToFile,
  outputTypeFor,
  renameForType,
} from "./cropImageToFile";

const CROP = { x: 10, y: 20, width: 400, height: 400 };

function sourceFile(name: string, type: string): File {
  return new File(["source-bytes"], name, { type });
}

/**
 * Stands in for the ImageBitmap createImageBitmap would return — jsdom decodes
 * nothing, and the helper only ever reads width/height off it before handing
 * it to the (stubbed) drawImage.
 */
function stubDecode(width = 1200, height = 900) {
  const close = vi.fn();
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn().mockResolvedValue({ width, height, close }),
  );
  return { close };
}

/**
 * Replaces the setupTests toBlob stub with one that answers a scripted list of
 * sizes, so the fallback ladder can be driven without real encoding. Returns
 * the spy so a test can assert which (type, quality) pairs were attempted.
 */
function stubToBlob(sizes: number[]) {
  let call = 0;
  const spy = vi
    .spyOn(HTMLCanvasElement.prototype, "toBlob")
    .mockImplementation(function toBlob(callback, type) {
      const size = sizes[Math.min(call, sizes.length - 1)] ?? 1;
      call += 1;
      callback(new Blob([new Uint8Array(size)], { type: type ?? "image/png" }));
    } as typeof HTMLCanvasElement.prototype.toBlob);
  return spy;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("outputTypeFor", () => {
  it("keeps every canvas-encodable type as-is", () => {
    expect(outputTypeFor("image/jpeg")).toBe("image/jpeg");
    expect(outputTypeFor("image/png")).toBe("image/png");
    expect(outputTypeFor("image/webp")).toBe("image/webp");
  });

  it("re-encodes GIF as PNG, since a canvas can't produce GIF", () => {
    expect(outputTypeFor("image/gif")).toBe("image/png");
  });

  it("falls back to PNG for anything unrecognised", () => {
    expect(outputTypeFor("image/avif")).toBe("image/png");
  });
});

describe("renameForType", () => {
  it("swaps the extension to match the encoded type", () => {
    expect(renameForType("portrait.gif", "image/png")).toBe("portrait.png");
    expect(renameForType("photo.png", "image/jpeg")).toBe("photo.jpg");
  });

  it("adds an extension when the original had none", () => {
    expect(renameForType("portrait", "image/webp")).toBe("portrait.webp");
  });

  // LocalImageStore rejects a name over 255 characters outright, so a long
  // original must be truncated here rather than bounced by the server.
  it("truncates to the server's 255-character name cap", () => {
    const name = `${"a".repeat(400)}.png`;
    const renamed = renameForType(name, "image/jpeg");

    expect(renamed.length).toBe(255);
    expect(renamed.endsWith(".jpg")).toBe(true);
  });
});

describe("cropImageToFile", () => {
  it("returns a file of the source's own type when it is encodable", async () => {
    stubDecode();
    stubToBlob([1024]);

    const result = await cropImageToFile({
      file: sourceFile("photo.jpg", "image/jpeg"),
      crop: CROP,
    });

    expect(result.type).toBe("image/jpeg");
    expect(result.name).toBe("photo.jpg");
  });

  it("re-encodes a GIF to PNG and renames it to match", async () => {
    stubDecode();
    stubToBlob([1024]);

    const result = await cropImageToFile({
      file: sourceFile("banner.gif", "image/gif"),
      crop: CROP,
    });

    expect(result.type).toBe("image/png");
    expect(result.name).toBe("banner.png");
  });

  it("caps the longest output edge at maxPixels", async () => {
    stubDecode();
    stubToBlob([1024]);
    const created: Array<{ width: number; height: number }> = [];
    const realCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      const element = realCreateElement(tag);
      if (tag === "canvas") {
        created.push(element as HTMLCanvasElement);
      }
      return element;
    });

    await cropImageToFile({
      file: sourceFile("photo.jpg", "image/jpeg"),
      crop: { x: 0, y: 0, width: 4000, height: 2000 },
      maxPixels: 1000,
    });

    expect(created.at(-1)).toMatchObject({ width: 1000, height: 500 });
  });

  it("does not upscale a crop smaller than maxPixels", async () => {
    stubDecode();
    stubToBlob([1024]);
    const created: HTMLCanvasElement[] = [];
    const realCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      const element = realCreateElement(tag);
      if (tag === "canvas") {
        created.push(element as HTMLCanvasElement);
      }
      return element;
    });

    await cropImageToFile({
      file: sourceFile("photo.jpg", "image/jpeg"),
      crop: { x: 0, y: 0, width: 300, height: 200 },
      maxPixels: 2048,
    });

    expect(created.at(-1)).toMatchObject({ width: 300, height: 200 });
  });

  it("drops the quality when the first encode overshoots maxBytes", async () => {
    stubDecode();
    const toBlob = stubToBlob([2000, 100]);

    const result = await cropImageToFile({
      file: sourceFile("photo.jpg", "image/jpeg"),
      crop: CROP,
      maxBytes: 1000,
    });

    expect(result.size).toBe(100);
    expect(toBlob.mock.calls.map((call) => call[2])).toEqual([0.92, 0.8]);
  });

  // A PNG has no quality knob, so halving the resolution has to come before
  // giving up its transparency to JPEG.
  it("halves a PNG before falling back to JPEG", async () => {
    stubDecode();
    const toBlob = stubToBlob([2000, 100]);

    const result = await cropImageToFile({
      file: sourceFile("logo.png", "image/png"),
      crop: CROP,
      maxBytes: 1000,
    });

    expect(result.type).toBe("image/png");
    expect(toBlob.mock.calls.map((call) => call[1])).toEqual([
      "image/png",
      "image/png",
    ]);
  });

  it("falls back to JPEG for a PNG that is still too large when halved", async () => {
    stubDecode();
    stubToBlob([2000, 2000, 100]);

    const result = await cropImageToFile({
      file: sourceFile("logo.png", "image/png"),
      crop: CROP,
      maxBytes: 1000,
    });

    expect(result.type).toBe("image/jpeg");
    expect(result.name).toBe("logo.jpg");
  });

  it("falls back to JPEG for a WebP crop that no WebP rung fits", async () => {
    stubDecode();
    // Three WebP rungs too large (as a browser without a WebP encoder would
    // produce, PNG each time), then JPEG fits.
    stubToBlob([2000, 2000, 2000, 100]);

    const result = await cropImageToFile({
      file: sourceFile("scene.webp", "image/webp"),
      crop: CROP,
      maxBytes: 1000,
    });

    expect(result.type).toBe("image/jpeg");
    expect(result.name).toBe("scene.jpg");
  });

  it("throws a typed error when nothing fits under maxBytes", async () => {
    stubDecode();
    stubToBlob([9000]);

    await expect(
      cropImageToFile({
        file: sourceFile("photo.jpg", "image/jpeg"),
        crop: CROP,
        maxBytes: 1000,
      }),
    ).rejects.toBeInstanceOf(CropEncodeError);
  });

  it("skips an attempt the browser couldn't encode at all", async () => {
    stubDecode();
    let call = 0;
    vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(
      function toBlob(callback, type) {
        call += 1;
        callback(call === 1 ? null : new Blob(["ok"], { type: type ?? "" }));
      } as typeof HTMLCanvasElement.prototype.toBlob,
    );

    const result = await cropImageToFile({
      file: sourceFile("photo.webp", "image/webp"),
      crop: CROP,
    });

    expect(result.type).toBe("image/webp");
  });

  // A rotated crop is read off a rotated copy of the whole image, so the
  // intermediate canvas has to exist and be the rotated bounding box.
  it("rotates onto an intermediate canvas before cropping", async () => {
    stubDecode(1200, 900);
    stubToBlob([1024]);
    const created: HTMLCanvasElement[] = [];
    const realCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      const element = realCreateElement(tag);
      if (tag === "canvas") {
        created.push(element as HTMLCanvasElement);
      }
      return element;
    });

    await cropImageToFile({
      file: sourceFile("photo.jpg", "image/jpeg"),
      crop: CROP,
      rotation: 90,
    });

    expect(created).toHaveLength(2);
    expect(created[0]).toMatchObject({ width: 900, height: 1200 });
  });

  it("releases the decoded bitmap even when the encode fails", async () => {
    const { close } = stubDecode();
    stubToBlob([9000]);

    await expect(
      cropImageToFile({
        file: sourceFile("photo.jpg", "image/jpeg"),
        crop: CROP,
        maxBytes: 1000,
      }),
    ).rejects.toBeInstanceOf(CropEncodeError);

    expect(close).toHaveBeenCalled();
  });

  it("keeps a transparent PNG as PNG instead of falling back to JPEG", async () => {
    stubDecode();
    const realGetContext = HTMLCanvasElement.prototype.getContext;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      function getContext(this: HTMLCanvasElement, ...args: unknown[]) {
        const ctx = (realGetContext as (...a: unknown[]) => object).apply(
          this,
          args,
        );
        return {
          ...ctx,
          // Opaque everywhere except one interior pixel.
          getImageData: (_x: number, _y: number, w: number, h: number) => {
            const data = new Uint8ClampedArray(w * h * 4).fill(255);
            const centre = Math.floor(h / 2) * w + Math.floor(w / 2);
            data[centre * 4 + 3] = 0;
            return { data };
          },
        };
      } as unknown as typeof HTMLCanvasElement.prototype.getContext,
    );
    const toBlob = stubToBlob([2000, 2000, 100]);

    const result = await cropImageToFile({
      file: sourceFile("logo.png", "image/png"),
      crop: CROP,
      maxBytes: 1000,
    });

    expect(result.type).toBe("image/png");
    expect(toBlob.mock.calls.map((call) => call[1])).not.toContain(
      "image/jpeg",
    );
  });

  it("treats translucent anti-aliasing on the sample's edge as opaque", async () => {
    stubDecode();
    const realGetContext = HTMLCanvasElement.prototype.getContext;
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(
      function getContext(this: HTMLCanvasElement, ...args: unknown[]) {
        const ctx = (realGetContext as (...a: unknown[]) => object).apply(
          this,
          args,
        );
        return {
          ...ctx,
          getImageData: (_x: number, _y: number, w: number, h: number) => {
            const data = new Uint8ClampedArray(w * h * 4).fill(255);
            // A soft first column, and near-opaque noise inside.
            for (let y = 0; y < h; y += 1) {
              data[y * w * 4 + 3] = 120;
            }
            data[(w + 1) * 4 + 3] = 252;
            return { data };
          },
        };
      } as unknown as typeof HTMLCanvasElement.prototype.getContext,
    );
    const toBlob = stubToBlob([2000, 2000, 100]);

    const result = await cropImageToFile({
      file: sourceFile("photo.png", "image/png"),
      crop: CROP,
      maxBytes: 1000,
    });

    expect(result.type).toBe("image/jpeg");
    expect(toBlob.mock.calls.map((call) => call[1])).toContain("image/jpeg");
  });

  it("names the actual cap when nothing fits under it", async () => {
    stubDecode();
    stubToBlob([5000, 5000, 5000, 5000, 5000, 5000, 5000, 5000, 5000]);

    await expect(
      cropImageToFile({
        file: sourceFile("photo.jpg", "image/jpeg"),
        crop: CROP,
        maxBytes: 2 * 1024,
      }),
    ).rejects.toThrow("larger than 2KB");
  });

  it("downscales the rotation canvas for a source past the pixel budget", async () => {
    // 8000 x 6000 = 48MP, three times the budget.
    stubDecode(8000, 6000);
    stubToBlob([1024]);
    const created: HTMLCanvasElement[] = [];
    const realCreateElement = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation((tag: string) => {
      const element = realCreateElement(tag);
      if (tag === "canvas") {
        created.push(element as HTMLCanvasElement);
      }
      return element;
    });

    await cropImageToFile({
      file: sourceFile("photo.jpg", "image/jpeg"),
      crop: { x: 0, y: 0, width: 6000, height: 8000 },
      rotation: 90,
    });

    const rotated = created[0]!;
    expect(rotated.width * rotated.height).toBeLessThanOrEqual(
      MAX_ROTATION_CANVAS_PIXELS * 1.001,
    );
  });

  it("falls back to an <img> decode when createImageBitmap rejects its options", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn().mockRejectedValue(new TypeError("options not supported")),
    );
    const RealImage = globalThis.Image;
    class LoadingImage {
      width = 1200;
      height = 900;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_value: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal("Image", LoadingImage);
    stubToBlob([1024]);

    try {
      const result = await cropImageToFile({
        file: sourceFile("photo.jpg", "image/jpeg"),
        crop: CROP,
      });
      expect(result.type).toBe("image/jpeg");
    } finally {
      vi.stubGlobal("Image", RealImage);
    }
  });
});
