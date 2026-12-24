import type { LatLngBoundsExpression } from "leaflet";

import type { MapImageOverlay } from "./MapCanvas";

// Geometry of a custom map image (CRS.Simple: plain pixel space). Kept out of
// MapCanvas so that file exports only components (react-refresh), and so the
// zoom range can be tested without a live map.

// A legacy image row can carry a url without usable dimensions; treat those
// as a square so the map still has an area to fit rather than a zero-size
// box with an unbounded zoom.
const FALLBACK_IMAGE_SIDE = 1_000;

export function imageSize(image: MapImageOverlay): {
  width: number;
  height: number;
} {
  const usable = (value: number | null | undefined) =>
    typeof value === "number" && Number.isFinite(value) && value > 0;
  return {
    width: usable(image.width) ? image.width : FALLBACK_IMAGE_SIDE,
    height: usable(image.height) ? image.height : FALLBACK_IMAGE_SIDE,
  };
}

export function boundsFor(image: MapImageOverlay): LatLngBoundsExpression {
  const { width, height } = imageSize(image);
  return [
    [0, 0],
    [height, width],
  ];
}

// How far an image map may zoom. Under CRS.Simple Leaflet's floor is zoom 0
// (1:1) unless told otherwise, so a 4000px map in an 800px window could never
// be zoomed out to see whole; the floor here leaves room to see the whole
// image in a window a few times smaller than it. The ceiling stops at 16x,
// past which a raster image is only blur.
export function imageZoomRange(image: MapImageOverlay): {
  minZoom: number;
  maxZoom: number;
} {
  const { width, height } = imageSize(image);
  const longest = Math.max(width, height);
  const minZoom = -Math.ceil(Math.log2(Math.max(1, longest / 200)));
  return { minZoom: Math.min(0, minZoom), maxZoom: 4 };
}

// Lets the image be panned a little past its edges (half its size) but not
// lost entirely off-screen.
export function paddedBoundsFor(
  image: MapImageOverlay,
): LatLngBoundsExpression {
  const { width, height } = imageSize(image);
  return [
    [-height / 2, -width / 2],
    [height * 1.5, width * 1.5],
  ];
}
