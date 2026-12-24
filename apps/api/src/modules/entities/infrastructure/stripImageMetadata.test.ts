import { crc32 } from "node:zlib";
import { imageSize } from "image-size";
import { describe, expect, it } from "vitest";
import { stripImageMetadata } from "./stripImageMetadata";

// Hand-built fixtures: only the structure the stripper walks and image-size
// reads is real. Pixels are irrelevant — neither ever decodes them.

const GPS_MARKER = "GPS-49.2827N-123.1207W";

// --- JPEG fixtures ------------------------------------------------------------

function segment(marker: number, data: Buffer): Buffer {
  const header = Buffer.alloc(4);
  header[0] = 0xff;
  header[1] = marker;
  header.writeUInt16BE(data.length + 2, 2);
  return Buffer.concat([header, data]);
}

/** A little-endian TIFF with Orientation plus an ASCII tag carrying GPS text. */
function exifPayload(orientation: number): Buffer {
  const text = Buffer.from(`${GPS_MARKER}\0`, "latin1");
  const entries = 2;
  const ifdSize = 2 + entries * 12 + 4;
  const tiff = Buffer.alloc(8 + ifdSize + text.length);
  tiff.write("II", 0, "latin1");
  tiff.writeUInt16LE(42, 2);
  tiff.writeUInt32LE(8, 4);
  tiff.writeUInt16LE(entries, 8);
  // Orientation, SHORT, 1
  tiff.writeUInt16LE(0x0112, 10);
  tiff.writeUInt16LE(3, 12);
  tiff.writeUInt32LE(1, 14);
  tiff.writeUInt16LE(orientation, 18);
  // ImageDescription, ASCII, pointing at the text after the IFD
  tiff.writeUInt16LE(0x010e, 22);
  tiff.writeUInt16LE(2, 24);
  tiff.writeUInt32LE(text.length, 26);
  tiff.writeUInt32LE(8 + ifdSize, 30);
  tiff.writeUInt32LE(0, 34); // next IFD
  text.copy(tiff, 8 + ifdSize);
  return Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff]);
}

function sof0(width: number, height: number): Buffer {
  const data = Buffer.alloc(15);
  data[0] = 8; // precision
  data.writeUInt16BE(height, 1);
  data.writeUInt16BE(width, 3);
  data[5] = 3; // components
  for (let c = 0; c < 3; c += 1) {
    data[6 + c * 3] = c + 1;
    data[7 + c * 3] = 0x11;
    data[8 + c * 3] = 0;
  }
  return segment(0xc0, data);
}

function jpeg({ orientation = 6 }: { orientation?: number } = {}): Buffer {
  const jfif = segment(
    0xe0,
    Buffer.from([0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
  );
  const exif = segment(0xe1, exifPayload(orientation));
  const xmp = segment(
    0xe1,
    Buffer.from(
      `http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>${GPS_MARKER}</x:xmpmeta>`,
      "latin1",
    ),
  );
  const iptc = segment(
    0xed,
    Buffer.from(`Photoshop 3.0\0${GPS_MARKER}`, "latin1"),
  );
  const icc = segment(
    0xe2,
    Buffer.from("ICC_PROFILE\0\x01\x01keep-me", "latin1"),
  );
  const sos = segment(
    0xda,
    Buffer.from([3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0]),
  );
  const scan = Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56]); // stuffed 0xFF
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    jfif,
    exif,
    xmp,
    iptc,
    icc,
    sof0(4032, 3024),
    sos,
    scan,
    Buffer.from([0xff, 0xd9]),
  ]);
}

// --- PNG fixtures -------------------------------------------------------------

function pngChunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typed = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typed) >>> 0);
  return Buffer.concat([length, typed, crc]);
}

