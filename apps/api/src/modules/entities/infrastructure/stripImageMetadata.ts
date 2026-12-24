/**
 * Removes camera and editor metadata from an uploaded image without
 * re-encoding it.
 *
 * Every campaign member who can load a file receives its bytes unchanged, and
 * a phone photo's EXIF carries the GPS position it was taken at — a map image
 * or note attachment photographed at home would hand the Storyteller's address
 * to the table. Only the client's canvas cropper re-encoded (and so dropped
 * metadata); a map image, an attachment and "Use original" never did.
 *
 * Pixels are never touched: each format's metadata lives in its own segments
 * or chunks, so dropping those is lossless and the result decodes exactly as
 * the original did. The one piece of metadata that changes how an image is
 * *drawn* is the EXIF orientation, which browsers honour; a JPEG that had one
 * other than 1 keeps a minimal EXIF block carrying that tag alone.
 *
 * A file whose structure can't be walked is returned unchanged rather than
 * guessed at — the caller re-sniffs the result either way.
 */
export function stripImageMetadata(buffer: Buffer, ext: string): Buffer {
  try {
    switch (ext) {
      case "jpg":
        return stripJpeg(buffer);
      case "png":
        return stripPng(buffer);
      case "webp":
        return stripWebp(buffer);
      default:
        // GIF has no EXIF; its comment/application extensions carry no
        // location data worth the risk of rewriting an animation.
        return buffer;
    }
  } catch {
    return buffer;
  }
}

class MalformedImageError extends Error {}

function malformed(): never {
  throw new MalformedImageError();
}

// --- JPEG -------------------------------------------------------------------

const EXIF_HEADER = Buffer.from("Exif\0\0", "latin1");
const JFIF_HEADER = Buffer.from("JFIF\0", "latin1");
const MPF_HEADER = Buffer.from("MPF\0", "latin1");
const XMP_HEADERS = [
  Buffer.from("http://ns.adobe.com/xap/1.0/\0", "latin1"),
  Buffer.from("http://ns.adobe.com/xmp/extension/\0", "latin1"),
];

const APP0 = 0xe0;
const APP1 = 0xe1;
const APP2 = 0xe2;
const APP13 = 0xed; // Photoshop IRB, which carries IPTC (captions, places).
const SOS = 0xda;
const EOI = 0xd9;

function startsWith(data: Buffer, prefix: Buffer): boolean {
  return (
    data.length >= prefix.length &&
    data.subarray(0, prefix.length).equals(prefix)
  );
}

/**
 * Known limits, each the price of never rewriting an offset:
 * - Once a multi-picture (MPF, APP2) index has been seen, no later segment is
 *   added, dropped or resized. MPF locates the images appended after this one
 *   (an HDR gain map, a depth map) by their distance from the index, so
 *   dropping a segment between the index and the scan would move them out
 *   from under it. An EXIF segment there is blanked in place instead — same
 *   length, the GPS and camera tags overwritten (see blankExifInPlace). An
 *   XMP or IPTC block after the index still survives: unlike EXIF it has no
 *   payload a reader would accept blanked, and in practice it precedes MPF.
 * - Nothing after the first scan is touched (a progressive JPEG's later
 *   segments, and the appended MPF images themselves).
 */
