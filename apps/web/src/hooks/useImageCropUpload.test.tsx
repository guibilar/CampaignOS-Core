import { describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

import { useImageCropUpload } from "./useImageCropUpload";
import { MAX_IMAGE_UPLOAD_BYTES } from "../lib/imageUploads";

function imageFile(size = 1024, name = "portrait.png") {
  const file = new File(["bytes"], name, { type: "image/png" });
  Object.defineProperty(file, "size", { value: size });
  return file;
}

function setup(onUpload = vi.fn()) {
  const view = renderHook(() =>
    useImageCropUpload({ aspect: 1, aspectOptions: [1, "free"], onUpload }),
  );
  return { ...view, onUpload };
}

describe("useImageCropUpload", () => {
  it("opens the editor for a file within the size cap", () => {
    const { result } = setup();

    expect(result.current.cropperProps).toBeNull();

    const file = imageFile();
    act(() => result.current.pickFile(file));

    expect(result.current.cropperProps).toMatchObject({
      file,
      aspect: 1,
      aspectOptions: [1, "free"],
    });
    expect(result.current.error).toBeNull();
  });

  // The cropper re-encodes under the cap, so an oversize source is exactly
  // what it is for — a 10MB phone photo crops down to an uploadable file.
  it("opens the editor for an oversize file too, capping the cropped output", () => {
    const { result, onUpload } = setup();

    act(() => result.current.pickFile(imageFile(MAX_IMAGE_UPLOAD_BYTES + 1)));

    expect(result.current.cropperProps).toMatchObject({
      maxOutputBytes: MAX_IMAGE_UPLOAD_BYTES,
    });
    expect(result.current.error).toBeNull();
    expect(onUpload).not.toHaveBeenCalled();
  });

  it("refuses Use original for an oversize file, without uploading", () => {
    const { result, onUpload } = setup();
    const file = imageFile(MAX_IMAGE_UPLOAD_BYTES + 1);

    act(() => result.current.pickFile(file));
    act(() => result.current.cropperProps!.onUseOriginal(file));

    expect(result.current.cropperProps).toBeNull();
    expect(result.current.error).toBe(
      "File size exceeds the maximum limit of 5MB.",
    );
    expect(onUpload).not.toHaveBeenCalled();
  });

  it("clears a previous rejection when another file is picked", () => {
    const { result } = setup();
    const file = imageFile(MAX_IMAGE_UPLOAD_BYTES + 1);

    act(() => result.current.pickFile(file));
    act(() => result.current.cropperProps!.onUseOriginal(file));
    act(() => result.current.pickFile(imageFile()));

    expect(result.current.error).toBeNull();
    expect(result.current.cropperProps).not.toBeNull();
  });

  it("uploads the cropped file and closes the editor", () => {
    const { result, onUpload } = setup();
    act(() => result.current.pickFile(imageFile()));

    const cropped = imageFile(512, "cropped.png");
    act(() => result.current.cropperProps!.onCropped(cropped));

    expect(onUpload).toHaveBeenCalledWith(cropped);
    expect(result.current.cropperProps).toBeNull();
  });

  it("uploads the untouched file from Use original", () => {
    const { result, onUpload } = setup();
    const file = imageFile();
    act(() => result.current.pickFile(file));

    act(() => result.current.cropperProps!.onUseOriginal(file));

    expect(onUpload).toHaveBeenCalledWith(file);
    expect(result.current.cropperProps).toBeNull();
  });

  it("uploads nothing when the editor is cancelled", () => {
    const { result, onUpload } = setup();
    act(() => result.current.pickFile(imageFile()));

    act(() => result.current.cropperProps!.onCancel());

    expect(result.current.cropperProps).toBeNull();
    expect(onUpload).not.toHaveBeenCalled();
  });

  it("surfaces a rejected upload rather than letting it go unhandled", async () => {
    const onUpload = vi.fn().mockRejectedValue(new Error("network"));
    const { result } = setup(onUpload);
    act(() => result.current.pickFile(imageFile()));

    act(() => result.current.cropperProps!.onCropped(imageFile()));

    await waitFor(() =>
      expect(result.current.error).toBe("Couldn't upload that image."),
    );
  });
});
