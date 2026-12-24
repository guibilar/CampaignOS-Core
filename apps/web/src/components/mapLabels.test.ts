import { describe, expect, it } from "vitest";

import {
  boundsIntersect,
  isInsideRings,
  centroidOf,
  fitTerritoryLabel,
  fitTerritoryLabelCached,
  geometryFingerprint,
  TERRITORY_LABEL_CACHE_LIMIT,
  territoryFocusPoint,
  territoryLabelCacheKey,
  ringsBounds,
  ringsIn,
  zoomBucket,
} from "./mapLabels";
import type { LabelPoint, TerritoryLabelFit } from "./mapLabels";

// fitTerritoryLabel's existing coverage (angle search, anchor selection,
// legibility floor, etc.) lives in MapCanvas.test.tsx alongside the Leaflet
// integration it's normally driven from. This file is for what KAN-225
// added on top of it: viewport culling and the per-(territory, zoom, geometry)
// cache — behaviour that's easier to pin directly against a plain `Map` and
// synthetic rings than through a live map.

const square = (size: number): LabelPoint[] => [
  { x: 0, y: 0 },
  { x: size, y: 0 },
  { x: size, y: size },
  { x: 0, y: size },
];

const identityToPosition = (point: LabelPoint) => ({
  lat: point.y,
  lng: point.x,
});

const TEXT = { width: 9 * 0.68, length: 9 };

describe("centroidOf", () => {
  it("averages every ring's points", () => {
    expect(
      centroidOf([
        [
          { lat: 0, lng: 0 },
          { lat: 0, lng: 2 },
          { lat: 2, lng: 2 },
          { lat: 2, lng: 0 },
        ],
      ]),
    ).toEqual({ lat: 1, lng: 1 });
  });

  it("returns null for an empty ring set", () => {
    expect(centroidOf([])).toBeNull();
  });

  it("composes with ringsIn to centre a territory from its raw GeoJSON-ish geometry", () => {
    const geometry = {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [4, 0],
          [4, 4],
          [0, 4],
        ],
      ],
    };

    expect(centroidOf(ringsIn(geometry))).toEqual({ lat: 2, lng: 2 });
  });
});

describe("ringsBounds", () => {
  it("returns the bounding box of every ring's points", () => {
    expect(ringsBounds([square(100)])).toEqual({
      minX: 0,
      maxX: 100,
      minY: 0,
      maxY: 100,
    });
  });

  it("spans a MultiPolygon's separate islands", () => {
    const island = square(20).map((point) => ({
      x: point.x + 500,
      y: point.y + 500,
    }));
    expect(ringsBounds([square(20), island])).toEqual({
      minX: 0,
      maxX: 520,
      minY: 0,
      maxY: 520,
    });
  });

  it("is null for an empty ring set", () => {
    expect(ringsBounds([])).toBeNull();
  });
});

describe("boundsIntersect", () => {
  const box = { minX: 0, maxX: 100, minY: 0, maxY: 100 };

  it("is true when the boxes overlap", () => {
    expect(
      boundsIntersect(box, { minX: 50, maxX: 150, minY: 50, maxY: 150 }),
    ).toBe(true);
  });

  it("is true when the boxes only touch at an edge", () => {
    expect(
      boundsIntersect(box, { minX: 100, maxX: 200, minY: 0, maxY: 100 }),
    ).toBe(true);
  });

  it("is false when the boxes are apart on the x axis", () => {
    expect(
      boundsIntersect(box, { minX: 200, maxX: 300, minY: 0, maxY: 100 }),
    ).toBe(false);
  });

  it("is false when the boxes are apart on the y axis", () => {
    expect(
      boundsIntersect(box, { minX: 0, maxX: 100, minY: 200, maxY: 300 }),
    ).toBe(false);
  });
});

describe("zoomBucket", () => {
  it("rounds to the nearest integer zoom level", () => {
    expect(zoomBucket(8)).toBe(8);
    expect(zoomBucket(8.4)).toBe(8);
    expect(zoomBucket(8.6)).toBe(9);
  });
});

