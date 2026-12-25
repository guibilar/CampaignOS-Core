import { existsSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

import { streamFile } from "./fileStream";
import jwt from "jsonwebtoken";
import { prisma, PrismaUserRepository } from "@campaignos/database";
import { type CampaignRole, UserId } from "@campaignos/domain";

import { readAuthCookie } from "./cookies";
import {
  resolveSessionUser,
  resolveUsableAccount,
  type TokenClaims,
} from "./session";
import { JWT_SECRET } from "../config/env";
import {
  ApiTokenService,
  isApiTokenValue,
} from "../modules/apiToken/application/ApiTokenService";
import { PrismaApiTokenRepository } from "../modules/apiToken/infrastructure/PrismaApiTokenRepository";
import { readPresentedCredential } from "./credential";
import {
  PrismaUploadOwnerLookup,
  type UploadOwner,
} from "../modules/sharedImages/infrastructure/PrismaUploadOwnerLookup";
import { mayReadUploadGate } from "../modules/sharedImages/application/uploadGate";

// Instantiated here rather than imported from context.ts: this route already
// talks to the database directly (for membership, below) instead of going
// through that module's service singletons, and the repository is stateless.
const userRepository = new PrismaUserRepository();
const apiTokenService = new ApiTokenService(new PrismaApiTokenRepository());
// The one list of "which record types own an upload directory", shared with
// SharedImageService so the two cannot answer that question differently.
export const uploadOwners = new PrismaUploadOwnerLookup();

const CONTENT_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  // Audio, written by LocalAudioStore. These have to be here rather than
  // falling through to application/octet-stream: this route sets
  // X-Content-Type-Options: nosniff, so a browser will not second-guess an
  // octet-stream into playable audio — an <audio> element pointed at one
  // simply fails.
  ".mp3": "audio/mpeg",
  ".m4a": "audio/mp4",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".weba": "audio/webm",
};

/** Whether a served file is audio, which changes both caching and ranging. */
function isAudioPath(path: string): boolean {
  return contentTypeFor(path).startsWith("audio/");
}

const UPLOADS_PREFIX = "/uploads/";

export function isUploadsRequest(url: string): boolean {
  return url.startsWith(UPLOADS_PREFIX);
}

/**
 * Resolves a request URL to an absolute path under uploadsDir, rejecting
 * any path that would traverse outside of it (e.g. via `..` segments).
 * Returns null when the resolved path escapes uploadsDir, or when the URL
 * carries malformed percent-encoding (decodeURIComponent would throw, and
 * this runs synchronously in the http request listener — an uncaught throw
 * there kills the process).
 */
export function resolveUploadPath(
  url: string,
  uploadsDir: string,
): string | null {
  const pathname = url.split("?", 1)[0];

  let relative: string;
  try {
    relative = decodeURIComponent(pathname.slice(UPLOADS_PREFIX.length));
  } catch {
    return null;
  }

  // A NUL can name no file on disk, and passed on it reaches the owner
  // lookup as a path segment Postgres refuses outright — a 500 for what is
  // simply a request for nothing.
  if (relative.includes("\0")) {
    return null;
  }

  const root = resolve(uploadsDir);
  const target = normalize(join(root, relative));

  if (target !== root && !target.startsWith(root + sep)) {
    return null;
  }

  return target;
}

/**
 * The first path segment after /uploads/ is always the id of the owning
 * record — the directory files get written under, per LocalImageStore.save.
 * Which record depends on the upload: an entityId for entity images, a
 * noteId for note attachments, a mapId for map images, a campaignId for a
 * theme background, or a userId for an avatar. PrismaUploadOwnerLookup is
 * what works out which, and what that implies for access.
 *
 * Derived from the **resolved** path rather than from the request URL, and
 * that is the whole point of the signature. Reading the raw URL's first
 * segment let the two disagree the moment a path traversed: for
 * `/uploads/campA/../campB/track.mp3`, resolveUploadPath normalizes to
 * campB's directory (legitimately inside uploadsDir, so it passes the escape
 * check) while the raw first segment still says `campA`. serveUpload then
 * authorized campA and served campB's bytes — defeating both the membership
 * check and an API token's campaign restriction for anyone who knew a target
 * filename. Resolving first means there is only one answer to "whose
 * directory is this".
 */
export function ownerIdFor(
  resolvedPath: string,
  uploadsDir: string,
): string | null {
  const root = resolve(uploadsDir);

  if (!resolvedPath.startsWith(root + sep)) {
    return null;
  }

  const [ownerId] = resolvedPath.slice(root.length + sep.length).split(sep);

  return ownerId || null;
}

/**
 * The stored `/uploads/<ownerId>/<file>` form of a resolved path — the shape
 * a record's image column holds, so a path read off disk can be matched
 * against one. Built from the resolved path for the same reason ownerIdFor
 * is.
 */
