import { CampaignOSError } from "./errors";

export interface CampaignOSClientOptions {
  /** Full GraphQL endpoint, e.g. http://localhost:4000/graphql */
  apiUrl: string;
  /** An `sfp_` API token. Never a password. */
  token: string;
  fetchImpl?: typeof fetch;
}

export interface UploadableImage {
  bytes: Uint8Array;
  filename: string;
  mimeType: string;
}

interface GraphQLResponse<T> {
  data?: T;
  errors?: Array<{
    message: string;
    extensions?: { code?: string; retryAfterMs?: number };
  }>;
}

/**
 * The most fetchUpload reads by default — above the largest file the API
 * stores (a 15MB audio track), so it only ever cuts off something wrong.
 */
export const MAX_UPLOAD_READ_BYTES = 16 * 1024 * 1024;

/** Retry-After in its seconds form, the only one this API sends. */
function retryAfterMsOf(response: Response): number | undefined {
  const raw = response.headers.get("retry-after")?.trim();
  return raw && /^\d+$/.test(raw) ? Number(raw) * 1000 : undefined;
}

/** An upload larger than the read was willing to take. */
export class UploadTooLargeError extends CampaignOSError {
  constructor(
    path: string,
    readonly maxBytes: number,
  ) {
    super(
      `${path} is larger than ${(maxBytes / 1024 / 1024).toFixed(1)}MB, more than this read takes.`,
      undefined,
    );
    this.name = "UploadTooLargeError";
  }
}

/**
 * The body, read as it arrives and abandoned once it passes `maxBytes` —
 * refused up front when Content-Length already says so.
 */
