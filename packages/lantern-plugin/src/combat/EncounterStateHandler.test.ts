import { beforeEach, describe, expect, it } from "vitest";
import type {
  PluginStateStore,
  PluginStateViewer,
} from "@campaignos/plugin-sdk";
import { EncounterStateHandler } from "./EncounterStateHandler";
import type { Encounter } from "./encounter";

const STORYTELLER = { userId: "gm", isWriter: true };
const PLAYER: PluginStateViewer = {
  canSeeEntity: (id) => id !== "secret",
  seesHiddenContent: false,
};

function memoryStore(): PluginStateStore {
  let state: string | null = null;
  return {
    load: async () => state,
    save: async (_campaign, _key, next) => {
      state = next;
    },
    clear: async () => {
      state = null;
    },
    modify: async (_campaign, _key, mutate) => {
      state = mutate(state) ?? state;
      return state;
    },
  };
}

const spawn = (entityId: string, extra: object = {}) => ({
  entityId,
  entityType: "Lantern NPC",
  name: entityId,
  count: 1,
  ...extra,
});

let handler: EncounterStateHandler;

async function call(method: string, args: object = {}, actor = STORYTELLER) {
  const json = await handler.invoke("c", method, JSON.stringify(args), actor);
  return json === null ? null : (JSON.parse(json) as Encounter);
}

async function asPlayer(): Promise<Encounter> {
  const state = await handler.load("c");
  return JSON.parse(handler.redactForViewer(state, PLAYER)!) as Encounter;
}

const ids = (encounter: Encounter | null) =>
  encounter!.participants.map((p) => p.combatantId);

beforeEach(() => {
  handler = new EncounterStateHandler({
    store: memoryStore(),
    entities: {
      entityIdsIn: async (_campaign, wanted) =>
        wanted.filter((id) => id !== "foreign"),
      entityIdsOwnedBy: async () => [],
    },
  });
});

describe("turn order", () => {
  it("counts a round when the order wraps", async () => {
    await call("start", { spawns: [spawn("a"), spawn("b")] });
    expect(await call("advanceTurn")).toMatchObject({
      round: 1,
      currentIndex: 1,
    });
    expect(await call("advanceTurn")).toMatchObject({
      round: 2,
      currentIndex: 0,
    });
  });

  it("advances once when two clients end the same turn", async () => {
    const started = await call("start", { spawns: [spawn("a"), spawn("b")] });
    const turn = { expectedRound: 1, expectedCombatantId: ids(started)[0] };
    await call("advanceTurn", turn);
    expect(await call("advanceTurn", turn)).toMatchObject({ currentIndex: 1 });
  });

  it("keeps the turn with the acting combatant through a reorder", async () => {
    const [a, b] = ids(
      await call("start", { spawns: [spawn("a"), spawn("b")] }),
    );
    expect(
      await call("reorderParticipants", { combatantIds: [b, a] }),
    ).toMatchObject({ currentIndex: 1 });
    await expect(
      call("reorderParticipants", { combatantIds: [a, a] }),
    ).rejects.toThrow("exactly the current set");
  });

  it("passes the turn on when the acting combatant leaves", async () => {
    const [a, b, c] = ids(
      await call("start", { spawns: [spawn("a"), spawn("b"), spawn("c")] }),
    );
    await call("advanceTurn");
    expect(await call("removeParticipant", { combatantId: a })).toMatchObject({
      currentIndex: 0,
      round: 1,
    });
    await call("advanceTurn");
    expect(await call("removeParticipant", { combatantId: c })).toMatchObject({
      currentIndex: 0,
      round: 2,
    });
    await expect(call("removeParticipant", { combatantId: b })).rejects.toThrow(
      "End the combat",
    );
  });
});

