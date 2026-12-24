import { Writable } from "node:stream";

/**
 * A ServerResponse-shaped sink that keeps what was written instead of sending
 * it.
 *
 * The uploads route is a node:http handler: it answers by calling writeHead
 * and piping a file into a ServerResponse, and there is no version of it that
 * returns a value. Rather than fork it — two copies of a route that decides
 * who may read campaign images is exactly the kind of duplication this whole
 * design avoids — the response is captured and turned into a Response
 * afterwards.
 */
export class CapturingResponse extends Writable {
  statusCode = 200;
  headersSent = false;
  private readonly headers: Record<string, string> = {};
  private readonly chunks: Buffer[] = [];

  writeHead(status: number, headers?: Record<string, string>): this {
    this.statusCode = status;
    this.headersSent = true;
    Object.assign(this.headers, headers ?? {});

    return this;
  }

  override _write(
    chunk: Buffer | string,
    _encoding: BufferEncoding,
    callback: (error?: Error | null) => void,
  ): void {
    this.chunks.push(Buffer.from(chunk));
    callback();
  }

  /**
   * Resolves once the response is complete.
   *
   * The timeout is a deadlock guard rather than a policy: a source stream that
   * errors mid-pipe unpipes without ending the destination, so "wait for
   * finish" on its own could hold an HTTP handler open forever. Losing a
   * truncated image beats never answering.
   */
  finished(timeoutMs = 30_000): Promise<void> {
    if (this.writableEnded) {
      return Promise.resolve();
    }

    return new Promise<void>((resolve) => {
      const done = (): void => {
        clearTimeout(timer);
        resolve();
      };

      const timer = setTimeout(done, timeoutMs);

      // Unref'd so a pending guard cannot hold the process open on shutdown.
      timer.unref?.();
      this.once("finish", done);
      this.once("close", done);
      this.once("error", done);
    });
  }

  toResponse(): Response {
    const body = Buffer.concat(this.chunks);

    return new Response(body.length > 0 ? new Uint8Array(body) : null, {
      status: this.statusCode,
      headers: this.headers,
    });
  }
}
