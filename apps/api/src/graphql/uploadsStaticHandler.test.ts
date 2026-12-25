import { describe, expect, it, vi, beforeEach } from "vitest";
import { join, resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";

const jwtVerify = vi.fn();
vi.mock("jsonwebtoken", () => ({
  default: { verify: (...a: unknown[]) => jwtVerify(...a) },
}));

const entityFindUnique = vi.fn();
const noteFindUnique = vi.fn();
const eventFindUnique = vi.fn();
const mapFindUnique = vi.fn();
const mapFindFirst = vi.fn();
const campaignFindUnique = vi.fn();
const campaignMemberFindUnique = vi.fn();
const userFindUnique = vi.fn();
const userFindById = vi.fn();
vi.mock("@campaignos/database", () => ({
  prisma: {
    // The owner lookup reads entities and notes with findFirst (it filters
    // out soft-deleted rows); the mocks keep their findUnique names.
    entity: { findFirst: (...a: unknown[]) => entityFindUnique(...a) },
    note: { findFirst: (...a: unknown[]) => noteFindUnique(...a) },
    event: { findUnique: (...a: unknown[]) => eventFindUnique(...a) },
    map: {
      findUnique: (...a: unknown[]) => mapFindUnique(...a),
      findFirst: (...a: unknown[]) => mapFindFirst(...a),
    },
    campaign: { findUnique: (...a: unknown[]) => campaignFindUnique(...a) },
    campaignMember: {
      findUnique: (...a: unknown[]) => campaignMemberFindUnique(...a),
    },
    // Avatars are looked up with findFirst too (deleted accounts own nothing).
    user: { findFirst: (...a: unknown[]) => userFindUnique(...a) },
  },
  PrismaUserRepository: class {
    findById(...a: unknown[]) {
      return userFindById(...a);
    }
  },
}));

vi.mock("../config/env", () => ({ JWT_SECRET: "test-secret" }));

const existsSync = vi.fn();
const statSync = vi.fn();
const pipe = vi.fn();
const createReadStream = vi.fn(() => ({ pipe, on: vi.fn() }));
vi.mock("node:fs", () => ({
  existsSync: (...a: unknown[]) => existsSync(...a),
  statSync: (...a: unknown[]) => statSync(...a),
  createReadStream: (...a: unknown[]) => createReadStream(...a),
}));

const {
  contentTypeFor,
  isUploadsRequest,
  ownerIdFor,
  parseRange,
  resolveUploadPath,
  serveUpload,
} = await import("./uploadsStaticHandler");

function makeReq(
  url: string,
  cookie?: string,
  extraHeaders: Record<string, string> = {},
): IncomingMessage {
  return {
    url,
    headers: { cookie, ...extraHeaders },
  } as unknown as IncomingMessage;
}

function makeRes(): ServerResponse & {
  writeHead: ReturnType<typeof vi.fn>;
  end: ReturnType<typeof vi.fn>;
} {
  return {
    writeHead: vi.fn(),
    end: vi.fn(),
    on: vi.fn(),
  } as unknown as ServerResponse & {
    writeHead: ReturnType<typeof vi.fn>;
    end: ReturnType<typeof vi.fn>;
  };
}

/**
 * Uploads are campaign content behind a membership check, so every served
 * response carries nosniff and a private, no-store cache directive
 * alongside its type.
 */
function servedHeaders(contentType: string): Record<string, unknown> {
  return {
    "Content-Length": expect.any(String),
    "Content-Type": contentType,
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "private, no-store",
  };
}

// Resolved, so the root is absolute on every platform: on Windows a bare
// "/srv/..." gains the current drive when the handler resolves it.
const uploadsDir = resolve("/srv/campaignos/uploads");

const NOW_SECONDS = Math.floor(Date.now() / 1000);

/**
 * Structural stand-in for a domain User. resolveSessionUser only reads these
 * three members, and building a real one would mean naming every unrelated
 * column just to assert on session validity.
 */
function activeUser(
  overrides: {
    banned?: boolean;
    deleted?: boolean;
    sessionsValidFrom?: Date;
  } = {},
) {
  return {
    isBanned: () => overrides.banned ?? false,
    isDeleted: () => overrides.deleted ?? false,
    SessionsValidFrom: overrides.sessionsValidFrom ?? new Date(0),
  };
}

/** The owner-lookup row for a PUBLIC, unowned entity in `campaignId`. */
function publicEntity(campaignId: string) {
  return { campaignId, visibility: "PUBLIC", ownerUserId: null };
}

/** The owner-lookup row for a SHARED note by someone else in `campaignId`. */
function sharedNote(campaignId: string) {
  return {
    campaignId,
    authorId: "author-1",
    visibility: "SHARED",
    recipients: [],
  };
}

describe("isUploadsRequest", () => {
  it("matches paths under /uploads/", () => {
    expect(isUploadsRequest("/uploads/entity-1/a.png")).toBe(true);
  });

  it("rejects other paths", () => {
    expect(isUploadsRequest("/graphql")).toBe(false);
  });
});

describe("resolveUploadPath", () => {
  it("resolves a normal path under uploadsDir", () => {
    const resolved = resolveUploadPath("/uploads/entity-1/a.png", uploadsDir);

    expect(resolved).toBe(join(uploadsDir, "entity-1", "a.png"));
  });

  it("rejects traversal outside uploadsDir", () => {
    const resolved = resolveUploadPath("/uploads/../../etc/passwd", uploadsDir);

    expect(resolved).toBeNull();
  });

  // A NUL names no file and used to reach the owner lookup, where Postgres
  // refused it with a 500.
  it.each(["/uploads/%00x/a.png", "/uploads/entity-1/a%00.png"])(
    "rejects an encoded NUL (%s)",
    (url) => {
      expect(resolveUploadPath(url, uploadsDir)).toBeNull();
    },
  );

  it("rejects traversal encoded within a segment", () => {
    const resolved = resolveUploadPath(
      "/uploads/entity-1/..%2f..%2fetc%2fpasswd",
      uploadsDir,
    );

    expect(resolved).toBeNull();
  });

  it("returns null instead of throwing on malformed percent-encoding", () => {
    expect(
      resolveUploadPath("/uploads/entity-1/%zz.png", uploadsDir),
    ).toBeNull();
    expect(resolveUploadPath("/uploads/%", uploadsDir)).toBeNull();
  });

  it("ignores a query string", () => {
    const resolved = resolveUploadPath(
      "/uploads/entity-1/a.png?v=123",
      uploadsDir,
    );

    expect(resolved).toBe(join(uploadsDir, "entity-1", "a.png"));
  });
});

describe("contentTypeFor", () => {
  it("maps known extensions", () => {
    expect(contentTypeFor("/a/b.png")).toBe("image/png");
    expect(contentTypeFor("/a/b.JPG")).toBe("image/jpeg");
  });

  // Without these, nosniff means an <audio> element pointed at the file
  // simply fails: the browser will not second-guess an octet-stream.
  it("maps the audio extensions LocalAudioStore writes", () => {
    expect(contentTypeFor("/a/b.mp3")).toBe("audio/mpeg");
    expect(contentTypeFor("/a/b.m4a")).toBe("audio/mp4");
    expect(contentTypeFor("/a/b.ogg")).toBe("audio/ogg");
    expect(contentTypeFor("/a/b.wav")).toBe("audio/wav");
    expect(contentTypeFor("/a/b.weba")).toBe("audio/webm");
  });

  it("falls back to octet-stream for unknown extensions", () => {
    expect(contentTypeFor("/a/b.exe")).toBe("application/octet-stream");
  });
});

describe("parseRange", () => {
  it("returns null when there is no Range header", () => {
    expect(parseRange(undefined, 1000)).toBeNull();
  });

  it("resolves a closed range", () => {
    expect(parseRange("bytes=0-99", 1000)).toEqual({ start: 0, end: 99 });
  });

  it("runs an open-ended range to the end of the file", () => {
    expect(parseRange("bytes=900-", 1000)).toEqual({ start: 900, end: 999 });
  });

  // A suffix range asks for the LAST n bytes, not for a start offset — the
  // easiest part of this to get backwards.
  it("resolves a suffix range from the end", () => {
    expect(parseRange("bytes=-100", 1000)).toEqual({ start: 900, end: 999 });
  });

  it("clamps a suffix longer than the file", () => {
    expect(parseRange("bytes=-5000", 1000)).toEqual({ start: 0, end: 999 });
  });

  it("clamps an end beyond the file", () => {
    expect(parseRange("bytes=0-5000", 1000)).toEqual({ start: 0, end: 999 });
  });

  it("reports a start past the end of the file as unsatisfiable", () => {
    expect(parseRange("bytes=1000-", 1000)).toBe("unsatisfiable");
    expect(parseRange("bytes=2000-3000", 1000)).toBe("unsatisfiable");
  });

  it("reports a zero-length suffix as unsatisfiable", () => {
    expect(parseRange("bytes=-0", 1000)).toBe("unsatisfiable");
  });

  it("reports a reversed range as unsatisfiable", () => {
    expect(parseRange("bytes=500-100", 1000)).toBe("unsatisfiable");
  });

  // Both are legal to answer with a plain 200, and neither is something an
  // <audio> element asks for.
  it("declines multi-range and non-byte units", () => {
    expect(parseRange("bytes=0-99,200-299", 1000)).toBeNull();
    expect(parseRange("items=0-99", 1000)).toBeNull();
    expect(parseRange("bytes=-", 1000)).toBeNull();
    expect(parseRange("garbage", 1000)).toBeNull();
  });
});

describe("ownerIdFor", () => {
  const UPLOADS = resolve("/srv/uploads");
  // Everything here goes through resolveUploadPath first, exactly as
  // serveUpload does — the owner id is a property of the file being read, not
  // of the string the caller typed.
  const ownerIdForUrl = (url: string) => {
    const path = resolveUploadPath(url, UPLOADS);

    return path ? ownerIdFor(path, UPLOADS) : null;
  };

  it("extracts the first path segment as the owner id", () => {
    expect(ownerIdForUrl("/uploads/entity-1/a.png")).toBe("entity-1");
  });

  it("ignores a query string", () => {
    expect(ownerIdForUrl("/uploads/entity-1/a.png?v=1")).toBe("entity-1");
  });

  it("percent-decodes the segment, as the resolved path does", () => {
    expect(ownerIdForUrl("/uploads/entity%2D1/a.png")).toBe("entity-1");
  });

  // The regression that motivated resolving first. Every one of these reads a
  // file in campaign-b's directory, so every one of them must authorize as
  // campaign-b — returning "campaign-a" here is a cross-campaign read, since
  // serveUpload feeds this id straight into the membership check.
  it.each([
    "/uploads/campaign-a/../campaign-b/track.mp3",
    "/uploads/campaign-a/%2e%2e/campaign-b/track.mp3",
    "/uploads/campaign-a/..%2fcampaign-b%2ftrack.mp3",
    "/uploads/campaign-a/./../campaign-b/track.mp3",
  ])("names the directory actually read, not the one typed (%s)", (url) => {
    expect(resolveUploadPath(url, UPLOADS)).toBe(
      join(UPLOADS, "campaign-b", "track.mp3"),
    );
    expect(ownerIdForUrl(url)).toBe("campaign-b");
  });

  it("returns null for a path that is the uploads root itself", () => {
    expect(ownerIdFor(UPLOADS, UPLOADS)).toBeNull();
  });

  it("returns null for a path outside the uploads root", () => {
    expect(ownerIdFor(resolve("/etc/passwd"), UPLOADS)).toBeNull();
  });
});

describe("serveUpload", () => {
  beforeEach(() => {
    existsSync.mockReset().mockReturnValue(true);
    // size and mtimeMs are what the ETag is built from, so they have to be
    // real numbers here or every conditional test compares "NaN" to itself.
    statSync.mockReset().mockReturnValue({
      isFile: () => true,
      size: 4096,
      mtimeMs: 1_700_000_000_000,
    });
    createReadStream.mockClear();
    pipe.mockClear();
    jwtVerify.mockReset();
    entityFindUnique.mockReset();
    noteFindUnique.mockReset();
    eventFindUnique.mockReset().mockResolvedValue(null);
    campaignFindUnique.mockReset();
    mapFindUnique.mockReset().mockResolvedValue(null);
    mapFindFirst.mockReset().mockResolvedValue(null);
    campaignMemberFindUnique.mockReset();
    userFindUnique.mockReset().mockResolvedValue(null);
    userFindById.mockReset().mockResolvedValue(activeUser());
  });

  it("returns 404 when the file doesn't exist on disk", async () => {
    // Authenticated and allowed: the 404 branch sits behind both the session
    // check and the owner check, so only someone who may read the file ever
    // learns it is missing (see the existence-oracle tests below).
    jwtVerify.mockReturnValue({ sub: "user-1", iat: NOW_SECONDS });
    entityFindUnique.mockResolvedValue(publicEntity("campaign-1"));
    campaignMemberFindUnique.mockResolvedValue({
      campaignId: "campaign-1",
      userId: "user-1",
    });
    existsSync.mockReturnValue(false);
    const req = makeReq("/uploads/entity-1/a.png", "token=abc");
    const res = makeRes();

    await serveUpload(req, res, uploadsDir);

    expect(res.writeHead).toHaveBeenCalledWith(404);
  });

  it("returns 401 when there's no valid session cookie", async () => {
    const req = makeReq("/uploads/entity-1/a.png");
    const res = makeRes();

    await serveUpload(req, res, uploadsDir);

    expect(res.writeHead).toHaveBeenCalledWith(401);
  });

  /**
   * The route used to stat the file before authenticating, so an anonymous
   * caller got 404 for a path that isn't there and 401 for one that is —
   * enough to enumerate which entity/note/map/campaign/user ids have uploads
   * without ever presenting a credential. Every anonymous request must now
   * look identical from the outside, and must not touch the disk at all.
   */
  describe("existence oracle", () => {
    it("answers 401 identically whether or not the file exists", async () => {
      const missing = makeRes();
      existsSync.mockReturnValue(false);
      await serveUpload(
        makeReq("/uploads/entity-1/a.png"),
        missing,
        uploadsDir,
      );

      const present = makeRes();
      existsSync.mockReturnValue(true);
      await serveUpload(
        makeReq("/uploads/entity-1/a.png"),
        present,
        uploadsDir,
      );

      expect(missing.writeHead.mock.calls).toEqual(
        present.writeHead.mock.calls,
      );
      expect(missing.end.mock.calls).toEqual(present.end.mock.calls);
      expect(present.writeHead).toHaveBeenCalledWith(401);
    });

    it("does not stat the filesystem for an unauthenticated request", async () => {
      // existsSync/statSync are synchronous calls inside the http request
      // listener; reaching them without a credential let anyone drive one
      // blocking stat per request.
      await serveUpload(
        makeReq("/uploads/entity-1/a.png"),
        makeRes(),
        uploadsDir,
      );

      expect(existsSync).not.toHaveBeenCalled();
      expect(statSync).not.toHaveBeenCalled();
    });

    it("answers 401 rather than 404 for a traversal attempt", async () => {
      const res = makeRes();

      await serveUpload(makeReq("/uploads/../../etc/passwd"), res, uploadsDir);

      // Still refused — resolveUploadPath returns null and the 404 branch is
      // simply never reached, because the caller never authenticated.
      expect(res.writeHead).toHaveBeenCalledWith(401);
      expect(pipe).not.toHaveBeenCalled();
    });
  });

  // A signature check alone would pass every case below: the token is
  // intact and unexpired. Uploads have to re-derive the session from the
  // user row the same way GraphQL requests do, or a ban stops applying to
  // this route for the remaining life of the token.
  describe("session revocation", () => {
    function memberOfOwningCampaign() {
      jwtVerify.mockReturnValue({ sub: "user-1", iat: NOW_SECONDS });
      entityFindUnique.mockResolvedValue(publicEntity("campaign-1"));
      campaignMemberFindUnique.mockResolvedValue({
        campaignId: "campaign-1",
        userId: "user-1",
      });
    }

    it("returns 401 for a banned user holding a valid token", async () => {
      memberOfOwningCampaign();
      userFindById.mockResolvedValue(activeUser({ banned: true }));
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/entity-1/a.png", "token=abc"),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(401);
      expect(pipe).not.toHaveBeenCalled();
    });

    it("returns 401 for a deleted user holding a valid token", async () => {
      memberOfOwningCampaign();
      userFindById.mockResolvedValue(activeUser({ deleted: true }));
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/entity-1/a.png", "token=abc"),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(401);
    });

    // What a password reset or email change leaves behind: the old token is
    // still signed and unexpired, but predates sessionsValidFrom.
    it("returns 401 for a token issued before sessionsValidFrom", async () => {
      memberOfOwningCampaign();
      userFindById.mockResolvedValue(
        activeUser({ sessionsValidFrom: new Date((NOW_SECONDS + 60) * 1000) }),
      );
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/entity-1/a.png", "token=abc"),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(401);
    });

    it("returns 401 when the user row is gone entirely", async () => {
      memberOfOwningCampaign();
      userFindById.mockResolvedValue(null);
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/entity-1/a.png", "token=abc"),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(401);
    });

    // Parity with GraphQL, which accepts either credential.
    it("accepts a Bearer token as well as the cookie", async () => {
      memberOfOwningCampaign();
      const req = {
        url: "/uploads/entity-1/a.png",
        headers: { authorization: "Bearer abc" },
      } as unknown as IncomingMessage;
      const res = makeRes();

      await serveUpload(req, res, uploadsDir);

      expect(res.writeHead).toHaveBeenCalledWith(
        200,
        servedHeaders("image/png"),
      );
    });
  });

  // Events joined this chain when they gained an image column. Without the
  // lookup the path resolves to nothing and every event image 403s — exactly
  // how avatars and map images once silently broke, per resolveUploadOwner's
  // own comment.
  describe("an event's image", () => {
    function eventOwnedBy(campaignId: string, visibility = "PUBLIC") {
      jwtVerify.mockReturnValue({ sub: "user-1", iat: NOW_SECONDS });
      entityFindUnique.mockResolvedValue(null);
      noteFindUnique.mockResolvedValue(null);
      eventFindUnique.mockResolvedValue({ campaignId, visibility });
    }

    it("is served to a member of the owning campaign", async () => {
      eventOwnedBy("campaign-1");
      campaignMemberFindUnique.mockResolvedValue({
        campaignId: "campaign-1",
        userId: "user-1",
      });
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/event-1/scene.png", "token=abc"),
        res,
        uploadsDir,
      );

      expect(eventFindUnique).toHaveBeenCalledWith({
        where: { id: "event-1" },
        select: { campaignId: true, visibility: true },
      });
      expect(pipe).toHaveBeenCalled();
    });

    // Events start PUBLIC, so players hold the path from before the event was
    // hidden; hiding the event must take its picture with it.
    it("is refused to a PLAYER once the event is Storyteller only", async () => {
      eventOwnedBy("campaign-1", "STORYTELLER");
      campaignMemberFindUnique.mockResolvedValue({
        campaignId: "campaign-1",
        userId: "user-1",
        role: "PLAYER",
      });
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/event-1/scene.png", "token=abc"),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(403);
      expect(pipe).not.toHaveBeenCalled();
    });

    it("is still served to a STORYTELLER when the event is hidden", async () => {
      eventOwnedBy("campaign-1", "STORYTELLER");
      campaignMemberFindUnique.mockResolvedValue({
        campaignId: "campaign-1",
        userId: "user-1",
        role: "STORYTELLER",
      });
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/event-1/scene.png", "token=abc"),
        res,
        uploadsDir,
      );

      expect(pipe).toHaveBeenCalled();
    });

    it("is refused to a non-member", async () => {
      eventOwnedBy("campaign-1");
      campaignMemberFindUnique.mockResolvedValue(null);
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/event-1/scene.png", "token=abc"),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(403);
      expect(pipe).not.toHaveBeenCalled();
    });
  });

  it("returns 403 when the requester isn't a member of the owning campaign", async () => {
    jwtVerify.mockReturnValue({ sub: "user-1", iat: NOW_SECONDS });
    entityFindUnique.mockResolvedValue(publicEntity("campaign-1"));
    campaignMemberFindUnique.mockResolvedValue(null);
    const req = makeReq("/uploads/entity-1/a.png", "token=abc");
    const res = makeRes();

    await serveUpload(req, res, uploadsDir);

    expect(res.writeHead).toHaveBeenCalledWith(403);
    expect(pipe).not.toHaveBeenCalled();
  });

  /**
   * The route resolves the path and authorizes the owner id separately, so
   * they have to be derived from the same thing. They were not: the path was
   * normalized (collapsing `..`) while the owner id came off the raw url, and
   * `/uploads/campaign-a/../campaign-b/x.mp3` therefore authorized campaign-a
   * and streamed campaign-b's bytes. The traversal stays inside uploadsDir, so
   * the escape check never fires — the only thing standing between a member of
   * any campaign and another campaign's files was knowing a filename.
   */
  describe("traversal into another owner's directory", () => {
    function memberOfCampaignAOnly() {
      jwtVerify.mockReturnValue({ sub: "user-1", iat: NOW_SECONDS });
      entityFindUnique.mockResolvedValue(null);
      noteFindUnique.mockResolvedValue(null);
      campaignFindUnique.mockImplementation(
        async ({ where }: { where: { id: string } }) => ({ id: where.id }),
      );
      campaignMemberFindUnique.mockImplementation(
        async ({
          where,
        }: {
          where: { campaignId_userId: { campaignId: string } };
        }) =>
          where.campaignId_userId.campaignId === "campaign-a"
            ? { campaignId: "campaign-a", userId: "user-1" }
            : null,
      );
    }

    it.each([
      "/uploads/campaign-a/../campaign-b/track.mp3",
      "/uploads/campaign-a/%2e%2e/campaign-b/track.mp3",
      "/uploads/campaign-a/..%2fcampaign-b%2ftrack.mp3",
    ])("refuses %s and never streams the file", async (url) => {
      memberOfCampaignAOnly();
      const res = makeRes();

      await serveUpload(makeReq(url, "token=abc"), res, uploadsDir);

      expect(res.writeHead).toHaveBeenCalledWith(403);
      expect(pipe).not.toHaveBeenCalled();
      // The membership question asked must be about the directory actually
      // being read. Asking about campaign-a here is the bug itself.
      expect(campaignMemberFindUnique).toHaveBeenCalledWith({
        where: {
          campaignId_userId: { campaignId: "campaign-b", userId: "user-1" },
        },
      });
    });

    it("still serves a member their own campaign's file", async () => {
      memberOfCampaignAOnly();
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/campaign-a/track.mp3", "token=abc"),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything());
      expect(pipe).toHaveBeenCalled();
    });
  });

  it("returns 403 when the owner id doesn't resolve to any entity, note, or campaign", async () => {
    jwtVerify.mockReturnValue({ sub: "user-1", iat: NOW_SECONDS });
    entityFindUnique.mockResolvedValue(null);
    noteFindUnique.mockResolvedValue(null);
    campaignFindUnique.mockResolvedValue(null);
    const req = makeReq("/uploads/deleted-1/a.png", "token=abc");
    const res = makeRes();

    await serveUpload(req, res, uploadsDir);

    expect(res.writeHead).toHaveBeenCalledWith(403);
  });

  it("serves the file when the requester is a campaign member", async () => {
    jwtVerify.mockReturnValue({ sub: "user-1", iat: NOW_SECONDS });
    entityFindUnique.mockResolvedValue(publicEntity("campaign-1"));
    campaignMemberFindUnique.mockResolvedValue({
      campaignId: "campaign-1",
      userId: "user-1",
    });
    const req = makeReq("/uploads/entity-1/a.png", "token=abc");
    const res = makeRes();

    await serveUpload(req, res, uploadsDir);

    expect(res.writeHead).toHaveBeenCalledWith(200, servedHeaders("image/png"));
    expect(pipe).toHaveBeenCalledWith(res);
  });

  it("falls back to the note when the owner id isn't an entity", async () => {
    jwtVerify.mockReturnValue({ sub: "user-1", iat: NOW_SECONDS });
    entityFindUnique.mockResolvedValue(null);
    noteFindUnique.mockResolvedValue(sharedNote("campaign-2"));
    campaignMemberFindUnique.mockResolvedValue({
      campaignId: "campaign-2",
      userId: "user-1",
    });
    const req = makeReq("/uploads/note-1/a.png", "token=abc");
    const res = makeRes();

    await serveUpload(req, res, uploadsDir);

    expect(res.writeHead).toHaveBeenCalledWith(200, servedHeaders("image/png"));
  });

  it("falls back to treating the owner id as a campaign id (map image)", async () => {
    jwtVerify.mockReturnValue({ sub: "user-1", iat: NOW_SECONDS });
    entityFindUnique.mockResolvedValue(null);
    noteFindUnique.mockResolvedValue(null);
    campaignFindUnique.mockResolvedValue({ id: "campaign-3" });
    campaignMemberFindUnique.mockResolvedValue({
      campaignId: "campaign-3",
      userId: "user-1",
    });
    const req = makeReq("/uploads/campaign-3/a.png", "token=abc");
    const res = makeRes();

    await serveUpload(req, res, uploadsDir);

    expect(res.writeHead).toHaveBeenCalledWith(200, servedHeaders("image/png"));
  });

  // uploadMapImage saves under the Map's id, and uploadAvatar under the
  // User's. Neither was resolvable, so both 403'd — failing closed, but it
  // also meant these two authorization paths had never actually run.
  describe("owners that are not entities, notes or campaigns", () => {
    it("serves a map image to a member of the map's campaign", async () => {
      jwtVerify.mockReturnValue({ sub: "user-1", iat: NOW_SECONDS });
      entityFindUnique.mockResolvedValue(null);
      noteFindUnique.mockResolvedValue(null);
      mapFindUnique.mockResolvedValue({
        campaignId: "campaign-4",
        visibility: "PUBLIC",
      });
      campaignMemberFindUnique.mockResolvedValue({
        campaignId: "campaign-4",
        userId: "user-1",
      });
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/map-1/a.png", "token=abc"),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(
        200,
        servedHeaders("image/png"),
      );
    });

    it("refuses a map image to a non-member of the map's campaign", async () => {
      jwtVerify.mockReturnValue({ sub: "user-1", iat: NOW_SECONDS });
      entityFindUnique.mockResolvedValue(null);
      noteFindUnique.mockResolvedValue(null);
      mapFindUnique.mockResolvedValue({
        campaignId: "campaign-4",
        visibility: "PUBLIC",
      });
      campaignMemberFindUnique.mockResolvedValue(null);
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/map-1/a.png", "token=abc"),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(403);
      expect(pipe).not.toHaveBeenCalled();
    });

    it("refuses a Storyteller-only map's image to a player", async () => {
      jwtVerify.mockReturnValue({ sub: "user-1", iat: NOW_SECONDS });
      entityFindUnique.mockResolvedValue(null);
      noteFindUnique.mockResolvedValue(null);
      mapFindUnique.mockResolvedValue({
        campaignId: "campaign-4",
        visibility: "STORYTELLER",
      });
      campaignMemberFindUnique.mockResolvedValue({
        campaignId: "campaign-4",
        userId: "user-1",
        role: "PLAYER",
      });
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/map-1/a.png", "token=abc"),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(403);
      expect(pipe).not.toHaveBeenCalled();
    });

    it("serves a Storyteller-only map's image to a Storyteller", async () => {
      jwtVerify.mockReturnValue({ sub: "user-1", iat: NOW_SECONDS });
      entityFindUnique.mockResolvedValue(null);
      noteFindUnique.mockResolvedValue(null);
      mapFindUnique.mockResolvedValue({
        campaignId: "campaign-4",
        visibility: "STORYTELLER",
      });
      campaignMemberFindUnique.mockResolvedValue({
        campaignId: "campaign-4",
        userId: "user-1",
        role: "STORYTELLER",
      });
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/map-1/a.png", "token=abc"),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(
        200,
        servedHeaders("image/png"),
      );
    });

    // Avatars appear in member lists, session attendees and the SysAdmin
    // user table, so the viewer routinely shares no campaign with the
    // owner. Any live session is the bar, matching User.avatarUrl.
    it("serves an avatar to any authenticated user sharing no campaign", async () => {
      jwtVerify.mockReturnValue({ sub: "user-1", iat: NOW_SECONDS });
      entityFindUnique.mockResolvedValue(null);
      noteFindUnique.mockResolvedValue(null);
      campaignFindUnique.mockResolvedValue(null);
      userFindUnique.mockResolvedValue({ id: "user-2" });
      campaignMemberFindUnique.mockResolvedValue(null);
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/user-2/a.png", "token=abc"),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(
        200,
        servedHeaders("image/png"),
      );
    });

    it("still refuses an avatar to a revoked session", async () => {
      jwtVerify.mockReturnValue({ sub: "user-1", iat: NOW_SECONDS });
      userFindUnique.mockResolvedValue({ id: "user-2" });
      userFindById.mockResolvedValue(activeUser({ banned: true }));
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/user-2/a.png", "token=abc"),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(401);
      expect(pipe).not.toHaveBeenCalled();
    });
  });

  /**
   * Audio is cached where an image is not — a looping ambience track
   * re-fetched every pass is megabytes per loop, per listener. What it must
   * not do is let a browser *use* those bytes without asking, because the gap
   * between losing access to a campaign and losing the ability to play its
   * audio would then be however long the freshness lifetime was.
   *
   * `no-cache` plus a validator is what gets both: the bytes stay in the
   * listener's own cache, but every playback comes back through the
   * membership check above and pays a 304 rather than a re-download.
   */
  /**
   * A record hidden after players loaded its file keeps the same file path,
   * so membership alone went on serving it to anyone who kept the URL. The
   * file now follows the owning record's own read rule.
   */
  describe("files gated by their record's visibility", () => {
    function member(role: string, userId = "user-1") {
      jwtVerify.mockReturnValue({ sub: userId, iat: NOW_SECONDS });
      campaignMemberFindUnique.mockResolvedValue({
        campaignId: "campaign-1",
        userId,
        role,
      });
    }

    async function statusFor(url: string): Promise<number> {
      const res = makeRes();
      await serveUpload(makeReq(url, "token=abc"), res, uploadsDir);
      return res.writeHead.mock.calls[0][0] as number;
    }

    it("refuses a Storyteller-only NPC's portrait to a player", async () => {
      member("PLAYER");
      entityFindUnique.mockResolvedValue({
        campaignId: "campaign-1",
        visibility: "STORYTELLER",
        ownerUserId: null,
      });

      expect(await statusFor("/uploads/entity-1/a.png")).toBe(403);
      expect(pipe).not.toHaveBeenCalled();
    });

    it("serves that portrait to the Storyteller", async () => {
      member("STORYTELLER");
      entityFindUnique.mockResolvedValue({
        campaignId: "campaign-1",
        visibility: "STORYTELLER",
        ownerUserId: null,
      });

      expect(await statusFor("/uploads/entity-1/a.png")).toBe(200);
    });

    it("serves a hidden PC's portrait to the player who owns it", async () => {
      member("PLAYER", "player-1");
      entityFindUnique.mockResolvedValue({
        campaignId: "campaign-1",
        visibility: "PRIVATE",
        ownerUserId: "player-1",
      });

      expect(await statusFor("/uploads/entity-1/a.png")).toBe(200);
    });

    it("refuses a PRIVATE note's attachment to a player who did not write it", async () => {
      member("PLAYER");
      noteFindUnique.mockResolvedValue({
        campaignId: "campaign-1",
        authorId: "author-1",
        visibility: "PRIVATE",
        recipients: [],
      });

      expect(await statusFor("/uploads/note-1/a.png")).toBe(403);
    });

    it("serves a PRIVATE note's attachment to its author", async () => {
      member("PLAYER", "author-1");
      noteFindUnique.mockResolvedValue({
        campaignId: "campaign-1",
        authorId: "author-1",
        visibility: "PRIVATE",
        recipients: [],
      });

      expect(await statusFor("/uploads/note-1/a.png")).toBe(200);
    });

    it("serves a handout's attachment to its recipient and nobody else", async () => {
      const handout = {
        campaignId: "campaign-1",
        authorId: "author-1",
        visibility: "TARGETED",
        recipients: [{ userId: "recipient-1" }],
      };
      noteFindUnique.mockResolvedValue(handout);

      member("PLAYER", "recipient-1");
      expect(await statusFor("/uploads/note-1/a.png")).toBe(200);

      member("PLAYER", "other-1");
      expect(await statusFor("/uploads/note-1/a.png")).toBe(403);
    });

    // Maps created before each map had an id kept their image under the
    // campaign's directory, so the campaign owns the path but the map's
    // visibility still decides who reads it.
    it("gates a pre-KAN-52 map image stored under the campaign's id", async () => {
      member("PLAYER");
      entityFindUnique.mockResolvedValue(null);
      noteFindUnique.mockResolvedValue(null);
      campaignFindUnique.mockResolvedValue({ id: "campaign-1" });
      mapFindFirst.mockResolvedValue({ visibility: "STORYTELLER" });

      expect(await statusFor("/uploads/campaign-1/old-map.png")).toBe(403);
      expect(mapFindFirst).toHaveBeenCalledWith({
        where: {
          campaignId: "campaign-1",
          imageUrl: "/uploads/campaign-1/old-map.png",
        },
        select: { visibility: true },
      });
    });

    it("still serves the campaign's own background to a player", async () => {
      member("PLAYER");
      entityFindUnique.mockResolvedValue(null);
      noteFindUnique.mockResolvedValue(null);
      campaignFindUnique.mockResolvedValue({ id: "campaign-1" });
      mapFindFirst.mockResolvedValue(null);

      expect(await statusFor("/uploads/campaign-1/background.png")).toBe(200);
    });

    // Refusal is decided before the disk is read, so someone refused a file
    // cannot tell whether it exists.
    it("answers a refused request identically whether or not the file exists", async () => {
      member("PLAYER");
      entityFindUnique.mockResolvedValue({
        campaignId: "campaign-1",
        visibility: "STORYTELLER",
        ownerUserId: null,
      });

      existsSync.mockReturnValue(true);
      const present = await statusFor("/uploads/entity-1/a.png");
      existsSync.mockReturnValue(false);
      const missing = await statusFor("/uploads/entity-1/missing.png");

      expect(present).toBe(403);
      expect(missing).toBe(403);
      expect(existsSync).not.toHaveBeenCalled();
    });
  });

  describe("audio revalidation", () => {
    const ETAG = '"1000-18bcfe56800"';

    function memberWithAudio() {
      jwtVerify.mockReturnValue({ sub: "user-1", iat: NOW_SECONDS });
      entityFindUnique.mockResolvedValue(null);
      noteFindUnique.mockResolvedValue(null);
      campaignFindUnique.mockResolvedValue({ id: "campaign-1" });
      campaignMemberFindUnique.mockResolvedValue({
        campaignId: "campaign-1",
        userId: "user-1",
      });
    }

    it("serves audio as revalidate-always, with a validator", async () => {
      memberWithAudio();
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/campaign-1/track.mp3", "token=abc"),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(
        200,
        expect.objectContaining({
          "Content-Type": "audio/mpeg",
          "Cache-Control": "private, no-cache",
          ETag: ETAG,
        }),
      );
      expect(pipe).toHaveBeenCalled();
    });

    it("answers a matching validator with 304 and no body", async () => {
      memberWithAudio();
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/campaign-1/track.mp3", "token=abc", {
          "if-none-match": ETAG,
        }),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(
        304,
        expect.objectContaining({ ETag: ETAG }),
      );
      expect(pipe).not.toHaveBeenCalled();
    });

    // The property the whole change is for. A cached copy buys nothing once
    // the membership is gone, because using it still costs a request that
    // re-derives the answer.
    it("refuses a revalidation from someone no longer in the campaign", async () => {
      memberWithAudio();
      campaignMemberFindUnique.mockResolvedValue(null);
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/campaign-1/track.mp3", "token=abc", {
          "if-none-match": ETAG,
        }),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(403);
      expect(res.writeHead).not.toHaveBeenCalledWith(304, expect.anything());
    });

    it("serves the bytes when the validator no longer matches", async () => {
      memberWithAudio();
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/campaign-1/track.mp3", "token=abc", {
          "if-none-match": '"stale-etag"',
        }),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(200, expect.anything());
      expect(pipe).toHaveBeenCalled();
    });

    // RFC 9110 §13.1.2 specifies weak comparison for If-None-Match, and a
    // client may send a list or `*`.
    it.each([
      ["a weak form of the same validator", `W/${ETAG}`],
      ["a list containing it", `"other", ${ETAG}`],
      ["a wildcard", "*"],
    ])("treats %s as a match", async (_why, header) => {
      memberWithAudio();
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/campaign-1/track.mp3", "token=abc", {
          "if-none-match": header,
        }),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(304, expect.anything());
    });

    // §13.2.1: a conditional that already holds makes the range moot. A
    // client sending both is asking "has this changed, and if so send these
    // bytes" — answering 206 would resend bytes it already has.
    it("prefers the conditional over a Range header", async () => {
      memberWithAudio();
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/campaign-1/track.mp3", "token=abc", {
          "if-none-match": ETAG,
          range: "bytes=0-99",
        }),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(304, expect.anything());
    });

    // Images are no-store, so they are never held to be revalidated and a
    // validator for one would answer a question nothing asks.
    it("leaves images uncached and unvalidated", async () => {
      jwtVerify.mockReturnValue({ sub: "user-1", iat: NOW_SECONDS });
      entityFindUnique.mockResolvedValue(publicEntity("campaign-1"));
      campaignMemberFindUnique.mockResolvedValue({
        campaignId: "campaign-1",
        userId: "user-1",
      });
      const res = makeRes();

      await serveUpload(
        makeReq("/uploads/entity-1/a.png", "token=abc"),
        res,
        uploadsDir,
      );

      expect(res.writeHead).toHaveBeenCalledWith(
        200,
        servedHeaders("image/png"),
      );
    });
  });
});