export function uploadUrlFor(
  resolvedPath: string,
  uploadsDir: string,
): string | null {
  const root = resolve(uploadsDir);

  if (!resolvedPath.startsWith(root + sep)) {
    return null;
  }

  return (
    UPLOADS_PREFIX +
    resolvedPath
      .slice(root.length + sep.length)
      .split(sep)
      .join("/")
  );
}

/**
 * The credential this request presented, if any.
 *
 * Shared with context.ts so the two entry points cannot disagree about what
 * counts as one — including that an API token is never honoured from a
 * cookie. That divergence is its own kind of bug.
 */
export function readCredential(req: IncomingMessage): string | null {
  return (
    readPresentedCredential({
      authorization: req.headers.authorization ?? null,
      cookie: req.headers.cookie ?? null,
      parseCookie: readAuthCookie,
    })?.value ?? null
  );
}

export function readTokenClaims(req: IncomingMessage): TokenClaims | null {
  const token = readCredential(req);

  if (!token) {
    return null;
  }

  try {
    const payload = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });

    if (
      typeof payload === "string" ||
      typeof payload.sub !== "string" ||
      typeof payload.iat !== "number"
    ) {
      return null;
    }

    // iatMs is the millisecond-resolution issued-at (see session.ts). Extract
    // it only when it's a valid number; tolerate its absence so legacy tokens
    // minted before the claim existed still authenticate and fall back to the
    // floored-second comparison in resolveSessionUser.
    const issuedAtMs =
      typeof payload.iatMs === "number" ? payload.iatMs : undefined;

    return { sub: payload.sub, issuedAt: payload.iat, issuedAtMs };
  } catch {
    return null;
  }
}

/**
 * Who a request is acting as, plus whatever the credential itself narrows
 * that down to.
 *
 * A valid credential is not enough on either path. There is no session
 * table, so revocation works by re-deriving the answer from the live rows on
 * every request: resolveSessionUser rejects banned and deleted users and any
 * JWT minted before sessionsValidFrom, and verifyToken rejects a revoked or
 * expired API token. Checking only the signature would leave this route
 * serving campaign images to an account the platform has already disowned. An API token may be restricted to a subset of its owner's
 * campaigns, and this route serves campaign content, so membership alone is
 * no longer the whole answer.
 */
export interface UploadRequester {
  userId: string;
  allowsCampaign(campaignId: string): boolean;
}

export async function getRequester(
  req: IncomingMessage,
): Promise<UploadRequester | null> {
  const credential = readCredential(req);

  if (!credential) {
    return null;
  }

  // API tokens. This branch has to exist for the same reason readTokenClaims
  // accepts the Authorization header at all: if the two entry points into
  // this system disagree about what counts as a credential, a token that
  // works for GraphQL renders every image as a broken link — and worse, the
  // next person to reconcile them may do it in the permissive direction.
  //
  // Deliberately no recordUsage() here, unlike the GraphQL path: a single
  // page can pull twenty images, and lastUsedAt is worth one write per
  // meaningful action, not per <img>.
  if (isApiTokenValue(credential)) {
    const apiToken = await apiTokenService.verifyToken(credential);

    if (!apiToken) {
      return null;
    }

    const user = resolveUsableAccount(
      await userRepository.findById(apiToken.UserId),
    );

    return user
      ? {
          userId: apiToken.UserId.toString(),
          allowsCampaign: (campaignId) => apiToken.allowsCampaign(campaignId),
        }
      : null;
  }

  const claims = readTokenClaims(req);

  if (!claims) {
    return null;
  }

  const user = await userRepository.findById(UserId.fromString(claims.sub));

  // A password-backed session is unrestricted by definition — it is the
  // account, so it reaches everything the account's memberships reach.
  return resolveSessionUser(user, claims)
    ? { userId: claims.sub, allowsCampaign: () => true }
    : null;
}

export async function isCampaignMember(
  campaignId: string,
  userId: string,
): Promise<boolean> {
  return (await membershipOf(campaignId, userId)) !== null;
}

/** The requester's membership of a campaign, or null when there is none. */
async function membershipOf(
  campaignId: string,
  userId: string,
): Promise<{ role: CampaignRole } | null> {
  const membership = await prisma.campaignMember.findUnique({
    where: { campaignId_userId: { campaignId, userId } },
  });

  return membership ? { role: membership.role as CampaignRole } : null;
}

