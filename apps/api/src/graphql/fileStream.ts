import { createReadStream } from "node:fs";
import type { ReadStream } from "node:fs";
import type { ServerResponse } from "node:http";

/**
 * Streams a file into a response, tearing both ends down together.
 *
 * A bare `createReadStream(path).pipe(res)` does neither: a client that
 * aborts — every seek in an audio scrub cancels an in-flight range request —
 * leaves the read stream paused with its descriptor open for the life of the
 * process, and an open failure (the file deleted between the stat and the
 * open, or EMFILE once those leaks pile up) is an unhandled `error` event
 * that takes the whole API down with it.
 */
export function streamFile(
  res: ServerResponse,
  path: string,
  range?: { start: number; end: number },
): ReadStream {
  const stream = range ? createReadStream(path, range) : createReadStream(path);

  stream.on("error", () => res.destroy());
  res.on("close", () => stream.destroy());
  stream.pipe(res);

  return stream;
}
