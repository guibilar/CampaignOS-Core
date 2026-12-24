// The lookup PORT a plugin's server-side state handler uses to check that
// entity ids it was handed actually belong to the campaign it is acting on.
//
// A handler receives ids straight from a caller: mutatePluginState forwards
// `argsJson` verbatim, by design — apps/api never parses a plugin's payload,
// which is what lets any plugin reuse the one generic mutation instead of
// hand-rolling its own. The flip side is that nothing upstream has checked
// those ids belong anywhere in particular. Authorization upstream is on the
// *campaign* (requireCampaignWriter), so without this a writer in one
// campaign can seed another campaign's ids into their own plugin state.
//
// Deliberately narrow: this answers "which of these are yours", not "give me
// the entity". A plugin has no business reading entity contents through a
// side channel that skips the visibility filter — it gets a membership test
// over ids and nothing more.
export interface CampaignEntityDirectory {
  /**
   * The subset of `entityIds` that are entities in `campaignId`.
   *
   * Returns the survivors rather than a boolean so a caller can name the
   * offending ids in its error. Order and duplicates are not guaranteed to
   * be preserved — compare as sets.
   */
  entityIdsIn(
    campaignId: string,
    entityIds: readonly string[],
  ): Promise<string[]>;

  /**
   * The subset of `entityIds` that are entities in `campaignId` owned by
   * `userId` (a player character linked to that member).
   *
   * For a handler serving a member method (see PluginStateActor): the host
   * checked the caller is a member, not which characters are theirs — that
   * depends on which ids the plugin's own state names. Same shape and the
   * same set semantics as entityIdsIn; soft-deleted entities own nothing.
   */
  entityIdsOwnedBy(
    campaignId: string,
    userId: string,
    entityIds: readonly string[],
  ): Promise<string[]>;
}