async function mayReadOwner(
  owner: UploadOwner,
  requester: { userId: string; allowsCampaign(campaignId: string): boolean },
): Promise<boolean> {
  if (owner.kind === "avatar") {
    return true;
  }

  if (!requester.allowsCampaign(owner.campaignId)) {
    return false;
  }

  const membership = await membershipOf(owner.campaignId, requester.userId);

  if (!membership) {
    return false;
  }

  // A file whose record is hidden from this member is hidden with it. A
  // Storyteller who wants players to see such an image shares it, which goes
  // through a sealed grant on /shared-images and never reaches this check.
  return (
    owner.gate === undefined ||
    mayReadUploadGate(owner.gate, membership.role, requester.userId)
  );
}

export function contentTypeFor(path: string): string {
  return (
    CONTENT_TYPES[extname(path).toLowerCase()] ?? "application/octet-stream"
  );
}

export interface ByteRange {
  start: number;
  end: number;
}

/**
 * A single byte range from a Range header, resolved against the file's size.
 *
 * Returns `null` when the header is absent or is anything this route declines
 * to special-case — a unit other than bytes, or a multi-range request. Both
 * are legal for a server to answer with a plain 200, and neither is something
 * an <audio> element asks for. Returns `"unsatisfiable"` when the header is
 * well-formed but asks for bytes outside the file, which RFC 9110 requires be
 * answered with 416 rather than silently clamped.
 *
 * This exists because seeking is not optional for audio. Without a 206, Safari
 * refuses to play a media file at all, and no browser can scrub one — the
 * whole-file stream that serves images perfectly well is simply not enough
 * once the payload is something you move a playhead through.
 */
export function parseRange(
  header: string | undefined,
  size: number,
): ByteRange | "unsatisfiable" | null {
  if (!header) {
    return null;
  }

  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());

  if (!match) {
    return null;
  }

  const [, rawStart, rawEnd] = match;

  if (rawStart === "" && rawEnd === "") {
    return null;
  }

  // A suffix range ("bytes=-500") asks for the LAST n bytes, which is a
  // different thing from a start offset and is easy to get backwards.
  if (rawStart === "") {
    const suffixLength = Number(rawEnd);

    if (suffixLength === 0) {
      return "unsatisfiable";
    }

    return { start: Math.max(0, size - suffixLength), end: size - 1 };
  }

  const start = Number(rawStart);

  if (start >= size) {
    return "unsatisfiable";
  }

  // An open-ended range ("bytes=1000-") runs to the end of the file. A closed
  // one is clamped to it, since a client may legitimately ask for more than
  // remains.
  const end = rawEnd === "" ? size - 1 : Math.min(Number(rawEnd), size - 1);

  return end < start ? "unsatisfiable" : { start, end };
}

/**
 * A validator for a stored file, from the two things a stat already gives us.
 *
 * Strong rather than weak: these files are immutable in practice — every
 * writer names its output with a fresh uuid and nothing rewrites one in place
 * — so a matching size and mtime really does mean byte-identical content, and
 * a strong validator is what a client needs before it may reuse a cached
 * *range* rather than only a whole body.
 */
export function etagFor(stats: { size: number; mtimeMs: number }): string {
  return `"${stats.size.toString(16)}-${Math.floor(stats.mtimeMs).toString(16)}"`;
}

/**
 * Whether an `If-None-Match` header claims the client already holds this
 * exact entity.
 *
 * Weak comparison, which is what RFC 9110 specifies for this header
 * (§13.1.2): `W/"x"` and `"x"` are a match here even though they would not be
 * for `If-Range`. The list form and `*` are both legal and both appear in the
 * wild, so neither is treated as a parse failure.
 */
