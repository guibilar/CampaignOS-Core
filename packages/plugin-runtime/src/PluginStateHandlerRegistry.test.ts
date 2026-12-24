import { describe, expect, it, vi } from "vitest";
import type {
  Plugin,
  PluginStateHandler,
  PluginStateStore,
} from "@campaignos/plugin-sdk";
import {
  createPluginStateHandlerRegistry,
  registerPluginStateHandlers,
} from "./PluginStateHandlerRegistry";

function stubHandler(): PluginStateHandler {
  // A stub's state names no entities, so viewer-scoping is the identity —
  // the contract still requires the method (see PluginStateHandler).
  return { load: vi.fn(), invoke: vi.fn(), redactForViewer: (state) => state };
}

function stubStore(): PluginStateStore {
  return { load: vi.fn(), save: vi.fn(), clear: vi.fn(), modify: vi.fn() };
}

function stubPlugin(
  id: string,
  keys: string[],
  memberMethods?: string[],
): Plugin {
  return {
    manifest: { id, name: id, version: "1.0.0" },
    stateHandlers: keys.map((key) => ({
      key,
      create: () => stubHandler(),
      ...(memberMethods ? { memberMethods } : {}),
    })),
  };
}

const stubEntities = {
  entityIdsIn: vi.fn(),
  entityIdsOwnedBy: vi.fn(),
};
const stubDiceRolls = { findRoll: vi.fn(), rollsSince: vi.fn() };
const stubSheets = { sheetValues: vi.fn() };
const stubSheetsFor = vi.fn(() => stubSheets);

describe("createPluginStateHandlerRegistry", () => {
  it("registers and finds a handler by pluginId + key", () => {
    const registry = createPluginStateHandlerRegistry();
    const handler = stubHandler();

    registry.register("lanternfall", "combatEncounter", handler);

    expect(registry.find("lanternfall", "combatEncounter")).toBe(handler);
  });

  it("returns undefined for an unregistered pluginId/key combination", () => {
    const registry = createPluginStateHandlerRegistry();
    expect(registry.find("unknown", "combatEncounter")).toBeUndefined();
  });

  it("keeps handlers under different plugins independent even with the same key", () => {
    const registry = createPluginStateHandlerRegistry();
    const lanternHandler = stubHandler();
    const otherHandler = stubHandler();

    registry.register("lanternfall", "combatEncounter", lanternHandler);
    registry.register("some-other-plugin", "combatEncounter", otherHandler);

    expect(registry.find("lanternfall", "combatEncounter")).toBe(
      lanternHandler,
    );
    expect(registry.find("some-other-plugin", "combatEncounter")).toBe(
      otherHandler,
    );
  });

  it("rejects registering the same pluginId + key twice", () => {
    const registry = createPluginStateHandlerRegistry();
    registry.register("lanternfall", "combatEncounter", stubHandler());

    expect(() =>
      registry.register("lanternfall", "combatEncounter", stubHandler()),
    ).toThrow(
      "A state handler for plugin 'lanternfall' key 'combatEncounter' is already registered.",
    );
  });
});

describe("registerPluginStateHandlers", () => {
  it("registers every handler each plugin declares", () => {
    const registry = registerPluginStateHandlers(
      [
        stubPlugin("lanternfall", ["combatEncounter"]),
        stubPlugin("otherworld", ["combatEncounter", "chronicleClock"]),
      ],
      stubStore,
      stubEntities,
      stubDiceRolls,
      stubSheetsFor,
    );

    expect(registry.find("lanternfall", "combatEncounter")).toBeDefined();
    expect(registry.find("otherworld", "combatEncounter")).toBeDefined();
    expect(registry.find("otherworld", "chronicleClock")).toBeDefined();
  });

  it("scopes each handler's store to its own plugin id", () => {
    const storeFor = vi.fn(() => stubStore());

    registerPluginStateHandlers(
      [stubPlugin("lanternfall", ["combatEncounter"])],
      storeFor,
      stubEntities,
      stubDiceRolls,
      stubSheetsFor,
    );

    expect(storeFor).toHaveBeenCalledWith("lanternfall");
  });

  it("ignores a plugin that declares no state handlers", () => {
    const registry = registerPluginStateHandlers(
      [{ manifest: { id: "quiet", name: "Quiet", version: "1.0.0" } }],
      stubStore,
      stubEntities,
      stubDiceRolls,
      stubSheetsFor,
    );

    expect(registry.find("quiet", "anything")).toBeUndefined();
  });

  it("scopes each plugin's sheet port to the entity types it declares", () => {
    const sheetsFor = vi.fn(() => stubSheets);
    const create = vi.fn(() => stubHandler());
    registerPluginStateHandlers(
      [
        {
          manifest: { id: "p", name: "p", version: "1.0.0" },
          entityExtensions: [
            { entityType: "P Hero", category: "CHARACTER", fields: [] },
            { entityType: "P Villain", category: "CHARACTER", fields: [] },
          ],
          stateHandlers: [{ key: "slot", create }],
        },
        { manifest: { id: "quiet", name: "Quiet", version: "1.0.0" } },
      ] as Plugin[],
      stubStore,
      stubEntities,
      stubDiceRolls,
      sheetsFor,
    );

    // Only for the plugin with handlers, and only with its own types.
    expect(sheetsFor).toHaveBeenCalledTimes(1);
    expect(sheetsFor).toHaveBeenCalledWith(["P Hero", "P Villain"]);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ sheets: stubSheets }),
    );
  });

  it("hands each handler the entity directory and the dice-roll log", () => {
    const create = vi.fn(() => stubHandler());
    registerPluginStateHandlers(
      [
        {
          manifest: { id: "p", name: "p", version: "1.0.0" },
          stateHandlers: [{ key: "slot", create }],
        },
      ],
      stubStore,
      stubEntities,
      stubDiceRolls,
      stubSheetsFor,
    );

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        entities: stubEntities,
        diceRolls: stubDiceRolls,
      }),
    );
  });

  it("records each registration's member methods, and only those", () => {
    const registry = registerPluginStateHandlers(
      [
        stubPlugin("lanternfall", ["combatEncounter"], ["answerReaction"]),
        stubPlugin("otherworld", ["combatEncounter"]),
      ],
      stubStore,
      stubEntities,
      stubDiceRolls,
      stubSheetsFor,
    );

    expect(
      registry.isMemberMethod(
        "lanternfall",
        "combatEncounter",
        "answerReaction",
      ),
    ).toBe(true);
    expect(
      registry.isMemberMethod("lanternfall", "combatEncounter", "start"),
    ).toBe(false);
    // Another plugin's slot under the same key lists none.
    expect(
      registry.isMemberMethod(
        "otherworld",
        "combatEncounter",
        "answerReaction",
      ),
    ).toBe(false);
    // An unregistered slot fails closed.
    expect(registry.isMemberMethod("nobody", "x", "answerReaction")).toBe(
      false,
    );
  });
});
