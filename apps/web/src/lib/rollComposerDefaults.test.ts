import { describe, expect, it } from "vitest";

import {
  canRollAnyCharacter,
  defaultRollEntityId,
  filterRollableCharacters,
  resolveRollSession,
} from "./rollComposerDefaults";

describe("canRollAnyCharacter", () => {
  it("allows writer roles", () => {
    expect(canRollAnyCharacter("OWNER")).toBe(true);
    expect(canRollAnyCharacter("STORYTELLER")).toBe(true);
    expect(canRollAnyCharacter("CO_STORYTELLER")).toBe(true);
  });

  it("denies players and unknown roles", () => {
    expect(canRollAnyCharacter("PLAYER")).toBe(false);
    expect(canRollAnyCharacter(undefined)).toBe(false);
  });
});

describe("filterRollableCharacters", () => {
  const characters = [
    { id: "a", ownerUserId: "user-1" },
    { id: "b", ownerUserId: "user-2" },
    { id: "c", ownerUserId: null },
  ];

  it("keeps every character for a writer role", () => {
    expect(
      filterRollableCharacters(characters, "STORYTELLER", "user-1"),
    ).toEqual(characters);
  });

  it("keeps only the player's own characters", () => {
    expect(filterRollableCharacters(characters, "PLAYER", "user-1")).toEqual([
      { id: "a", ownerUserId: "user-1" },
    ]);
  });
});

describe("defaultRollEntityId", () => {
  const characters = [{ id: "a" }, { id: "b" }];

  it("defaults a writer to no character rather than guessing one", () => {
    expect(defaultRollEntityId(characters, "OWNER")).toBe("");
  });

  it("defaults a player to their first character", () => {
    expect(defaultRollEntityId(characters, "PLAYER")).toBe("a");
  });

  it("falls back to no character when a player owns none", () => {
    expect(defaultRollEntityId([], "PLAYER")).toBe("");
  });
});

describe("resolveRollSession", () => {
  const live = (id: string, sessionNumber: number, visibility = "PUBLIC") => ({
    id,
    sessionNumber,
    status: "IN_PROGRESS",
    visibility,
  });

  it("returns no session with none in progress", () => {
    expect(resolveRollSession(undefined).session).toBeUndefined();
    expect(
      resolveRollSession([
        { id: "s1", sessionNumber: 1, status: "FINALIZED" },
        { id: "s2", sessionNumber: 2, status: "PLANNED" },
      ]).session,
    ).toBeUndefined();
  });

  it("picks the only in-progress session, private or not", () => {
    expect(
      resolveRollSession([live("s6", 6, "PRIVATE")]).session,
    ).toMatchObject({ id: "s6" });
    expect(
      resolveRollSession([live("s6", 6, "PRIVATE")], { isWriter: true }),
    ).toMatchObject({ session: { id: "s6" }, needsChoice: false });
  });

  // A player in the private side scene rolling there must not have the roll
  // filed into the public session, where the whole table would read it.
  it("sends a non-writer's roll to the private scene they attend", () => {
    expect(
      resolveRollSession([live("s5", 5), live("s6", 6, "PRIVATE")]).session,
    ).toMatchObject({ id: "s6" });
  });

  it("falls back to the newest public session for a non-writer", () => {
    expect(
      resolveRollSession([live("s3", 3), live("s5", 5)]).session,
    ).toMatchObject({ id: "s5" });
  });

  it("asks a writer to choose between several live sessions", () => {
    const resolved = resolveRollSession(
      [live("s5", 5), live("s6", 6, "PRIVATE")],
      { isWriter: true },
    );
    expect(resolved.session).toBeUndefined();
    expect(resolved.needsChoice).toBe(true);
    expect(resolved.liveSessions.map((session) => session.id)).toEqual([
      "s6",
      "s5",
    ]);
  });

  it("uses a writer's choice while it is still live", () => {
    expect(
      resolveRollSession([live("s5", 5), live("s6", 6, "PRIVATE")], {
        isWriter: true,
        chosenId: "s5",
      }),
    ).toMatchObject({ session: { id: "s5" }, needsChoice: false });
    expect(
      resolveRollSession([live("s5", 5), live("s7", 7)], {
        isWriter: true,
        chosenId: "s6",
      }).needsChoice,
    ).toBe(true);
  });
});
