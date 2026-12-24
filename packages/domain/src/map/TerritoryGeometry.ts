// The shapes a territory may hold: a GeoJSON Polygon or MultiPolygon whose
// every ring is a closed run of at least four [x, y] positions. That is
// exactly what the map can draw — Leaflet throws mid-render on anything else
// (a ring one bracket short, an unknown "type"), and a throw there takes the
// whole Maps window down for every member looking at that map.
//
// Pure structure, no GeoJSON library: packages/domain has no dependencies by
// design. Returns a reason the shape is unusable, or null when it is fine, so
// both the aggregate (which throws) and a client form (which shows the
// message) can ask the same question.

const MIN_RING_POSITIONS = 4;

function isPosition(value: unknown): value is number[] {
  return (
    Array.isArray(value) &&
    (value.length === 2 || value.length === 3) &&
    value.every((part) => typeof part === "number" && Number.isFinite(part))
  );
}

function ringProblem(ring: unknown): string | null {
  if (!Array.isArray(ring) || !ring.every(isPosition)) {
    return "every ring must be a list of [x, y] number positions";
  }
  if (ring.length < MIN_RING_POSITIONS) {
    return `every ring needs at least ${MIN_RING_POSITIONS} positions`;
  }
  const first = ring[0] as number[];
  const last = ring[ring.length - 1] as number[];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    return "every ring must end on its first position";
  }
  return null;
}

function polygonProblem(rings: unknown): string | null {
  if (!Array.isArray(rings) || rings.length === 0) {
    return "a polygon needs at least one ring";
  }
  for (const ring of rings) {
    const problem = ringProblem(ring);
    if (problem) {
      return problem;
    }
  }
  return null;
}

export function territoryGeometryProblem(geometry: unknown): string | null {
  if (
    typeof geometry !== "object" ||
    geometry === null ||
    Array.isArray(geometry)
  ) {
    return "it must be a JSON object";
  }
  const { type, coordinates } = geometry as Record<string, unknown>;

  if (type === "Polygon") {
    return polygonProblem(coordinates);
  }
  if (type === "MultiPolygon") {
    if (!Array.isArray(coordinates) || coordinates.length === 0) {
      return "a MultiPolygon needs at least one polygon";
    }
    for (const polygon of coordinates) {
      const problem = polygonProblem(polygon);
      if (problem) {
        return problem;
      }
    }
    return null;
  }
  return 'its "type" must be "Polygon" or "MultiPolygon"';
}

export function isDrawableTerritoryGeometry(geometry: unknown): boolean {
  return territoryGeometryProblem(geometry) === null;
}

// Twice the signed area of triangle (a, b, c): > 0 counter-clockwise, < 0
// clockwise, 0 collinear.
function orientation(a: number[], b: number[], c: number[]): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function onSegment(a: number[], b: number[], p: number[]): boolean {
  return (
    Math.min(a[0], b[0]) <= p[0] &&
    p[0] <= Math.max(a[0], b[0]) &&
    Math.min(a[1], b[1]) <= p[1] &&
    p[1] <= Math.max(a[1], b[1])
  );
}

function segmentsTouch(
  a: number[],
  b: number[],
  c: number[],
  d: number[],
): boolean {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  if (
    ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) &&
    ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))
  ) {
    return true;
  }
  return (
    (o1 === 0 && onSegment(a, b, c)) ||
    (o2 === 0 && onSegment(a, b, d)) ||
    (o3 === 0 && onSegment(c, d, a)) ||
    (o4 === 0 && onSegment(c, d, b))
  );
}

interface Edge {
  a: number[];
  b: number[];
  index: number;
  lo: number; // start of the edge's extent on the sweep axis
  hi: number; // end of it
  crossLo: number; // and on the other axis
  crossHi: number;
}

function edgesOf(ring: number[][], axis: 0 | 1): Edge[] {
  const other = axis === 0 ? 1 : 0;
  const edges: Edge[] = [];
  for (let i = 0; i < ring.length - 1; i += 1) {
    const a = ring[i];
    const b = ring[i + 1];
    edges.push({
      a,
      b,
      index: i,
      lo: Math.min(a[axis], b[axis]),
      hi: Math.max(a[axis], b[axis]),
      crossLo: Math.min(a[other], b[other]),
      crossHi: Math.max(a[other], b[other]),
    });
  }
  return edges;
}

// The axis whose edges overlap each other least, so the sweep below keeps
// the fewest edges "open" at once: a tall thin ring sweeps along y, a wide
// flat one along x.
function sweepAxis(rings: number[][][]): 0 | 1 {
  let spanX = 0;
  let spanY = 0;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length - 1; i += 1) {
      spanX += Math.abs(ring[i + 1][0] - ring[i][0]);
      spanY += Math.abs(ring[i + 1][1] - ring[i][1]);
    }
    for (const position of ring) {
      minX = Math.min(minX, position[0]);
      maxX = Math.max(maxX, position[0]);
      minY = Math.min(minY, position[1]);
      maxY = Math.max(maxY, position[1]);
    }
  }
  const densityX = maxX > minX ? spanX / (maxX - minX) : Infinity;
  const densityY = maxY > minY ? spanY / (maxY - minY) : Infinity;
  return densityY < densityX ? 1 : 0;
}