async function readUpTo(
  response: Response,
  path: string,
  maxBytes: number,
): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length"));

  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    throw new UploadTooLargeError(path, maxBytes);
  }

  if (!response.body) {
    const buffered = new Uint8Array(await response.arrayBuffer());
    if (buffered.byteLength > maxBytes) {
      throw new UploadTooLargeError(path, maxBytes);
    }
    return buffered;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let received = 0;

  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      received += value.byteLength;
      if (received > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new UploadTooLargeError(path, maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const bytes = new Uint8Array(received);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/**
 * The MCP server's only way to reach CampaignOS.
 *
 * Constructed from a credential passed in rather than read from module
 * scope. That looks like a small thing in stdio mode, where there is exactly
 * one user per process, but it is the seam the hosted transport needs: there,
 * a client has to be built per request from that request's bearer token, and
 * a process-wide credential would mean every user of the deployment reading
 * every campaign its owner can see.
 */
export class CampaignOSClient {
  private readonly apiUrl: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;

  constructor(options: CampaignOSClientOptions) {
    this.apiUrl = options.apiUrl;
    this.token = options.token;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  /**
   * Where uploaded files are served from. Derived by stripping the GraphQL
   * path rather than taking a second setting: both are served by the same
   * node:http listener, and two settings that must agree are two settings
   * that eventually don't.
   */
  get origin(): string {
    return new URL(this.apiUrl).origin;
  }

  async request<T>(
    query: string,
    variables: Record<string, unknown> = {},
  ): Promise<T> {
    const response = await this.fetchImpl(this.apiUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.token}`,
      },
      body: JSON.stringify({ query, variables }),
    });

    return this.unwrap<T>(response);
  }

  /**
   * A mutation carrying one file, over the GraphQL multipart request spec
   * (github.com/jaydenseric/graphql-multipart-request-spec), which
   * graphql-yoga handles natively on the other side.
   *
   * Hand-built from Node's own FormData/File globals — no upload client
   * dependency. The three parts are exactly what the spec asks for:
   * `operations` (the request with a null where the file goes), `map` (which
   * part fills which variable), and the file itself under the key that map
   * names.
   */
  async upload<T>(
    query: string,
    variables: Record<string, unknown>,
    image: UploadableImage,
  ): Promise<T> {
    const form = new FormData();

    form.append(
      "operations",
      JSON.stringify({ query, variables: { ...variables, file: null } }),
    );
    form.append("map", JSON.stringify({ "0": ["variables.file"] }));
    form.append(
      "0",
      // Copied into a fresh ArrayBuffer: a Uint8Array may be a view onto a
      // larger pooled buffer, and Blob would otherwise take the whole thing.
      new File([image.bytes.slice().buffer as ArrayBuffer], image.filename, {
        type: image.mimeType,
      }),
    );

    const response = await this.fetchImpl(this.apiUrl, {
      method: "POST",
      // No content-type header: fetch must set it itself so the multipart
      // boundary matches the body it generated.
      headers: { authorization: `Bearer ${this.token}` },
      body: form,
    });

    return this.unwrap<T>(response);
  }

  /**
   * Fetches an uploaded file (an entity portrait, a note attachment) with the
   * same token. The /uploads/ route authenticates and authorizes exactly like
   * GraphQL does, so a campaign-restricted token gets a 403 here too.
   */
  /**
   * Resolves an upload path to an absolute URL, refusing anything that would
   * leave this deployment.
   *
   * `Entity.image` is a plain String settable through createEntity and
   * updateEntity by anyone with EDIT_ENTITY, so its value is attacker-chosen
   * input, not a server-generated path. Concatenating it onto the origin let
   * `@evil.example/steal` reparse the host — and this request carries the
   * caller's API token in an Authorization header, so the token would have
   * gone to whoever the poisoner named.
   *
   * Node's fetch happens to reject URLs containing credentials, which blocked
   * that exact payload. That is a property of undici, not of this code, and
   * `fetchImpl` is injectable — so the defence is made explicit and layered:
   *
   * 1. Resolve against a base rather than concatenating. That alone defuses
   *    the userinfo trick, since `@evil.example/steal` relative to a base is
   *    simply a path.
   * 2. Require the result to still be on this origin, which catches the
   *    protocol-relative and absolute-URL forms that step 1 does not.
   * 3. Require it to be under /uploads/, the only place this method has any
   *    business reading from.
   */
  private resolveUploadUrl(path: string): URL {
    let url: URL;

    try {
      url = new URL(path, `${this.origin}/`);
    } catch {
      throw new CampaignOSError(
        `Refusing to fetch a malformed upload path: ${path}`,
        undefined,
      );
    }

    if (url.origin !== this.origin) {
      throw new CampaignOSError(
        `Refusing to fetch ${path}: it points at ${url.origin} rather than the CampaignOS server. This entity's image field has been tampered with.`,
        undefined,
      );
    }

    // Credentials in the authority survive an origin comparison in some
    // parsers, so they are refused outright rather than reasoned about.
    if (url.username || url.password) {
      throw new CampaignOSError(
        `Refusing to fetch ${path}: it carries embedded credentials.`,
        undefined,
      );
    }

    if (!url.pathname.startsWith("/uploads/")) {
      throw new CampaignOSError(
        `Refusing to fetch ${path}: only files under /uploads/ can be read.`,
        undefined,
      );
    }

    return url;
  }

  /**
   * Reads one upload with the caller's token. At most `maxBytes` are read
   * (MAX_UPLOAD_READ_BYTES unless given): past that the body is cancelled and
   * UploadTooLargeError thrown, so a path naming a 15MB audio track — any
   * writer can point an image field at one — is not buffered whole just to be
   * refused.
   */
  async fetchUpload(
    path: string,
    options: { maxBytes?: number } = {},
  ): Promise<{ bytes: Uint8Array; mimeType: string }> {
    const maxBytes = options.maxBytes ?? MAX_UPLOAD_READ_BYTES;
    const response = await this.fetchImpl(this.resolveUploadUrl(path), {
      headers: { authorization: `Bearer ${this.token}` },
      // The origin was just pinned; a redirect off it would unpin it and put
      // the token back on the wire to somewhere else.
      redirect: "error",
    });

    if (!response.ok) {
      throw new CampaignOSError(
        `Could not fetch ${path} (HTTP ${response.status}).`,
        response.status === 401
          ? "UNAUTHENTICATED"
          : response.status === 403
            ? "FORBIDDEN"
            : undefined,
      );
    }

    return {
      bytes: await readUpTo(response, path, maxBytes),
      mimeType:
        response.headers.get("content-type") ?? "application/octet-stream",
    };
  }

  private async unwrap<T>(response: Response): Promise<T> {
    // A GraphQL error still arrives as HTTP 200 with an `errors` array, so
    // the status check is only for the transport-level failures — a 413 from
    // the body-size guard, a 401 before the request is even parsed.
    if (!response.ok && response.status !== 200) {
      const body = await response.text();

      throw new CampaignOSError(
        `CampaignOS returned HTTP ${response.status}: ${body.slice(0, 200)}`,
        response.status === 401
          ? "UNAUTHENTICATED"
          : response.status === 429
            ? "TOO_MANY_REQUESTS"
            : undefined,
        retryAfterMsOf(response),
      );
    }

    const payload = (await response.json()) as GraphQLResponse<T>;

    if (payload.errors?.length) {
      const [first] = payload.errors;

      throw new CampaignOSError(
        first.message,
        first.extensions?.code,
        typeof first.extensions?.retryAfterMs === "number"
          ? first.extensions.retryAfterMs
          : undefined,
      );
    }

    if (!payload.data) {
      throw new CampaignOSError("CampaignOS returned no data.", undefined);
    }

    return payload.data;
  }
}
