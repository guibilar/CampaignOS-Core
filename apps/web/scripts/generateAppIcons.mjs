// Generates the PWA/home-screen icon set in public/ from one shared outline.
//
// Run with: node scripts/generateAppIcons.mjs
//
// Why a generator rather than four checked-in binaries someone has to
// recreate by hand: the sizes exist for different consumers with different
// rules (Android's maskable safe zone, Safari's no-transparency
// apple-touch-icon), so they are the *same* mark at different paddings, and
// keeping that relationship in code is the only way a brand tweak stays
// consistent across them. The outputs are committed too — the build must
// not depend on this having been run.
//
// It rasterizes rather than shipping SVG because the two formats cover
// different platforms: Android Chrome reads the SVG in the manifest happily,
// but Safari's apple-touch-icon has never supported SVG and silently falls
// back to a screenshot of the page, which is what a home-screen icon must
// never be. Hence a self-contained polygon/circle filler and PNG writer —
// the repo has no image tooling, and this needs none.
//
// The mark itself mirrors public/favicon.svg exactly: a hexagon ring (an
// evenodd outer-hex-minus-inner-hex, same vertices as the SVG path) around a
// filled ring circle and a solid centre dot, with the same linear gradient.
// If favicon.svg's geometry or gradient ever changes, update the constants
// below to match — there is no shared source between the two files.

import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const publicDir = join(dirname(fileURLToPath(import.meta.url)), "..", "public");

// All coordinates are in favicon.svg's own 48x48 viewBox.
const VIEWBOX = 48;

const HEX_OUTER = [
  [24.0, 3.0],
  [42.19, 13.5],
  [42.19, 34.5],
  [24.0, 45.0],
  [5.81, 34.5],
  [5.81, 13.5],
];
const HEX_INNER = [
  [9.88, 15.85],
  [9.88, 32.15],
  [24.0, 40.3],
  [38.12, 32.15],
  [38.12, 15.85],
  [24.0, 7.7],
];
const RING_CIRCLE = { cx: 24, cy: 24, r: 8.4 };
const DOT_CIRCLE = { cx: 24, cy: 24, r: 3.6 };

// favicon.svg's <linearGradient>: x1/y1 -> x2/y2 in the same 48x48 space.
const GRADIENT = {
  x1: 8,
  y1: 6,
  x2: 40,
  y2: 42,
  start: [0x5c, 0x85, 0xff],
  end: [0x2b, 0x52, 0xef],
};

// --bg from packages/ui's dark tokens — matches index.html's theme-color and
// the manifest's background_color. The icon does not follow the user's
// theme (a home-screen icon is a fixed image the OS caches), so it commits
// to the dark treatment.
const BACKGROUND = [0x14, 0x13, 0x1a];
const DOT_COLOR = [0xea, 0xf1, 0xff];

// 3x3 per pixel. Enough to keep the hex's diagonals and the circles' curves
// clean at 180px without making the 512px renders slow.
const SUPERSAMPLE = 3;

// Scanline point-in-polygon. Fine for these two convex-ish outlines; this is
// not trying to be a rasterizer library.
function isInside(polygon, x, y) {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function gradientColorAt(x, y) {
  const dx = GRADIENT.x2 - GRADIENT.x1;
  const dy = GRADIENT.y2 - GRADIENT.y1;
  const lengthSq = dx * dx + dy * dy;
  const t = Math.max(
    0,
    Math.min(1, ((x - GRADIENT.x1) * dx + (y - GRADIENT.y1) * dy) / lengthSq),
  );
  return [
    lerp(GRADIENT.start[0], GRADIENT.end[0], t),
    lerp(GRADIENT.start[1], GRADIENT.end[1], t),
    lerp(GRADIENT.start[2], GRADIENT.end[2], t),
  ];
}

// Returns the mark's color at one point in 48x48 mark-space, or null for
// "background" — the dot sits on the ring circle sits on the hex ring,
// matching the SVG's paint order.
function markColorAt(x, y) {
  const dx = x - DOT_CIRCLE.cx;
  const dy = y - DOT_CIRCLE.cy;
  const distSq = dx * dx + dy * dy;

  if (distSq <= DOT_CIRCLE.r * DOT_CIRCLE.r) {
    return DOT_COLOR;
  }
  if (distSq <= RING_CIRCLE.r * RING_CIRCLE.r) {
    return gradientColorAt(x, y);
  }
  if (isInside(HEX_OUTER, x, y) && !isInside(HEX_INNER, x, y)) {
    return gradientColorAt(x, y);
  }
  return null;
}

// `scale` is the fraction of the canvas the mark spans — the knob that makes
// a maskable icon maskable. Android crops a maskable icon to whatever shape
// the launcher uses (circle, squircle, teardrop) and only guarantees the
// centre 80% survives, so the maskable render passes a smaller scale and the
// mark sits inside that safe zone.
function renderIcon(size, scale) {
  const pixels = Buffer.alloc(size * size * 3);

  const unit = (size * scale) / VIEWBOX;
  const offset = (size - VIEWBOX * unit) / 2;

  const step = 1 / SUPERSAMPLE;
  const samples = SUPERSAMPLE * SUPERSAMPLE;

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let sy = 0; sy < SUPERSAMPLE; sy += 1) {
        for (let sx = 0; sx < SUPERSAMPLE; sx += 1) {
          const devX = px + (sx + 0.5) * step;
          const devY = py + (sy + 0.5) * step;
          const markX = (devX - offset) / unit;
          const markY = (devY - offset) / unit;
          const color = markColorAt(markX, markY) ?? BACKGROUND;
          r += color[0];
          g += color[1];
          b += color[2];
        }
      }
      const offsetPx = (py * size + px) * 3;
      pixels[offsetPx] = Math.round(r / samples);
      pixels[offsetPx + 1] = Math.round(g / samples);
      pixels[offsetPx + 2] = Math.round(b / samples);
    }
  }

  return pixels;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typed = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, checksum]);
}

// Truecolour, 8-bit, no alpha — every consumer here composites onto an
// opaque background anyway, and Safari's apple-touch-icon rejects alpha.
function encodePng(size, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 2;

  // One filter byte (0 = None) per scanline, as the format requires.
  const raw = Buffer.alloc(size * (size * 3 + 1));
  for (let y = 0; y < size; y += 1) {
    const rowStart = y * (size * 3 + 1);
    raw[rowStart] = 0;
    pixels.copy(raw, rowStart + 1, y * size * 3, (y + 1) * size * 3);
  }

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const ICONS = [
  // Manifest, purpose "any". Full-bleed mark, same scale favicon.svg itself
  // renders at (the hex spans ~87% of the 48x48 viewBox).
  { file: "icon-192.png", size: 192, scale: 0.87 },
  { file: "icon-512.png", size: 512, scale: 0.87 },
  // Manifest, purpose "maskable". Inside Android's 80% safe zone, with room
  // to spare so a circular crop doesn't clip the hex's corners.
  { file: "icon-maskable-512.png", size: 512, scale: 0.55 },
  // Safari. Sized for the largest iOS home screen and downscaled by the OS;
  // iOS applies its own corner rounding, so this is not maskable-padded.
  { file: "apple-touch-icon.png", size: 180, scale: 0.87 },
];

for (const { file, size, scale } of ICONS) {
  writeFileSync(
    join(publicDir, file),
    encodePng(size, renderIcon(size, scale)),
  );
  console.log(`wrote public/${file} (${size}x${size})`);
}
