import { describe, expect, it } from "vitest";

import { UserId } from "../user";
import { AdminAuditEntry } from "./AdminAuditEntry";
import { AdminAuditEntryId } from "./AdminAuditEntryId";

/**
 * This aggregate had no tests, which is a poor fit for the one class in the
 * package whose entire purpose is to be trustworthy after the fact.
 */
describe("AdminAuditEntry", () => {
  const actorUserId = UserId.create();
  const targetUserId = UserId.create();

  it("records the actor, action and target", () => {
    const entry = AdminAuditEntry.create({
      actorUserId,
      action: "BAN_USER",
      targetUserId,
    });

    expect(entry.ActorUserId).toBe(actorUserId);
    expect(entry.Action).toBe("BAN_USER");
    expect(entry.TargetUserId).toBe(targetUserId);
    expect(entry.CreatedAt).toBeInstanceOf(Date);
  });

  it("accepts a null actor, for system-initiated actions", () => {
    const entry = AdminAuditEntry.create({
      actorUserId: null,
      action: "PROMOTE_TO_SYSADMIN",
      targetUserId,
    });

    expect(entry.ActorUserId).toBeNull();
  });

  it("defaults the optional fields to null rather than undefined", () => {
    const entry = AdminAuditEntry.create({ actorUserId, action: "BAN_USER" });

    expect(entry.TargetUserId).toBeNull();
    expect(entry.TargetType).toBeNull();
    expect(entry.TargetId).toBeNull();
    expect(entry.Metadata).toBeNull();
    expect(entry.Ip).toBeNull();
  });

  it("exposes no mutator — the log is append-only by construction", () => {
    const entry = AdminAuditEntry.create({ actorUserId, action: "BAN_USER" });
    const prototype = Object.getPrototypeOf(entry) as object;

    // Methods only — every accessor on this class is a getter, and those are
    // own property names too.
    const mutators = Object.entries(Object.getOwnPropertyDescriptors(prototype))
      .filter(([name]) => name !== "constructor")
      .filter(([, descriptor]) => typeof descriptor.value === "function")
      .map(([name]) => name);

    expect(mutators).toEqual([]);
  });

  // The class documents itself as immutable because "a log that the audited
  // role can edit after the fact isn't evidence of anything" — and then
  // returned the live metadata object, which any caller could rewrite.
  it("copies metadata on read, so a reader cannot rewrite the record", () => {
    const entry = AdminAuditEntry.create({
      actorUserId,
      action: "BAN_USER",
      metadata: { reason: "spam" },
    });

    const metadata = entry.Metadata!;
    metadata.reason = "no reason at all";
    delete metadata.other;

    expect(entry.Metadata).toEqual({ reason: "spam" });
  });

  it("round-trips through rehydrate unchanged", () => {
    const id = AdminAuditEntryId.create();
    const createdAt = new Date("2026-01-02T03:04:05.000Z");

    const entry = AdminAuditEntry.rehydrate({
      id,
      actorUserId,
      action: "UNBAN_USER",
      targetUserId,
      targetType: "User",
      targetId: targetUserId.toString(),
      metadata: { note: "appeal upheld" },
      ip: "203.0.113.7",
      createdAt,
    });

    expect(entry.Id).toBe(id);
    expect(entry.Action).toBe("UNBAN_USER");
    expect(entry.TargetType).toBe("User");
    expect(entry.Metadata).toEqual({ note: "appeal upheld" });
    expect(entry.Ip).toBe("203.0.113.7");
    expect(entry.CreatedAt).toBe(createdAt);
  });
});