function stripJpeg(buffer: Buffer): Buffer {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    malformed();
  }

  const parts: Buffer[] = [buffer.subarray(0, 2)];
  // Where the single minimal EXIF segment goes, if one is needed: at the
  // first EXIF segment's position, moved after the JFIF segment when that
  // came later (JFIF readers expect APP0 first).
  let exifAt: number | null = null;
  let jfifAt: number | null = null;
  let orientation: number | null = null;
  let afterMpf = false;
  let seenExif = false;
  let offset = 2;

  const finish = (rest: Buffer): Buffer => {
    parts.push(rest);
    if (exifAt !== null && orientation !== null && orientation !== 1) {
      const at = jfifAt !== null && jfifAt >= exifAt ? jfifAt + 1 : exifAt;
      parts.splice(at, 0, minimalExifSegment(orientation));
    }
    return Buffer.concat(parts);
  };

  while (offset < buffer.length) {
    if (buffer[offset] !== 0xff) malformed();
    // Fill bytes: any number of 0xFF may precede a marker.
    let markerOffset = offset;
    while (markerOffset < buffer.length && buffer[markerOffset] === 0xff) {
      markerOffset += 1;
    }
    if (markerOffset >= buffer.length) malformed();
    const marker = buffer[markerOffset];
    const segmentStart = markerOffset - 1;

    if (marker === EOI) {
      return finish(buffer.subarray(segmentStart));
    }
    // Standalone markers with no length field.
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      parts.push(buffer.subarray(segmentStart, markerOffset + 1));
      offset = markerOffset + 1;
      continue;
    }

    if (markerOffset + 3 > buffer.length) malformed();
    const length = buffer.readUInt16BE(markerOffset + 1);
    if (length < 2) malformed();
    const end = markerOffset + 1 + length;
    if (end > buffer.length) malformed();

    if (marker === SOS) {
      // The entropy-coded scan follows and runs to EOI; nothing after this
      // point is metadata, and walking it would mean parsing the scan.
      return finish(buffer.subarray(segmentStart));
    }

    const data = buffer.subarray(markerOffset + 3, end);
    const isExif = marker === APP1 && startsWith(data, EXIF_HEADER);
    // Browsers read orientation from the first EXIF segment and ignore any
    // later one, so only the first's counts — a second segment's orientation
    // carried over would turn an image the original drew upright.
    const firstExif = isExif && !seenExif;
    if (isExif) {
      seenExif = true;
    }
    if (afterMpf) {
      parts.push(
        isExif
          ? blankExifInPlace(buffer.subarray(segmentStart, end), firstExif)
          : buffer.subarray(segmentStart, end),
      );
    } else if (isExif) {
      // Several EXIF segments collapse into one minimal segment, carrying
      // the first segment's orientation.
      if (firstExif) {
        exifAt = parts.length;
        orientation = readExifOrientation(data.subarray(EXIF_HEADER.length));
      }
    } else if (
      (marker === APP1 &&
        XMP_HEADERS.some((header) => startsWith(data, header))) ||
      marker === APP13
    ) {
      // Dropped.
    } else {
      if (marker === APP0 && startsWith(data, JFIF_HEADER)) {
        jfifAt ??= parts.length;
      }
      if (marker === APP2 && startsWith(data, MPF_HEADER)) {
        afterMpf = true;
      }
      parts.push(buffer.subarray(segmentStart, end));
    }
    offset = end;
  }

  // No SOS and no EOI: not a decodable JPEG.
  return malformed();
}

/** Orientation (tag 0x0112) from IFD0 of a TIFF block, or null. */
function readExifOrientation(tiff: Buffer): number | null {
  if (tiff.length < 8) return null;
  const order = tiff.toString("latin1", 0, 2);
  const little = order === "II";
  if (!little && order !== "MM") return null;
  const u16 = (at: number) =>
    little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at);
  const u32 = (at: number) =>
    little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at);
  if (u16(2) !== 42) return null;
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return null;
  const count = u16(ifd);
  for (let index = 0; index < count; index += 1) {
    const entry = ifd + 2 + index * 12;
    if (entry + 12 > tiff.length) return null;
    // SHORT (type 3), one value, stored in the first two bytes of the field.
    if (u16(entry) === 0x0112 && u16(entry + 2) === 3) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : null;
    }
  }
  return null;
}

/**
 * An EXIF segment that may not change length (it sits after an MPF index),
 * with its tags erased: every byte after the "Exif" header is zeroed, so no
 * reader finds a TIFF in it at all. When it is the image's first EXIF segment
 * and its orientation is not the default, the minimal orientation-only TIFF
 * is written at the start of the zeroed payload instead, so the picture still
 * draws upright; if the segment is too short to hold one, which no real
 * encoder produces, it is left unchanged rather than drawn sideways.
 */
function blankExifInPlace(segment: Buffer, firstExif: boolean): Buffer {
  const payloadAt = 4 + EXIF_HEADER.length;
  const orientation = firstExif
    ? readExifOrientation(segment.subarray(payloadAt))
    : null;
  const tiff =
    orientation !== null && orientation !== 1
      ? minimalExifSegment(orientation).subarray(payloadAt)
      : Buffer.alloc(0);
  if (segment.length - payloadAt < tiff.length) {
    return segment;
  }
  const blanked = Buffer.from(segment);
  blanked.fill(0, payloadAt);
  tiff.copy(blanked, payloadAt);
  return blanked;
}

