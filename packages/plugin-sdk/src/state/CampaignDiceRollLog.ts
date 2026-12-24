// The read PORT a plugin's server-side state handler uses to check a dice
// roll a caller claims to have made.
//
// Every random outcome in a plugin goes through the host's rollDice mutation
// (the server's CSPRNG, logged to the campaign's dice feed), but a roll's
// *consequence* — "my check succeeded, so the attack is negated" — is written
// into plugin state by a separate call. While only writers could write plugin
// state the handler could take that consequence on trust: a writer can edit
// any value in the campaign anyway. A member who is not a writer cannot, so a
// handler accepting a member's claimed outcome has to see the roll for itself
// and re-derive what it means from the faces the server rolled.
//
// Narrow on purpose: one roll by id, plus one bounded "this roller's own rolls
// of this kind for this character since then" — no free listing, no search. A
// plugin has no reason to read the dice feed through a side channel that skips
// its visibility filter, only to verify a roll it was handed and to check it
// was the caller's first attempt rather than the best of several.
export interface PluginDiceRollGroup {
  sides: number;
  count: number;
  sign: 1 | -1;
  // The faces the server rolled, in the order it drew them.
  results: number[];
}

export interface PluginDiceRollRecord {
  id: string;
  // Who made the roll — the user the rollDice mutation was authenticated as.
  rollerUserId: string;
  // The character the roll was filed under, or null for an unattributed (or
  // deliberately concealed) roll.
  entityId: string | null;
  // As stored: qualified "<pluginId>:<kind>", or null for an ad hoc roll.
  // Compare against your own manifest id — the host does not strip it.
  kind: string | null;
  // That kind's opaque payload, exactly as the roller sent it. It is the
  // roller's own claim (a skill value, say); only the faces are the server's.
  metadataJson: string | null;
  groups: PluginDiceRollGroup[];
  modifier: number;
  total: number;
  // When the server made the roll. Lets a handler insist a roll was made
  // after the thing it answers, so one rolled earlier cannot be held back
  // and spent later.
  createdAt: Date;
}

// What rollsSince matches on. Every field is required: the query is always
// about one roller's own rolls of one kind for one character (or for none —
// `entityId: null` matches only unattributed rolls, never "any").
export interface PluginDiceRollQuery {
  rollerUserId: string;
  entityId: string | null;
  // Qualified "<pluginId>:<kind>", as stored.
  kind: string;
  // Inclusive: a roll made at exactly this instant matches.
  since: Date;
  // How many to return, earliest first. The host clamps it to
  // MAX_PLUGIN_DICE_ROLL_QUERY_LIMIT.
  limit: number;
}

export const MAX_PLUGIN_DICE_ROLL_QUERY_LIMIT = 50;

export interface CampaignDiceRollLog {
  /**
   * The roll `rollId` in `campaignId`, or null — for an id that does not
   * exist, is malformed, or belongs to another campaign alike, so a handler
   * cannot tell those apart and neither can its caller.
   */
  findRoll(
    campaignId: string,
    rollId: string,
  ): Promise<PluginDiceRollRecord | null>;

  /**
   * The rolls in `campaignId` matching `query`, earliest first (ties broken by
   * id, so the order is total), at most `query.limit` of them.
   *
   * For "was this the caller's first try": a handler that accepts a rolled
   * answer checks the roll it was handed is the first qualifying one since the
   * thing it answers, so a member cannot roll until they like the result and
   * submit only that one. Rows that cannot be read as a roll are skipped.
   */
  rollsSince(
    campaignId: string,
    query: PluginDiceRollQuery,
  ): Promise<PluginDiceRollRecord[]>;
}