function png(): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(640, 0);
  ihdr.writeUInt32BE(480, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk("IHDR", ihdr),
    pngChunk("eXIf", exifPayload(1).subarray(6)),
    pngChunk("tEXt", Buffer.from(`Comment\0${GPS_MARKER}`, "latin1")),
    pngChunk(
      "iTXt",
      Buffer.from(`XML:com.adobe.xmp\0\0\0\0\0${GPS_MARKER}`, "latin1"),
    ),
    pngChunk("zTXt", Buffer.from(`Raw\0\0${GPS_MARKER}`, "latin1")),
    pngChunk("pHYs", Buffer.from([0, 0, 0x0b, 0x13, 0, 0, 0x0b, 0x13, 1])),
    pngChunk("IDAT", Buffer.from([0x78, 0x9c, 0x63, 0, 0, 0, 1, 0, 1])),
    pngChunk("IEND", Buffer.alloc(0)),
  ]);
}

// --- WebP fixtures ------------------------------------------------------------

function riffChunk(fourcc: string, data: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(fourcc, 0, "latin1");
  header.writeUInt32LE(data.length, 4);
  const pad = data.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0);
  return Buffer.concat([header, data, pad]);
}

function webp(): Buffer {
  const vp8x = Buffer.alloc(10);
  vp8x[0] = 0x08 | 0x04 | 0x10; // EXIF | XMP | alpha
  vp8x.writeUIntLE(800 - 1, 4, 3);
  vp8x.writeUIntLE(600 - 1, 7, 3);
  const body = Buffer.concat([
    riffChunk("VP8X", vp8x),
    riffChunk("ALPH", Buffer.from([0, 1, 2])),
    riffChunk("VP8L", Buffer.from([0x2f, 1, 2, 3, 4])),
    riffChunk("EXIF", exifPayload(1).subarray(6)),
    riffChunk(
      "XMP ",
      Buffer.from(`<x:xmpmeta>${GPS_MARKER}</x:xmpmeta>`, "latin1"),
    ),
  ]);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(4 + body.length, 4);
  header.write("WEBP", 8, "latin1");
  return Buffer.concat([header, body]);
}

function contains(buffer: Buffer, text: string): boolean {
  return buffer.includes(Buffer.from(text, "latin1"));
}

describe("stripImageMetadata — JPEG", () => {
  it("removes EXIF, XMP and IPTC but keeps the image readable", () => {
    const input = jpeg();
    expect(contains(input, GPS_MARKER)).toBe(true);

    const output = stripImageMetadata(input, "jpg");

    expect(contains(output, GPS_MARKER)).toBe(false);
    expect(contains(output, "http://ns.adobe.com")).toBe(false);
    expect(contains(output, "Photoshop 3.0")).toBe(false);
    const size = imageSize(new Uint8Array(output));
    expect(size).toMatchObject({ type: "jpg", width: 4032, height: 3024 });
  });

  it("keeps a non-default orientation so the image still displays upright", () => {
    const output = stripImageMetadata(jpeg({ orientation: 6 }), "jpg");

    expect(imageSize(new Uint8Array(output)).orientation).toBe(6);
    expect(contains(output, "Exif\0\0")).toBe(true);
  });

  it("drops EXIF entirely when the orientation was the default", () => {
    const output = stripImageMetadata(jpeg({ orientation: 1 }), "jpg");

    expect(contains(output, "Exif\0\0")).toBe(false);
    expect(imageSize(new Uint8Array(output)).orientation).toBeUndefined();
  });

  it("leaves other segments and the scan data byte for byte", () => {
    const input = jpeg();
    const output = stripImageMetadata(input, "jpg");

    expect(contains(output, "ICC_PROFILE")).toBe(true);
    expect(contains(output, "JFIF")).toBe(true);
    const scanTail = Buffer.from([0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9]);
    expect(output.subarray(output.length - scanTail.length)).toEqual(scanTail);
  });

  it("returns a file it cannot walk unchanged", () => {
    const truncated = jpeg().subarray(0, 30);

    expect(stripImageMetadata(truncated, "jpg")).toBe(truncated);
  });
});

