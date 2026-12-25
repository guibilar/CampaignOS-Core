/**
 * An image's size as browsers draw it. They honour EXIF orientation: a phone
 * photo stored as 4032x3024 with orientation 6 or 8 renders as 3024x4032.
 * Orientations 5-8 are the quarter turns.
 */
export function drawnImageDimensions(stored: {
  width: number;
  height: number;
  orientation?: number;
}): { width: number; height: number } {
  const { width, height, orientation } = stored;
  const quarterTurned =
    orientation !== undefined && orientation >= 5 && orientation <= 8;

  return quarterTurned ? { width: height, height: width } : { width, height };
}