describe("fitTerritoryLabelCached", () => {
  const key = { territoryId: "terr-1", zoom: 8, geometryVersion: "v1" };
  const rings = [square(300)];
  const viewport = { width: 1000, height: 1000 };
  const inView = { minX: -100, maxX: 400, minY: -100, maxY: 400 };
  const offScreen = { minX: 10_000, maxX: 10_100, minY: 10_000, maxY: 10_100 };

  it("computes and caches a fit for a territory inside the viewport", () => {
    const cache = new Map<string, TerritoryLabelFit | null>();

    const fit = fitTerritoryLabelCached(
      cache,
      key,
      rings,
      identityToPosition,
      TEXT,
      viewport,
      inView,
    );

    expect(fit).not.toBeNull();
    expect(cache.get(territoryLabelCacheKey(key, TEXT, viewport))).toBe(fit);
  });

  it("serves a repeat call for the same key from the cache, unchanged", () => {
    const cache = new Map<string, TerritoryLabelFit | null>();
    const first = fitTerritoryLabelCached(
      cache,
      key,
      rings,
      identityToPosition,
      TEXT,
      viewport,
      inView,
    );

    const second = fitTerritoryLabelCached(
      cache,
      key,
      // Different rings, deliberately: if this were reaching fitTerritoryLabel
      // again instead of the cache, the fit would come out different.
      [square(5)],
      identityToPosition,
      TEXT,
      viewport,
      inView,
    );

    expect(second).toBe(first);
  });

  it("recomputes when the label text changes for the same territory", () => {
    const cache = new Map<string, TerritoryLabelFit | null>();
    const short = fitTerritoryLabelCached(
      cache,
      key,
      rings,
      identityToPosition,
      TEXT,
      viewport,
      inView,
    );
    const longText = { width: 32 * 0.68, length: 32 };

    const long = fitTerritoryLabelCached(
      cache,
      key,
      rings,
      identityToPosition,
      longText,
      viewport,
      inView,
    );

    // A rename has to shrink the label to fit, not reuse the old name's size.
    expect(long).not.toBe(short);
    expect(long!.fontSize).toBeLessThan(short!.fontSize);
  });

  it("skips computing (and caching) a territory outside the viewport", () => {
    const cache = new Map<string, TerritoryLabelFit | null>();

    const fit = fitTerritoryLabelCached(
      cache,
      key,
      rings,
      identityToPosition,
      TEXT,
      viewport,
      offScreen,
    );

    expect(fit).toBeNull();
    // Not cached: a culled result isn't the real answer, just "not
    // computed yet" — retryable the moment the territory comes into view.
    expect(cache.has(territoryLabelCacheKey(key, TEXT, viewport))).toBe(false);
  });

  it("computes on the next call once the territory is back in view", () => {
    const cache = new Map<string, TerritoryLabelFit | null>();

    const culled = fitTerritoryLabelCached(
      cache,
      key,
      rings,
      identityToPosition,
      TEXT,
      viewport,
      offScreen,
    );
    expect(culled).toBeNull();

    const fit = fitTerritoryLabelCached(
      cache,
      key,
      rings,
      identityToPosition,
      TEXT,
      viewport,
      inView,
    );

    expect(fit).not.toBeNull();
    expect(cache.get(territoryLabelCacheKey(key, TEXT, viewport))).toBe(fit);
  });

  it("does not cull when no viewport bounds are known yet", () => {
    const cache = new Map<string, TerritoryLabelFit | null>();

    const fit = fitTerritoryLabelCached(
      cache,
      key,
      rings,
      identityToPosition,
      TEXT,
      viewport,
      null,
    );

    expect(fit).not.toBeNull();
  });

  it("treats a different zoom as a different cache entry", () => {
    const cache = new Map<string, TerritoryLabelFit | null>();
    fitTerritoryLabelCached(
      cache,
      key,
      rings,
      identityToPosition,
      TEXT,
      viewport,
      inView,
    );

    fitTerritoryLabelCached(
      cache,
      { ...key, zoom: 9 },
      rings,
      identityToPosition,
      TEXT,
      viewport,
      inView,
    );

    expect(cache.has(territoryLabelCacheKey(key, TEXT, viewport))).toBe(true);
    expect(
      cache.has(territoryLabelCacheKey({ ...key, zoom: 9 }, TEXT, viewport)),
    ).toBe(true);
  });

  it("buckets fractional zoom levels onto the same cache entry", () => {
    const cache = new Map<string, TerritoryLabelFit | null>();
    const first = fitTerritoryLabelCached(
      cache,
      { ...key, zoom: 8 },
      rings,
      identityToPosition,
      TEXT,
      viewport,
      inView,
    );

    const second = fitTerritoryLabelCached(
      cache,
      { ...key, zoom: 8.1 },
      rings,
      identityToPosition,
      TEXT,
      viewport,
      inView,
    );

    expect(second).toBe(first);
    expect(cache.size).toBe(1);
  });

  it("treats a different geometry version as a different cache entry", () => {
    const cache = new Map<string, TerritoryLabelFit | null>();
    fitTerritoryLabelCached(
      cache,
      key,
      rings,
      identityToPosition,
      TEXT,
      viewport,
      inView,
    );

    fitTerritoryLabelCached(
      cache,
      { ...key, geometryVersion: "v2" },
      [square(50)],
      identityToPosition,
      TEXT,
      viewport,
      inView,
    );

    expect(cache.has(territoryLabelCacheKey(key, TEXT, viewport))).toBe(true);
    expect(
      cache.has(
        territoryLabelCacheKey(
          { ...key, geometryVersion: "v2" },
          TEXT,
          viewport,
        ),
      ),
    ).toBe(true);
  });

  it("matches fitTerritoryLabel's own answer for the same inputs", () => {
    const cache = new Map<string, TerritoryLabelFit | null>();
    const direct = fitTerritoryLabel(rings, identityToPosition, TEXT, viewport);
    const cached = fitTerritoryLabelCached(
      cache,
      key,
      rings,
      identityToPosition,
      TEXT,
      viewport,
      inView,
    );

    expect(cached).toEqual(direct);
  });
});

