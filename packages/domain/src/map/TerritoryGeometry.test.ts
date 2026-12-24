import { describe, expect, it } from "vitest";
import {
  holeCrossesOuterRing,
  isDrawableTerritoryGeometry,
  ringSelfIntersects,
  territoryShapeProblem,
} from "./TerritoryGeometry";

const square = [
  [0, 0],
  [4, 0],
  [4, 4],
  [0, 4],
  [0, 0],
];

describe("ringSelfIntersects", () => {
  it("accepts a simple square and a concave C shape", () => {
    expect(ringSelfIntersects(square)).toBe(false);
    expect(
      ringSelfIntersects([
        [0, 0],
        [4, 0],
        [4, 1],
        [1, 1],
        [1, 3],
        [4, 3],
        [4, 4],
        [0, 4],
        [0, 0],
      ]),
    ).toBe(false);
  });

  it("flags a bowtie", () => {
    expect(
      ringSelfIntersects([
        [0, 0],
        [2, 2],
        [2, 0],
        [0, 2],
        [0, 0],
      ]),
    ).toBe(true);
  });

  it("flags a ring that touches itself at a vertex", () => {
    expect(
      ringSelfIntersects([
        [0, 0],
        [4, 0],
        [2, 2],
        [4, 4],
        [0, 4],
        [2, 2],
        [0, 0],
      ]),
    ).toBe(true);
  });
});

describe("territoryShapeProblem", () => {
  it("passes a valid shape and reports a crossing one", () => {
    expect(
      territoryShapeProblem({ type: "Polygon", coordinates: [square] }),
    ).toBeNull();
    const bowtie = {
      type: "MultiPolygon",
      coordinates: [
        [
          [
            [0, 0],
            [2, 2],
            [2, 0],
            [0, 2],
            [0, 0],
          ],
        ],
      ],
    };
    expect(territoryShapeProblem(bowtie)).toBe("a ring can't cross itself");
    // Still drawable, so an existing row keeps rendering.
    expect(isDrawableTerritoryGeometry(bowtie)).toBe(true);
  });

  it("reports structural problems first", () => {
    expect(territoryShapeProblem({ type: "Point" })).toMatch(/type/);
  });
});

// The quadratic all-pairs test the sweep replaced, kept as the oracle: the
// sweep only skips pairs whose bounding boxes are apart, so the two must
// agree on every ring.
function bruteForceSelfIntersects(ring: number[][]): boolean {
  const orientation = (a: number[], b: number[], c: number[]) =>
    (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const onSegment = (a: number[], b: number[], p: number[]) =>
    Math.min(a[0], b[0]) <= p[0] &&
    p[0] <= Math.max(a[0], b[0]) &&
    Math.min(a[1], b[1]) <= p[1] &&
    p[1] <= Math.max(a[1], b[1]);
  const touch = (a: number[], b: number[], c: number[], d: number[]) => {
    const o1 = orientation(a, b, c);
    const o2 = orientation(a, b, d);
    const o3 = orientation(c, d, a);
    const o4 = orientation(c, d, b);
    if (o1 * o2 < 0 && o3 * o4 < 0) {
      return true;
    }
    return (
      (o1 === 0 && onSegment(a, b, c)) ||
      (o2 === 0 && onSegment(a, b, d)) ||
      (o3 === 0 && onSegment(c, d, a)) ||
      (o4 === 0 && onSegment(c, d, b))
    );
  };
  const edges = ring.length - 1;
  for (let i = 0; i < edges; i += 1) {
    for (let j = i + 1; j < edges; j += 1) {
      if (j === i + 1 || (i === 0 && j === edges - 1)) {
        continue;
      }
      if (touch(ring[i], ring[i + 1], ring[j], ring[j + 1])) {
        return true;
      }
    }
  }
  return false;
}

// Deterministic so a failure reproduces.
function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return state / 2_147_483_648;
  };
}

function circle(positions: number, radius: number): number[][] {
  const ring: number[][] = [];
  for (let i = 0; i < positions; i += 1) {
    const angle = (2 * Math.PI * i) / positions;
    ring.push([radius * Math.cos(angle), radius * Math.sin(angle)]);
  }
  ring.push(ring[0]);
  return ring;
}