describe("stripImageMetadata — PNG", () => {
  it("drops eXIf and the text chunks and keeps everything else", () => {
    const input = png();
    const output = stripImageMetadata(input, "png");

    expect(contains(output, GPS_MARKER)).toBe(false);
    for (const type of ["eXIf", "tEXt", "iTXt", "zTXt"]) {
      expect(contains(output, type)).toBe(false);
    }
    for (const type of ["IHDR", "pHYs", "IDAT", "IEND"]) {
      expect(contains(output, type)).toBe(true);
    }
    expect(imageSize(new Uint8Array(output))).toMatchObject({
      type: "png",
      width: 640,
      height: 480,
    });
  });

  it("leaves a PNG with no metadata byte-identical", () => {
    const plain = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
      "base64",
    );

    expect(stripImageMetadata(plain, "png").equals(plain)).toBe(true);
  });
});

describe("stripImageMetadata — WebP", () => {
  it("drops EXIF and XMP, clears their VP8X flags and fixes the RIFF size", () => {
    const output = stripImageMetadata(webp(), "webp");

    expect(contains(output, GPS_MARKER)).toBe(false);
    expect(contains(output, "EXIF")).toBe(false);
    expect(contains(output, "XMP ")).toBe(false);
    expect(output.readUInt32LE(4)).toBe(output.length - 8);
    const flags = output[12 + 8];
    expect(flags & 0x08).toBe(0);
    expect(flags & 0x04).toBe(0);
    expect(flags & 0x10).toBe(0x10); // alpha survives
    expect(contains(output, "ALPH")).toBe(true);
    expect(contains(output, "VP8L")).toBe(true);
    expect(imageSize(new Uint8Array(output))).toMatchObject({
      type: "webp",
      width: 800,
      height: 600,
    });
  });
});

describe("stripImageMetadata — GIF", () => {
  it("returns a GIF unchanged", () => {
    const gif = Buffer.from(
      "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
      "base64",
    );

    expect(stripImageMetadata(gif, "gif")).toBe(gif);
  });
});