// Calls `visit` for every pair of edges (one from `left`, one from `right`,
// or two distinct ones from `left` when `right` is omitted) whose bounding
// boxes overlap, and stops at the first pair it returns true for. Two
// segments can only touch when their boxes do, so this skips exactly the
// pairs the exact test would have rejected anyway — the answer is the same
// as comparing every pair, at roughly O(n log n) for the shapes people
// draw. (It is still quadratic for a ring whose every edge spans the whole
// shape on both axes, which no hand-drawn territory is.)
function someOverlappingPair(
  left: Edge[],
  right: Edge[] | null,
  visit: (e: Edge, f: Edge) => boolean,
): boolean {
  const tagged = [
    ...left.map((edge) => ({ edge, side: 0 })),
    ...(right ?? []).map((edge) => ({ edge, side: 1 })),
  ].sort((x, y) => x.edge.lo - y.edge.lo);
  for (let i = 0; i < tagged.length; i += 1) {
    const { edge: e, side: sideE } = tagged[i];
    for (let j = i + 1; j < tagged.length; j += 1) {
      const { edge: f, side: sideF } = tagged[j];
      if (f.lo > e.hi) {
        break;
      }
      if (right !== null && sideE === sideF) {
        continue;
      }
      if (f.crossLo > e.crossHi || f.crossHi < e.crossLo) {
        continue;
      }
      const pair = sideE === 0 ? visit(e, f) : visit(f, e);
      if (pair) {
        return true;
      }
    }
  }
  return false;
}

// Whether a closed ring crosses or touches itself anywhere other than where
// consecutive edges share a vertex (a "bowtie"). Same answer as testing every
// pair of edges, without testing every pair: a 5,000-position ring used to
// cost ~12.5M segment tests and hold the API's event loop for a third of a
// second on every save.
export function ringSelfIntersects(ring: number[][]): boolean {
  const edgeCount = ring.length - 1;
  const edges = edgesOf(ring, sweepAxis([ring]));
  return someOverlappingPair(edges, null, (e, f) => {
    const i = Math.min(e.index, f.index);
    const j = Math.max(e.index, f.index);
    const adjacent = j === i + 1 || (i === 0 && j === edgeCount - 1);
    return !adjacent && segmentsTouch(e.a, e.b, f.a, f.b);
  });
}

// A proper crossing only: the two segments pass through each other. Touching
// at a point is left alone (a hole may meet its outer ring at a vertex).
function segmentsCross(
  a: number[],
  b: number[],
  c: number[],
  d: number[],
): boolean {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  return (
    ((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) &&
    ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))
  );
}

// Whether any edge of `hole` passes through an edge of `outer`.
export function holeCrossesOuterRing(
  outer: number[][],
  hole: number[][],
): boolean {
  const axis = sweepAxis([outer, hole]);
  return someOverlappingPair(
    edgesOf(outer, axis),
    edgesOf(hole, axis),
    (e, f) => segmentsCross(e.a, e.b, f.a, f.b),
  );
}

function distinctPositionCount(ring: number[][]): number {
  return new Set(ring.map((position) => `${position[0]},${position[1]}`)).size;
}

// Twice the ring's signed area (shoelace). Zero for a ring whose corners all
// sit on one line: it draws as a hairline, has no inside to click, and gives
// labels and "show me" nothing to centre on.
function doubledRingArea(ring: number[][]): number {
  let sum = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    sum += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  }
  return sum;
}

function polygonsOf(geometry: unknown): number[][][][] {
  const { type, coordinates } = geometry as {
    type: string;
    coordinates: unknown;
  };
  if (type === "Polygon") {
    return [coordinates as number[][][]];
  }
  return coordinates as number[][][][];
}

// The rule for a shape someone is saving now: drawable (above), every ring
// enclosing a real area (three distinct corners, non-zero area), no hole
// passing through its outer ring, and no ring that crosses itself — a bowtie draws, but its "inside" is meaningless and
// labels, centroids and "show me" all land in the wrong place. Kept apart
// from territoryGeometryProblem so a self-crossing row saved before this
// rule existed still renders and can be opened to fix.
export function territoryShapeProblem(geometry: unknown): string | null {
  const structural = territoryGeometryProblem(geometry);
  if (structural) {
    return structural;
  }
  for (const polygon of polygonsOf(geometry)) {
    for (const ring of polygon) {
      // Checked before the crossing test: a ring of one repeated point
      // "touches itself" everywhere, which is the wrong thing to tell
      // someone who clicked once.
      if (distinctPositionCount(ring) < 3) {
        return "every ring needs at least three distinct corners";
      }
      if (ringSelfIntersects(ring)) {
        return "a ring can't cross itself";
      }
      if (doubledRingArea(ring) === 0) {
        return "every ring must enclose an area";
      }
    }
    const [outer, ...holes] = polygon;
    for (const hole of holes) {
      if (holeCrossesOuterRing(outer, hole)) {
        return "a hole can't cross its polygon's outer ring";
      }
    }
  }
  return null;
}