describe("ringSelfIntersects on large and random rings", () => {
  it("agrees with the all-pairs test on random rings", () => {
    const random = seededRandom(7);
    for (let trial = 0; trial < 300; trial += 1) {
      const size = 4 + Math.floor(random() * 12);
      const ring: number[][] = [];
      for (let i = 0; i < size; i += 1) {
        // A small integer grid, so collinear overlaps and shared vertices
        // (the touching cases) come up often.
        ring.push([Math.floor(random() * 6), Math.floor(random() * 6)]);
      }
      ring.push(ring[0]);
      expect(ringSelfIntersects(ring)).toBe(bruteForceSelfIntersects(ring));
    }
  });

  it("validates a 5,000-position ring quickly, and still finds a crossing in one", () => {
    const ring = circle(5000, 1000);
    const started = performance.now();
    expect(ringSelfIntersects(ring)).toBe(false);
    // The all-pairs version took ~350ms here; the sweep takes a few. The
    // bound is loose on purpose so a busy CI runner doesn't flake.
    expect(performance.now() - started).toBeLessThan(100);

    // Swap two neighbouring corners: the ring now crosses itself once.
    const crossed = ring.map((position) => [...position]);
    [crossed[2500], crossed[2501]] = [crossed[2501], crossed[2500]];
    [crossed[2501], crossed[2502]] = [crossed[2502], crossed[2501]];
    expect(ringSelfIntersects(crossed)).toBe(true);
    expect(bruteForceSelfIntersects(crossed)).toBe(true);
  });

  it("finds a crossing between far-apart edges of a large ring", () => {
    // A long thin zigzag closed with a final edge that cuts back across it.
    const ring: number[][] = [];
    for (let i = 0; i < 2000; i += 1) {
      ring.push([i, i % 2]);
    }
    ring.push([1000, -5]);
    ring.push([1000, 5]);
    ring.push(ring[0]);
    expect(ringSelfIntersects(ring)).toBe(true);
  });
});

describe("degenerate rings", () => {
  it("rejects a ring of one repeated point", () => {
    expect(
      territoryShapeProblem({
        type: "Polygon",
        coordinates: [
          [
            [1, 1],
            [1, 1],
            [1, 1],
            [1, 1],
          ],
        ],
      }),
    ).toBe("every ring needs at least three distinct corners");
  });

  it("rejects a ring with only two distinct corners", () => {
    expect(
      territoryShapeProblem({
        type: "Polygon",
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [0, 0],
            [0, 0],
          ],
        ],
      }),
    ).toBe("every ring needs at least three distinct corners");
  });

  it("rejects a collinear ring", () => {
    expect(
      territoryShapeProblem({
        type: "Polygon",
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [2, 0],
            [0, 0],
          ],
        ],
      }),
    ).toBe("every ring must enclose an area");
  });

  it("rejects a degenerate ring inside an otherwise valid MultiPolygon", () => {
    expect(
      territoryShapeProblem({
        type: "MultiPolygon",
        coordinates: [
          [square],
          [
            [
              [10, 10],
              [11, 11],
              [12, 12],
              [10, 10],
            ],
          ],
        ],
      }),
    ).toBe("every ring must enclose an area");
  });

  it("still draws a degenerate ring saved before the rule existed", () => {
    expect(
      isDrawableTerritoryGeometry({
        type: "Polygon",
        coordinates: [
          [
            [0, 0],
            [1, 0],
            [2, 0],
            [0, 0],
          ],
        ],
      }),
    ).toBe(true);
  });
});

describe("holes", () => {
  const outer = [
    [0, 0],
    [10, 0],
    [10, 10],
    [0, 10],
    [0, 0],
  ];

  it("accepts a hole inside its outer ring", () => {
    const hole = [
      [2, 2],
      [2, 4],
      [4, 4],
      [4, 2],
      [2, 2],
    ];
    expect(holeCrossesOuterRing(outer, hole)).toBe(false);
    expect(
      territoryShapeProblem({ type: "Polygon", coordinates: [outer, hole] }),
    ).toBeNull();
  });

  it("rejects a hole that passes through its outer ring", () => {
    const hole = [
      [5, 5],
      [20, 5],
      [20, 6],
      [5, 6],
      [5, 5],
    ];
    expect(holeCrossesOuterRing(outer, hole)).toBe(true);
    expect(
      territoryShapeProblem({ type: "Polygon", coordinates: [outer, hole] }),
    ).toBe("a hole can't cross its polygon's outer ring");
  });
});