/** An APP1 segment holding a big-endian TIFF with IFD0 = { Orientation }. */
function minimalExifSegment(orientation: number): Buffer {
  const tiff = Buffer.alloc(8 + 2 + 12 + 4);
  tiff.write("MM", 0, "latin1");
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4); // IFD0 immediately after the header.
  tiff.writeUInt16BE(1, 8); // One entry.
  tiff.writeUInt16BE(0x0112, 10); // Orientation
  tiff.writeUInt16BE(3, 12); // SHORT
  tiff.writeUInt32BE(1, 14); // count
  tiff.writeUInt16BE(orientation, 18); // value, left-justified
  tiff.writeUInt32BE(0, 22); // no next IFD
  const payload = Buffer.concat([EXIF_HEADER, tiff]);
  const header = Buffer.alloc(4);
  header[0] = 0xff;
  header[1] = APP1;
  header.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([header, payload]);
}

// --- PNG --------------------------------------------------------------------

const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
]);
const PNG_DROPPED_CHUNKS = new Set(["eXIf", "tEXt", "iTXt", "zTXt"]);

/**
 * Apple's `iDOT` chunk records byte offsets into the image data for parallel
 * decoding, and Apple's decoder trusts them. Dropping any chunk shifts those
 * offsets, so `iDOT` goes too whenever anything else does; it is optional,
 * and a decoder without it decodes the ordinary way.
 */
const PNG_OFFSET_CHUNK = "iDOT";

function stripPng(buffer: Buffer): Buffer {
  if (!startsWith(buffer, PNG_SIGNATURE)) malformed();
  const chunks: { type: string; bytes: Buffer }[] = [];
  let dropped = false;
  let offset = PNG_SIGNATURE.length;
  while (offset < buffer.length) {
    if (offset + 12 > buffer.length) malformed();
    const length = buffer.readUInt32BE(offset);
    const type = buffer.toString("latin1", offset + 4, offset + 8);
    // length + type + data + crc
    const end = offset + 12 + length;
    if (end > buffer.length) malformed();
    if (PNG_DROPPED_CHUNKS.has(type)) {
      dropped = true;
    } else {
      chunks.push({ type, bytes: buffer.subarray(offset, end) });
    }
    offset = end;
    if (type === "IEND") {
      if (!dropped) return buffer;
      return Buffer.concat([
        PNG_SIGNATURE,
        ...chunks
          .filter((chunk) => chunk.type !== PNG_OFFSET_CHUNK)
          .map((chunk) => chunk.bytes),
      ]);
    }
  }
  return malformed();
}

// --- WebP -------------------------------------------------------------------

const VP8X_EXIF_FLAG = 0x08;
const VP8X_XMP_FLAG = 0x04;

function stripWebp(buffer: Buffer): Buffer {
  if (
    buffer.length < 12 ||
    buffer.toString("latin1", 0, 4) !== "RIFF" ||
    buffer.toString("latin1", 8, 12) !== "WEBP"
  ) {
    malformed();
  }
  const riffEnd = Math.min(buffer.length, 8 + buffer.readUInt32LE(4));
  const chunks: Buffer[] = [];
  let offset = 12;
  while (offset + 8 <= riffEnd) {
    const fourcc = buffer.toString("latin1", offset, offset + 4);
    const size = buffer.readUInt32LE(offset + 4);
    const padded = size + (size % 2);
    const end = offset + 8 + padded;
    if (offset + 8 + size > riffEnd) malformed();
    const chunk = buffer.subarray(offset, Math.min(end, riffEnd));
    if (fourcc === "EXIF" || fourcc === "XMP ") {
      // Dropped.
    } else if (fourcc === "VP8X") {
      if (size < 1) malformed();
      const copy = Buffer.from(chunk);
      copy[8] &= ~(VP8X_EXIF_FLAG | VP8X_XMP_FLAG);
      chunks.push(copy);
    } else {
      chunks.push(chunk);
    }
    offset = end;
  }
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write("RIFF", 0, "latin1");
  header.writeUInt32LE(4 + body.length, 4);
  header.write("WEBP", 8, "latin1");
  return Buffer.concat([header, body]);
}
