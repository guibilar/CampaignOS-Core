// Placement for a menu opened at a pointer position inside a clipping
// container (the desk's right-click menu).

const EDGE_MARGIN_PX = 4;

/**
 * Where a menu of `size` opened at `point` should start along one axis of a
 * container `available` long: at the point when it fits, flipped to end at
 * the point when it doesn't, and never past either edge.
 */
export function placeOnAxis(
  point: number,
  size: number,
  available: number,
): number {
  if (size <= 0 || available <= 0) {
    return point;
  }
  const start =
    point + size > available - EDGE_MARGIN_PX ? point - size : point;
  const max = Math.max(EDGE_MARGIN_PX, available - size - EDGE_MARGIN_PX);
  return Math.min(Math.max(start, EDGE_MARGIN_PX), max);
}
