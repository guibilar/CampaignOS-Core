import { ValidationError } from "@campaignos/domain";
import type { CampaignDiceRollLog } from "./CampaignDiceRollLog";
import type { CampaignEntityDirectory } from "./CampaignEntityDirectory";
import type { CampaignEntitySheets } from "./CampaignEntitySheets";
import type { PluginStateActor } from "./PluginStateActor";
import type { PluginStateStore } from "./PluginStateStore";
import type { PluginStateViewer } from "./PluginStateViewer";

// What the host hands a state handler at construction.
//
// An object rather than positional arguments so a later port can be added
// without every plugin's create() changing shape — the store was the only
// dependency until entity ownership needed checking, and there is no reason
// to think it is the last.
export interface PluginStateHandlerDeps {
  // Already scoped to this plugin's id: a handler can only reach its own
  // slots, never another plugin's namespace.
  store: PluginStateStore;
  entities: CampaignEntityDirectory;
  // For verifying a roll a member says they made — see CampaignDiceRollLog.
  diceRolls: CampaignDiceRollLog;
  // The sheet values of this plugin's own entity types, for checking what a
  // member's roll claims about their character — see CampaignEntitySheets.
  sheets: CampaignEntitySheets;
}

// Server-side counterpart to a plugin's shared per-campaign state (e.g. a
// combat encounter): the thing apps/api's generic pluginState module
// dispatches into.
//
// `state`/`argsJson` are opaque JSON strings on both sides — apps/api never
// parses them, only a handler does. That's what lets any plugin needing shared
// campaign state reuse the SAME generic mutatePluginState/pluginState/
// pluginStateChanged schema instead of hand-rolling its own mutation set.
export interface PluginStateHandler {
  load(campaignId: string): Promise<string | null>;
  // `method` is the plugin's own vocabulary (e.g. "start"/"advanceTurn") —
  // apps/api forwards it and argsJson verbatim; the handler is responsible for
  // validating both. Returns the new state, or null when the state was just
  // cleared/ended.
  //
  // `actor` is who called. A writer may reach every method; a non-writer
  // member only the registration's `memberMethods`, and the host has already
  // refused anything else before this runs. What a member may do *within* a
  // member method (only for their own character, say) is the handler's to
  // enforce — the host cannot read the args.
  invoke(
    campaignId: string,
    method: string,
    argsJson: string,
    actor: PluginStateActor,
  ): Promise<string | null>;
  // Narrows an already-produced state blob to what one viewer may see, and is
  // the ONLY thing standing between shared plugin state and a player learning
  // a hidden entity's id (see PluginStateViewer for why neither side can do
  // this alone).
  //
  // A pure string -> string transform rather than a parameter on `load`,
  // because the same blob reaches a reader by two routes: the pluginState
  // query (load, once, per reader) and the pluginStateChanged subscription
  // (invoke, once, then fanned out to every subscriber). Only a function that
  // can be applied to state the host is already holding covers the second —
  // and covering both with one function means neither can be forgotten.
  //
  // Required, not optional: a fail-open default ("no method, ship it whole")
  // would silently un-fix this class of leak for the next plugin that stores
  // entity ids. A handler whose state names no entities implements it as
  // `state => state` and says so.
  redactForViewer(
    state: string | null,
    viewer: PluginStateViewer,
  ): string | null;
}

// What a plugin declares on `Plugin.stateHandlers`. `key` sits on the
// registration rather than on the handler so it is declarable and validatable
// without constructing anything — the same eager-metadata / lazy-payload split
// as PluginUIRegistration's `slot` vs `component`.
export interface PluginStateHandlerRegistration {
  // Namespaces the multiple state "slots" one plugin might want (Lanternfall's combat
  // uses "combatEncounter"; a plugin may register more than one).
  key: string;
  // Methods a member who is not a writer may also invoke — a Player acting
  // for their own character at the table. Everything else on the slot stays
  // writer-only, which is also what omitting this means. The host enforces
  // the list (and refuses an Observer outright); the handler still decides
  // what the member may do inside each method, from the PluginStateActor it
  // is handed. Keep it short: every name here is a write any player can make.
  memberMethods?: readonly string[];
  // The host calls this once at boot.
  create(deps: PluginStateHandlerDeps): PluginStateHandler;
}

const KEY_PATTERN = /^[a-zA-Z][a-zA-Z0-9]*$/;

export function validatePluginStateHandlerRegistration(
  registration: PluginStateHandlerRegistration,
): void {
  if (!KEY_PATTERN.test(registration.key)) {
    throw new ValidationError(
      "Plugin state handler key must be alphanumeric camelCase (e.g. 'combatEncounter').",
    );
  }

  if (registration.memberMethods !== undefined) {
    if (!Array.isArray(registration.memberMethods)) {
      throw new ValidationError(
        `Plugin state handler '${registration.key}' memberMethods must be an array of method names.`,
      );
    }
    const seen = new Set<string>();
    for (const method of registration.memberMethods) {
      if (typeof method !== "string" || !KEY_PATTERN.test(method)) {
        throw new ValidationError(
          `Plugin state handler '${registration.key}' has an invalid member method name.`,
        );
      }
      if (seen.has(method)) {
        throw new ValidationError(
          `Plugin state handler '${registration.key}' lists member method '${method}' twice.`,
        );
      }
      seen.add(method);
    }
  }

  if (typeof registration.create !== "function") {
    throw new ValidationError(
      `Plugin state handler '${registration.key}' must provide a create(deps) function.`,
    );
  }
}