describe("stripImageMetadata — offsets and ordering", () => {
  const jfif = segment(
    0xe0,
    Buffer.from([0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0]),
  );
  const sos = segment(
    0xda,
    Buffer.from([3, 1, 0, 2, 0x11, 3, 0x11, 0, 0x3f, 0]),
  );
  const tail = Buffer.from([0x12, 0x34, 0xff, 0xd9]);
  const markerOf = (output: Buffer, needle: string) =>
    output.indexOf(Buffer.from(needle, "latin1"));

  it("collapses several EXIF segments into one minimal orientation segment", () => {
    const input = Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      jfif,
      segment(0xe1, exifPayload(6)),
      segment(0xe1, exifPayload(8)),
      sof0(10, 20),
      sos,
      tail,
    ]);
    const output = stripImageMetadata(input, "jpg");
    const exif = Buffer.from("Exif\0\0", "latin1");
    const first = output.indexOf(exif);
    expect(first).toBeGreaterThan(-1);
    expect(output.indexOf(exif, first + 1)).toBe(-1);
    expect(imageSize(new Uint8Array(output)).orientation).toBe(6);
    expect(contains(output, GPS_MARKER)).toBe(false);
  });

  it("places the minimal EXIF segment after JFIF when EXIF came first", () => {
    const input = Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      segment(0xe1, exifPayload(6)),
      jfif,
      sof0(10, 20),
      sos,
      tail,
    ]);
    const output = stripImageMetadata(input, "jpg");
    expect(markerOf(output, "JFIF")).toBeLessThan(markerOf(output, "Exif"));
    // APP0 is the first segment after SOI.
    expect(output[2]).toBe(0xff);
    expect(output[3]).toBe(0xe0);
  });

  // Browsers honour the first EXIF segment's orientation only; carrying a
  // later segment's over would rotate an image the original drew upright.
  it("takes the orientation from the first EXIF segment only", () => {
    const input = Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      jfif,
      segment(0xe1, exifPayload(1)),
      segment(0xe1, exifPayload(6)),
      sof0(10, 20),
      sos,
      tail,
    ]);
    const output = stripImageMetadata(input, "jpg");
    expect(contains(output, "Exif")).toBe(false);
    expect(imageSize(new Uint8Array(output)).orientation).toBeUndefined();
  });

  it("blanks an EXIF segment after an MPF index in place, keeping every offset", () => {
    const mpf = segment(0xe2, Buffer.from("MPF\0II*\0\x08\0\0\0", "latin1"));
    const lateExif = segment(0xe1, exifPayload(6));
    const input = Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      jfif,
      mpf,
      lateExif,
      sof0(10, 20),
      sos,
      tail,
    ]);
    const output = stripImageMetadata(input, "jpg");
    expect(output.length).toBe(input.length);
    expect(contains(output, GPS_MARKER)).toBe(false);
    // Still the first EXIF segment, so the picture still draws upright.
    expect(imageSize(new Uint8Array(output)).orientation).toBe(6);
    // Everything from the scan on is untouched.
    const fromSof = input.subarray(input.indexOf(sof0(10, 20)));
    expect(
      output.subarray(output.length - fromSof.length).equals(fromSof),
    ).toBe(true);
  });

  it("zeroes a later EXIF segment after an MPF index without leaving an orientation", () => {
    const mpf = segment(0xe2, Buffer.from("MPF\0II*\0\x08\0\0\0", "latin1"));
    const input = Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      jfif,
      segment(0xe1, exifPayload(1)),
      mpf,
      segment(0xe1, exifPayload(8)),
      sof0(10, 20),
      sos,
      tail,
    ]);
    const output = stripImageMetadata(input, "jpg");
    expect(contains(output, GPS_MARKER)).toBe(false);
    expect(imageSize(new Uint8Array(output)).orientation).toBeUndefined();
  });

  it("copies every segment after an MPF index unchanged", () => {
    const mpf = segment(0xe2, Buffer.from("MPF\0II*\0\x08\0\0\0", "latin1"));
    const laterXmp = segment(
      0xe1,
      Buffer.from("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>", "latin1"),
    );
    const input = Buffer.concat([
      Buffer.from([0xff, 0xd8]),
      jfif,
      segment(0xe1, exifPayload(1)),
      mpf,
      laterXmp,
      sof0(10, 20),
      sos,
      tail,
    ]);
    const output = stripImageMetadata(input, "jpg");
    // The EXIF before the index is still stripped…
    expect(contains(output, GPS_MARKER)).toBe(false);
    // …but from the index on, the bytes are the original's, so offsets MPF
    // measures from its own position still land on the appended images.
    const fromMpf = input.subarray(input.indexOf(mpf));
    expect(
      output.subarray(output.length - fromMpf.length).equals(fromMpf),
    ).toBe(true);
  });

  it("drops Apple's iDOT offsets chunk whenever another chunk is removed", () => {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(64, 0);
    ihdr.writeUInt32BE(48, 4);
    ihdr[8] = 8;
    ihdr[9] = 6;
    const withText = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk("IHDR", ihdr),
      pngChunk("iDOT", Buffer.alloc(28)),
      pngChunk("tEXt", Buffer.from(`Comment\0${GPS_MARKER}`, "latin1")),
      pngChunk("IDAT", Buffer.from([0x78, 0x9c, 0x63, 0, 0, 0, 1, 0, 1])),
      pngChunk("IEND", Buffer.alloc(0)),
    ]);
    const stripped = stripImageMetadata(withText, "png");
    expect(contains(stripped, "iDOT")).toBe(false);
    expect(contains(stripped, "IDAT")).toBe(true);
    expect(imageSize(new Uint8Array(stripped))).toMatchObject({
      width: 64,
      height: 48,
    });

    // Nothing else removed: iDOT's offsets are still right, so it stays.
    const untouched = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      pngChunk("IHDR", ihdr),
      pngChunk("iDOT", Buffer.alloc(28)),
      pngChunk("IDAT", Buffer.from([0x78, 0x9c, 0x63, 0, 0, 0, 1, 0, 1])),
      pngChunk("IEND", Buffer.alloc(0)),
    ]);
    expect(stripImageMetadata(untouched, "png").equals(untouched)).toBe(true);
  });
});
