import { useCallback, useMemo, useState } from "react";
import type { CropAspect, ImageCropperProps } from "@campaignos/ui";

import {
  MAX_IMAGE_UPLOAD_BYTES,
  OVERSIZE_IMAGE_MESSAGE,
} from "../lib/imageUploads";

export interface UseImageCropUploadOptions {
  /** The shape the editor opens on. */
  aspect: CropAspect;
  /** Offered in the editor's shape picker; one entry locks it. */
  aspectOptions?: CropAspect[];
  /** The call site's existing upload — usually its urql mutation call. */
  onUpload: (file: File) => void | Promise<void>;
}

export interface ImageCropUpload {
  /** Pass as `onFileSelected` to useFilePicker/FilePickerButton. */
  pickFile: (file: File) => void;
  /** Spread into <ImageCropper> while non-null; render nothing otherwise. */
  cropperProps: ImageCropperProps | null;
  /** Client-side rejection (oversize file, failed upload). */
  error: string | null;
}

/**
 * The crop-then-upload flow shared by the avatar, entity portrait and desktop
 * background pickers.
 *
 * Without this each of the three would repeat the same pending-file state,
 * modal open/close and size check. The hook owns the file between "picked"
 * and "uploaded"; the call site keeps owning the mutation, so its existing
 * fetching/error handling is untouched.
 *
 * The editor closes as soon as an image is on its way, rather than staying up
 * behind a spinner — from there the call site's own "Uploading…" state is
 * already the thing on screen.
 */
export function useImageCropUpload({
  aspect,
  aspectOptions,
  onUpload,
}: UseImageCropUploadOptions): ImageCropUpload {
  const [pendingFile, setPendingFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pickFile = useCallback((file: File) => {
    setError(null);
    // No size check here: the cropper re-encodes under the upload cap (its
    // quality/resolution ladder, maxOutputBytes below), so a 10MB phone photo
    // is exactly the file this flow exists to make uploadable. Only "Use
    // original" sends the source as-is, and that path checks.
    setPendingFile(file);
  }, []);

  const upload = useCallback(
    (file: File) => {
      setPendingFile(null);
      Promise.resolve(onUpload(file)).catch(() => {
        setError("Couldn't upload that image.");
      });
    },
    [onUpload],
  );

  const uploadOriginal = useCallback(
    (file: File) => {
      if (file.size > MAX_IMAGE_UPLOAD_BYTES) {
        setPendingFile(null);
        setError(OVERSIZE_IMAGE_MESSAGE);
        return;
      }
      upload(file);
    },
    [upload],
  );

  const cropperProps = useMemo<ImageCropperProps | null>(
    () =>
      pendingFile
        ? {
            file: pendingFile,
            aspect,
            aspectOptions,
            maxOutputBytes: MAX_IMAGE_UPLOAD_BYTES,
            onCancel: () => setPendingFile(null),
            onCropped: upload,
            onUseOriginal: uploadOriginal,
          }
        : null,
    [pendingFile, aspect, aspectOptions, upload, uploadOriginal],
  );

  return { pickFile, cropperProps, error };
}
