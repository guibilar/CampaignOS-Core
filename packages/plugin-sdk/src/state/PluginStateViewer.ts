// Who is about to read a slot of shared plugin state.
//
// Plugin state is per-campaign, not per-viewer: one blob is written by a
// Storyteller and then read by everyone at the table, including PLAYERs and
// OBSERVERs. That is fine for the state a fight generates (rounds, turn
// order, conditions), but the blob also names the *entities* it is about, and
// entity ids are not campaign-public — a STORYTELLER/PRIVATE NPC's id is the
// key to every other id-addressed lookup in the app.
//
// The host cannot filter that itself: `state` is opaque JSON on its side by
// design (see PluginStateHandler), so it has no idea which strings inside are
// entity ids. And the plugin cannot decide either: visibility is the host's
// rule, not the plugin's. This interface is the seam between the two — the
// host answers "may this viewer see this entity", the plugin decides what
// that means for its own state shape.
//
// Deliberately a predicate rather than a set: it lets the host answer
// "everything" for a Storyteller-tier viewer without materializing the
// campaign's entity roster at all.
export interface PluginStateViewer {
  canSeeEntity(entityId: string): boolean;
  // Whether this viewer sees storyteller-only content in general — the same
  // "can this role see a STORYTELLER/PRIVATE entity" test canSeeEntity
  // already answers per-entity, exposed here as a standalone flag because
  // some redaction decisions aren't about any one entity. A combat
  // participant's masked vigor (see lantern-plugin's EncounterStateHandler) is
  // encounter-scoped state with no entity id of its own to ask
  // canSeeEntity about — it needs "is this reader storyteller-tier" as a
  // direct answer instead of being inferred by probing a hidden entity.
  seesHiddenContent: boolean;
}

// For the paths where no narrowing applies (a Storyteller-tier reader, or a
// test that isn't exercising redaction). Named rather than inlined so the
// intent — "this viewer is deliberately unrestricted" — is visible at the
// call site instead of looking like a stubbed-out check.
export const unrestrictedPluginStateViewer: PluginStateViewer = {
  canSeeEntity: () => true,
  seesHiddenContent: true,
};