describe("vigor", () => {
  it("keeps both of two hits that were computed from the same read", async () => {
    const [id] = ids(
      await call("start", {
        spawns: [
          spawn("a", {
            count: 2,
            initialOverrides: { vigorCurrent: 10, vigorMax: 10 },
          }),
        ],
      }),
    );
    const hit = (vigorCurrent: number) =>
      call("setOverrides", {
        combatantId: id,
        overrides: { vigorCurrent, might: 9 },
        expected: { vigorCurrent: 10 },
      });
    await hit(7);
    const after = await hit(6);
    expect(after!.participants[0]!.overrides).toEqual({
      vigorCurrent: 3,
      vigorMax: 10,
    });
  });
});

describe("what a player reads", () => {
  it("hides hidden combatants, their number, and their turn", async () => {
    await call("start", {
      spawns: [
        spawn("rat", { count: 2, vitalsVisibility: "HIDDEN" }),
        spawn("rat", { count: 2 }),
      ],
    });
    const seen = await asPlayer();
    expect(seen.participants.map((p) => p.label)).toEqual(["rat 1", "rat 2"]);
    expect(seen.currentIndex).toBe(-1);
    expect(seen.spawnCounts).toEqual({});
  });

  it("shows a masked secret as a word, with nothing that names it", async () => {
    await call("start", {
      spawns: [
        spawn("secret", {
          vitalsVisibility: "MASKED",
          initialOverrides: { vigorCurrent: 4, vigorMax: 11 },
        }),
        spawn("secret"),
        spawn("rat"),
      ],
    });
    const seen = await asPlayer();
    expect(seen.participants.map((p) => p.label)).toEqual([
      "Unknown combatant 1",
      "rat",
    ]);
    expect(seen.participants[0]!.vitalsBand).toBe("badly hurt");
    expect(JSON.stringify(seen)).not.toContain("secret");
    expect(JSON.stringify(seen)).not.toContain("vigor");

    await call("setMaskStyle", { maskStyle: "UNKNOWN" });
    expect((await asPlayer()).participants[0]!.vitalsBand).toBe("unknown");
  });

  it("shows nothing when the stored state is unreadable", () => {
    expect(handler.redactForViewer("{", PLAYER)).toBeNull();
  });
});

describe("refusals", () => {
  it.each([
    ["a player's call", "end", {}, { userId: "p", isWriter: false }],
    ["an entity of another campaign", "start", { spawns: [spawn("foreign")] }],
    ["a huge spawn", "start", { spawns: [spawn("a", { count: 500 })] }],
    [
      "an unknown visibility",
      "start",
      { spawns: [spawn("a", { vitalsVisibility: "SECRET" })] },
    ],
    ["an action without a fight", "advanceTurn", {}],
  ])("refuses %s", async (_name, method, args, actor = STORYTELLER) => {
    await expect(call(method, args, actor)).rejects.toThrow();
  });

  it("refuses a second fight, and ends the first", async () => {
    await call("start", { spawns: [spawn("a")] });
    await expect(call("start", { spawns: [spawn("b")] })).rejects.toThrow(
      "already",
    );
    expect(await call("end")).toBeNull();
    expect(await handler.load("c")).toBeNull();
  });
});

describe("vigor", () => {
  it("gives a masked combatant a word even when no vigor was recorded", async () => {
    await call("start", {
      spawns: [
        spawn("rat", { vitalsVisibility: "MASKED" }),
        spawn("dog", {
          vitalsVisibility: "MASKED",
          initialOverrides: { vigorCurrent: 0 },
        }),
      ],
    });
    // Null would read as "not masked", and the card would show the numbers.
    expect((await asPlayer()).participants.map((p) => p.vitalsBand)).toEqual([
      "unknown",
      "down",
    ]);
  });

  it.each([["text"], [-1], [true]])("refuses %s as a value", async (value) => {
    await expect(
      call("start", {
        spawns: [spawn("a", { initialOverrides: { vigorCurrent: value } })],
      }),
    ).rejects.toThrow("vigor");
  });
});