describe("label cache keys and bounds", () => {
  const key = { territoryId: "terr-1", zoom: 8, geometryVersion: "v1" };
  const rings = [square(300)];
  const inView = { minX: -100, maxX: 400, minY: -100, maxY: 400 };

  it("keys on viewport size and projection", () => {
    const small = territoryLabelCacheKey(key, TEXT, {
      width: 400,
      height: 300,
    });
    const big = territoryLabelCacheKey(key, TEXT, { width: 1200, height: 900 });
    const simple = territoryLabelCacheKey({ ...key, crs: "simple" }, TEXT, {
      width: 400,
      height: 300,
    });
    expect(new Set([small, big, simple]).size).toBe(3);
  });

  it("doesn't cache a fit made before the map was measured", () => {
    const cache = new Map<string, TerritoryLabelFit | null>();
    fitTerritoryLabelCached(
      cache,
      key,
      rings,
      identityToPosition,
      TEXT,
      { width: 0, height: 0 },
      null,
    );
    expect(cache.size).toBe(0);
  });

  it("evicts the least recently used entries past the limit", () => {
    const cache = new Map<string, TerritoryLabelFit | null>();
    const viewport = { width: 1000, height: 1000 };
    for (let index = 0; index <= TERRITORY_LABEL_CACHE_LIMIT; index += 1) {
      fitTerritoryLabelCached(
        cache,
        { ...key, territoryId: `t-${index}` },
        rings,
        identityToPosition,
        TEXT,
        viewport,
        inView,
      );
    }
    expect(cache.size).toBe(TERRITORY_LABEL_CACHE_LIMIT);
    expect(
      cache.has(
        territoryLabelCacheKey({ ...key, territoryId: "t-0" }, TEXT, viewport),
      ),
    ).toBe(false);
  });
});

describe("geometryFingerprint", () => {
  it("is short, stable, and changes with the content", () => {
    const a = geometryFingerprint(JSON.stringify({ coordinates: [[1, 2]] }));
    expect(a).toBe(
      geometryFingerprint(JSON.stringify({ coordinates: [[1, 2]] })),
    );
    expect(a).not.toBe(
      geometryFingerprint(JSON.stringify({ coordinates: [[1, 3]] })),
    );
    expect(a.length).toBeLessThan(20);
  });
});

describe("territoryFocusPoint", () => {
  it("returns the centroid of a convex shape", () => {
    expect(
      territoryFocusPoint({
        type: "Polygon",
        coordinates: [
          [
            [0, 0],
            [4, 0],
            [4, 4],
            [0, 4],
            [0, 0],
          ],
        ],
      }),
    ).toEqual({ lat: 2, lng: 2 });
  });

  it("lands inside a C shape whose centroid falls in the gap", () => {
    const geometry = {
      type: "Polygon",
      coordinates: [
        [
          [0, 0],
          [6, 0],
          [6, 1],
          [1, 1],
          [1, 5],
          [6, 5],
          [6, 6],
          [0, 6],
          [0, 0],
        ],
      ],
    };
    const point = territoryFocusPoint(geometry)!;
    const ring = (geometry.coordinates[0] as number[][]).map(([x, y]) => ({
      x,
      y,
    }));
    expect(isInsideRings({ x: point.lng, y: point.lat }, [ring])).toBe(true);
  });

  it("uses the largest island of a MultiPolygon", () => {
    const point = territoryFocusPoint({
      type: "MultiPolygon",
      coordinates: [
        [
          [
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            [0, 0],
          ],
        ],
        [
          [
            [10, 10],
            [20, 10],
            [20, 20],
            [10, 20],
            [10, 10],
          ],
        ],
      ],
    });
    expect(point).toEqual({ lat: 15, lng: 15 });
  });
});