export function etagMatches(header: string | undefined, etag: string): boolean {
  if (!header) {
    return false;
  }

  return header
    .split(",")
    .map((candidate) => candidate.trim().replace(/^W\//, ""))
    .some((candidate) => candidate === "*" || candidate === etag);
}

export async function serveUpload(
  req: IncomingMessage,
  res: ServerResponse,
  uploadsDir: string,
): Promise<void> {
  const url = req.url ?? "";

  // Authenticate before touching the filesystem.
  //
  // Probing existence first turned this route into an existence oracle: an
  // unauthenticated caller got 404 for a path that isn't there and 401 for one
  // that is, so guessing entity/note/map/campaign/user ids off /uploads/<id>/…
  // confirmed which records exist and which files hang off them — without ever
  // presenting a credential. Answering identically (401) either way removes
  // the distinction, and the 403 below still keeps existence hidden from an
  // authenticated non-member.
  //
  // It also matters for load: existsSync/statSync are synchronous calls in the
  // http request listener, and running them before authentication let anyone
  // on the internet drive one blocking stat per request.
  const requester = await getRequester(req);

  if (!requester) {
    res.writeHead(401);
    res.end("Unauthorized");
    return;
  }

  const path = resolveUploadPath(url, uploadsDir);
  // Off the resolved path, never the raw url — see ownerIdFor. A traversal
  // that stays inside uploadsDir is a legal path to a different owner's
  // directory, and authorizing the segment the caller typed rather than the
  // one being read is exactly how that becomes a cross-campaign read.
  const ownerId = path ? ownerIdFor(path, uploadsDir) : null;

  if (!path || !ownerId) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  const owner = await uploadOwners.findOwner(
    ownerId,
    uploadUrlFor(path, uploadsDir) ?? undefined,
  );

  // An avatar needs no further check: getRequester has already established a
  // live, non-revoked credential on a usable account, and that is the same
  // bar User.avatarUrl clears in GraphQL.
  //
  // Campaign content needs two: the account must be a member, and the
  // credential must be allowed to reach that campaign. A campaign-restricted
  // API token fails the second even though its owner passes the first —
  // mirroring the check requireCampaignMember runs for GraphQL.
  //
  // Decided before the filesystem is consulted, so someone refused the file
  // gets the same 403 whether or not it exists: stat-then-authorize answered
  // 404 for a missing file and 403 for a present one, telling an
  // authenticated non-member which files a campaign holds.
  if (!owner || !(await mayReadOwner(owner, requester))) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  // One stat, reused for the size below: the comment above is explicit that
  // these synchronous calls sit in the http request listener, so a second one
  // per request is exactly the cost it warns about.
  const stats = existsSync(path) ? statSync(path) : null;

  if (!stats?.isFile()) {
    res.writeHead(404);
    res.end("Not found");
    return;
  }

  const isAudio = isAudioPath(path);
  const headers: Record<string, string> = {
    "Content-Type": contentTypeFor(path),
    // The type above is derived from the stored extension, which comes from
    // the uploader's declared MIME. LocalImageStore and LocalAudioStore both
    // sniff the bytes to keep those honest, but nosniff means a mismatch that
    // ever got through still cannot be re-interpreted as script by a browser.
    "X-Content-Type-Options": "nosniff",
    // Every response here is campaign content behind a membership check, so
    // it must not land in a *shared* cache that would serve it on to someone
    // who never passed that check. `private` is what buys that, and it is
    // enough on its own.
    //
    // Images stay no-store as they always have. Audio cannot afford to: a
    // looping ambience track re-fetched on every pass is megabytes per loop,
    // per listener, for bytes the browser just had.
    //
    // `no-cache` rather than a max-age, though. Both let the browser keep the
    // bytes; the difference is that a max-age lets it *use* them without
    // asking, which puts a window between losing access to a campaign and
    // stopping being able to play its audio — the length of that max-age.
    // `no-cache` means "keep it, but ask first", so every playback runs the
    // membership check above and a still-authorized listener pays a 304
    // instead of a re-download. Revocation is immediate and the bandwidth win
    // survives; the cost is one small conditional request per loop.
    "Cache-Control": isAudio ? "private, no-cache" : "private, no-store",
  };

  const size = stats.size;

  // Advertised only for audio: it is what tells a browser it may seek, and
  // there is no reason to invite range requests for a portrait.
  if (!isAudio) {
    // The length lets a reader with a size limit refuse before the first byte.
    res.writeHead(200, { ...headers, "Content-Length": String(size) });
    streamFile(res, path);
    return;
  }

  headers["Accept-Ranges"] = "bytes";
  // The validator that makes `no-cache` cheap. Emitted only for audio: an
  // image is no-store, so it is never held to be revalidated and a validator
  // for it would be answering a question nothing asks.
  headers["ETag"] = etagFor(stats);

  // Before the Range header is looked at, which is the order RFC 9110 §13.2.1
  // requires: a conditional that already holds makes the range moot, and a
  // client that sends both is asking "has this changed, and if so give me
  // these bytes" — not "give me these bytes regardless".
  //
  // Reached only after the membership check above, which is the whole point:
  // a revalidation is a fresh authorization, so a member removed since the
  // bytes were cached gets 403 here rather than a 304 blessing what they
  // already hold.
  if (etagMatches(req.headers["if-none-match"], headers["ETag"])) {
    res.writeHead(304, headers);
    res.end();
    return;
  }

  const range = parseRange(req.headers.range, size);

  if (range === "unsatisfiable") {
    res.writeHead(416, {
      ...headers,
      "Content-Range": `bytes */${size}`,
    });
    res.end();
    return;
  }

  if (!range) {
    res.writeHead(200, { ...headers, "Content-Length": String(size) });
    streamFile(res, path);
    return;
  }

  res.writeHead(206, {
    ...headers,
    "Content-Range": `bytes ${range.start}-${range.end}/${size}`,
    "Content-Length": String(range.end - range.start + 1),
  });
  streamFile(res, path, { start: range.start, end: range.end });
}
