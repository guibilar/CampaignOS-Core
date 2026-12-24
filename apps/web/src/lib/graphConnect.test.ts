import { describe, expect, it } from "vitest";

import { canConnectEntities, connectionWindowKey } from "./graphConnect";

const entityIds = new Set(["ent-1", "ent-2"]);

describe("canConnectEntities", () => {
  it("accepts a drag between two real entities", () => {
    expect(canConnectEntities(entityIds, "ent-1", "ent-2")).toBe(true);
  });

  it("rejects a node dragged onto itself", () => {
    expect(canConnectEntities(entityIds, "ent-1", "ent-1")).toBe(false);
  });

  // A cluster anchor's id is a group id, never an entity id — there is nothing
  // behind it to point a relationship at.
  it("rejects a cluster anchor at either end", () => {
    expect(canConnectEntities(entityIds, "group:faction-1", "ent-2")).toBe(
      false,
    );
    expect(canConnectEntities(entityIds, "ent-1", "group:faction-1")).toBe(
      false,
    );
  });

  // KAN-134 withholds the very id the mutation would need.
  it("rejects a concealed placeholder at either end", () => {
    expect(canConnectEntities(entityIds, "concealed:rel-1", "ent-2")).toBe(
      false,
    );
    expect(canConnectEntities(entityIds, "ent-1", "concealed:rel-1")).toBe(
      false,
    );
  });

  it("rejects a missing endpoint", () => {
    expect(canConnectEntities(entityIds, null, "ent-2")).toBe(false);
    expect(canConnectEntities(entityIds, "ent-1", null)).toBe(false);
    expect(canConnectEntities(entityIds, undefined, undefined)).toBe(false);
  });
});

describe("connectionWindowKey", () => {
  it("gives each ordered pair its own key", () => {
    expect(connectionWindowKey("ent-1", "ent-2")).not.toBe(
      connectionWindowKey("ent-1", "ent-3"),
    );
  });

  // Source -> target and target -> source are two different relationships, so
  // they must not share a form window either.
  it("distinguishes the two directions of the same pair", () => {
    expect(connectionWindowKey("ent-1", "ent-2")).not.toBe(
      connectionWindowKey("ent-2", "ent-1"),
    );
  });

  it("is stable for the same drag", () => {
    expect(connectionWindowKey("ent-1", "ent-2")).toBe(
      connectionWindowKey("ent-1", "ent-2"),
    );
  });
});
