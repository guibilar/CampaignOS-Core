import type { GraphQLContext } from "./context";
import type {
  CampaignDataAction,
  CampaignDataChangedPayload,
  CampaignDataResource,
  ChangeAudience,
} from "./pubsub";

/**
 * Publishes a `campaignDataChanged` ping after every mutation that changes a
 * campaign's world data, so open windows re-read instead of waiting to be
 * refreshed by hand.
 *
 * Applied once, in schema.ts, over the `Mutation` maps the modules export —
 * the same seam and the same argument as `withExecutionBudget`: a rule that
 * thirty modules each have to remember is a rule that holds until the next
 * module is added. The difference is what forgetting costs. A missing budget
 * charge is a hole in a guard; a missing publish is a window that silently
 * goes stale, which nobody notices until a player is looking at last hour's
 * timeline. `changeBroadcastCoverage.test.ts` closes that by requiring every
 * `Mutation` field in the schema to appear either in the table below or in
 * `NOT_BROADCAST` with a stated reason.
 *
 * What travels is a ping, never a row — see `CampaignDataChangedPayload` for
 * why that is the whole design and not a shortcut.
 */

/** A domain aggregate as this module reads it: structurally, by getter name. */
interface ChangeSubject {
  Id?: { toString(): string };
  UserId?: { toString(): string };
  CampaignId?: string;
  Visibility?: string;
  VisibleToPlayers?: boolean;
  RecipientIds?: { toString(): string }[];
  AuthorId?: { toString(): string };
}

type MutationArgs = Record<string, unknown> & {
  input?: Record<string, unknown>;
};

export interface BroadcastSpec {
  resource: CampaignDataResource;
  action: CampaignDataAction;
  /**
   * Loads the row the mutation is about, run *before* the mutation.
   *
   * Only for mutations that return `Boolean` — a delete has no result to read
   * a campaign, an id or a visibility off, and by the time it has succeeded
   * the row is gone. Everything else derives all three from what it returned.
   */
  locate?: (
    args: MutationArgs,
    context: GraphQLContext,
  ) => Promise<ChangeSubject | null>;
  /** The changed row's id, when the subject's own id is not the answer. */
  subjectId?: (args: MutationArgs, context: GraphQLContext) => string | null;
  /**
   * Who may learn the id, for a mutation that returns no aggregate to read a
   * visibility off.
   *
   * Without this the fallback is `STORYTELLERS`, which is the safe default but
   * the wrong answer for a row that has no visibility to begin with — nobody
   * should have to be Storyteller-tier to be told that a member left.
   */
  audience?: ChangeAudience;
  /**
   * Extra resources to mark stale, each as a ping with no id.
   *
   * For the mutations whose real effect lands somewhere other than the row
   * they return — approving a sheet change request writes the *entity*, and a
   * window showing that entity has to hear about it.
   */
  alsoRefresh?: CampaignDataResource[];
  /**
   * Send `alsoRefresh` only when this says the mutation's input could have
   * touched the companion resource. The main ping is unaffected (unlike
   * `onlyIf`, which gates the whole publish). For a mutation that is usually
   * about something else — `updateEntity` mostly carries sheet saves, which
   * fire constantly mid-fight and change no relationship's visibility.
   */
  alsoRefreshWhen?: (args: MutationArgs) => boolean;
  /**
   * Every campaign that should hear about this, for a mutation whose subject is
   * a *user* rather than a row in one campaign.
   *
   * The odd one out, and deliberately narrow. Everything else here changes
   * something that belongs to exactly one campaign, so the campaign is derivable
   * from the subject. A profile edit belongs to none of them and shows up in all
   * of them — a display name and an avatar are rendered by the member list, by
   * every chat author line and by every row in the dice log — so the fan-out has
   * to be asked for rather than derived.
   *
   * Used instead of `resource`/`action`'s subject, not alongside it: the ping is
   * published once per campaign named here, with the *user's* id, and no attempt
   * is made to name a row in any of them.
   */
  campaignIds?: (
    args: MutationArgs,
    context: GraphQLContext,
  ) => Promise<string[]>;
  /**
   * Publish only when the mutation actually changed what a re-read would show.
   *
   * For a mutation that writes only sometimes — `forceOpenEventWindow` flips a
   * Storyteller-only event public, but pushing an already-public one writes
   * nothing. `before` loads the row ahead of the mutation (a failure counts as
   * "unknown", which publishes); `changed` compares it with the result.
   * Separate from `locate`, which replaces the subject the audience is read
   * off — here the audience must come from the result, the row as it now is.
   */
  /**
   * Builds the subject the audience and id are read off from what `locate`
   * found and what the mutation returned, for a change whose audience depends
   * on both — a map feature, which is only as visible as the stricter of
   * itself and its map. `located` is null when `locate` failed.
   */
  subjectFromResult?: (
    located: ChangeSubject | null,
    result: unknown,
  ) => ChangeSubject | null;
  /**
   * Narrows the subject after the mutation, for a row whose visibility to a
   * player also depends on rows it points at — a relationship is only as
   * visible as the endpoints it names. May load; a failure counts as hidden.
   */
  refineSubject?: (
    subject: ChangeSubject | null,
    context: GraphQLContext,
  ) => Promise<ChangeSubject | null>;
  /**
   * Never disclose the id below Storyteller tier, whatever the subject says.
   * For rows with no visibility of their own that only writers can read —
   * a pending invite, another player's sheet change request — where reading
   * "no visibility" as "public" would hand players ids they cannot query.
   */
  storytellersOnly?: boolean;
  /**
   * More ids of the same resource the change is also about, read *before* the
   * mutation runs. For a change with two subjects — an ownership transfer
   * moves one member up and the outgoing owner down, and the client re-reads
   * its own role only on a MEMBER ping naming the viewer, so a ping for the
   * new owner alone left the old owner's other devices on the Owner UI.
   * Published with the same action and audience as the main ping. A failure
   * reads as no extra ids.
   */
  alsoSubjectIds?: (
    args: MutationArgs,
    context: GraphQLContext,
  ) => Promise<string[]>;
  onlyIf?: {
    before: (
      args: MutationArgs,
      context: GraphQLContext,
    ) => Promise<ChangeSubject | null>;
    changed: (before: ChangeSubject | null, result: unknown) => boolean;
  };
}

/**
 * Every `Mutation` field that changes campaign data, and what it changes.
 *
 * The resource is the *surface a client re-reads*, not the table that was
 * written: a tag attaches to an entity, so `addTagToEntity` is an `ENTITY`
 * change; an attachment hangs off a note, so it is a `NOTE` change. Picking
 * the table instead would be tidier here and useless at the other end, where
 * the thing on screen is a note, not an attachment.
 */
/**
 * Every campaign the acting user belongs to.
 *
 * Only reached by the profile mutations below, which are rare — nobody renames
 * themselves twice a session — so the extra read costs nothing that matters.
 */
const actorCampaignIds = async (
  _args: MutationArgs,
  context: GraphQLContext,
): Promise<string[]> => {
  const userId = context.currentUserId;

  if (!userId) {
    return [];
  }

  return campaignIdsOf(userId, context);
};

async function campaignIdsOf(
  userId: string,
  context: GraphQLContext,
): Promise<string[]> {
  const campaigns = await context.campaignService.listCampaigns(userId);

  return campaigns.map((campaign) => campaign.Id.toString());
}

/** UpdateEntityInput fields that can change which relationships a viewer sees. */
const EDGE_VISIBILITY_ENTITY_FIELDS = [
  "visibility",
  "ownerUserId",
  "isPlayerCharacter",
  "category",
] as const;

export const MUTATION_BROADCASTS: Record<string, BroadcastSpec> = {
  // --- Identity -----------------------------------------------------------
  // Not campaign data, and rendered on every campaign surface anyway: the
  // member list, the author line on every chat message, the roller on every row
  // of the dice log. These sat in NOT_BROADCAST as "not campaign data", which
  // described where the row lives rather than where it is read — so renaming
  // yourself mid-session left the old name on everyone else's screen until they
  // refreshed. See BroadcastSpec.campaignIds for why these fan out.
  updateProfile: {
    resource: "MEMBER",
    action: "UPDATED",
    campaignIds: actorCampaignIds,
  },
  uploadAvatar: {
    resource: "MEMBER",
    action: "UPDATED",
    campaignIds: actorCampaignIds,
  },
  removeAvatar: {
    resource: "MEMBER",
    action: "UPDATED",
    campaignIds: actorCampaignIds,
  },
  // A deleted account keeps its membership rows but loses its name and avatar,
  // and its pending sheet change requests are closed — which unlocks those
  // characters' sheets for the Storyteller.
  deleteMyAccount: {
    resource: "MEMBER",
    action: "UPDATED",
    campaignIds: actorCampaignIds,
    subjectId: (_args, context) => context.currentUserId,
    alsoRefresh: ["SHEET_CHANGE_REQUEST"],
  },
  deleteUser: {
    resource: "MEMBER",
    action: "UPDATED",
    campaignIds: (args, context) => campaignIdsOf(String(args.userId), context),
    subjectId: (args) => (args.userId ? String(args.userId) : null),
    alsoRefresh: ["SHEET_CHANGE_REQUEST"],
  },

  // --- Entities -----------------------------------------------------------
  createEntity: { resource: "ENTITY", action: "CREATED" },
  updateEntity: {
    resource: "ENTITY",
    action: "UPDATED",
    // A relationship is only as visible as the endpoints it names (and the
    // owner of a PC endpoint), so revealing or hiding an entity, or moving its
    // owner, adds or removes edges from players' graphs and Relationships tabs.
    // The companion ping names no relationship, so it discloses nothing. Only
    // for an input that can move that rule — a category change can clear the
    // PC flag and owner — so the frequent sheet saves (combat HP) don't make
    // every member's graph re-read. The same fields are the ones that can close
    // a pending sheet change request (the owner it came from is gone).
    alsoRefresh: ["RELATIONSHIP", "SHEET_CHANGE_REQUEST"],
    alsoRefreshWhen: (args) => {
      const input = args.input;
      if (typeof input !== "object" || input === null) {
        return false;
      }
      return EDGE_VISIBILITY_ENTITY_FIELDS.some((field) => field in input);
    },
  },
  uploadEntityImage: { resource: "ENTITY", action: "UPDATED" },
  deleteEntity: {
    resource: "ENTITY",
    action: "DELETED",
    locate: (args, context) => context.entityService.getEntity(String(args.id)),
    // Deleting an entity drops its relationships, its event participations
    // and its note links with it, and closes a pending sheet change request;
    // windows showing those re-read too.
    alsoRefresh: ["RELATIONSHIP", "EVENT", "NOTE", "SHEET_CHANGE_REQUEST"],
  },
  // Tags are not their own surface: nothing lists a campaign's tags except as
  // a facet of the entities carrying them, and both of these return the
  // entity anyway.
  addTagToEntity: { resource: "ENTITY", action: "UPDATED" },
  removeTagFromEntity: { resource: "ENTITY", action: "UPDATED" },

  // --- Notes --------------------------------------------------------------
  // Each of these also changes what *other* notes' windows show: a new or
  // moved sub-note belongs in its parent's Sub-notes list (and leaves the old
  // parent's), and a save that adds, drops or renames a link moves entries in
  // other notes' "Referenced by" and link chips. Those windows filter on their
  // own note id, so they need the id-less ping too. It names nothing, so it
  // cannot tell a player which note changed.
  createNote: { resource: "NOTE", action: "CREATED", alsoRefresh: ["NOTE"] },
  updateNote: { resource: "NOTE", action: "UPDATED", alsoRefresh: ["NOTE"] },
  moveNote: { resource: "NOTE", action: "UPDATED", alsoRefresh: ["NOTE"] },
  deleteNote: {
    resource: "NOTE",
    action: "DELETED",
    locate: (args, context) => context.noteService.getNote(String(args.id)),
    // A delete cascades to sub-notes and drops links in both directions, so
    // windows open on *other* notes — a child that went with it, a note whose
    // "Referenced by" listed it — are stale too. The id-less ping reaches
    // every window filtering on a note id (see useLiveRefresh's id option);
    // it names nothing, so it cannot tell anyone which notes went.
    alsoRefresh: ["NOTE"],
  },
  // An attachment has no campaign of its own (it knows only its note), and no
  // window renders one outside the note that owns it — so both of these are
  // reported as a change to that note, located through it.
  uploadNoteAttachment: {
    resource: "NOTE",
    action: "UPDATED",
    locate: (args, context) => context.noteService.getNote(String(args.noteId)),
  },
  deleteAttachment: {
    resource: "NOTE",
    action: "UPDATED",
    locate: async (args, context) => {
      const attachment = await context.attachmentService.getAttachment(
        String(args.id),
      );

      return context.noteService.getNote(attachment.NoteId);
    },
  },

  // --- Timeline events ----------------------------------------------------
  createEvent: { resource: "EVENT", action: "CREATED" },
  updateEvent: { resource: "EVENT", action: "UPDATED" },
  moveEvent: { resource: "EVENT", action: "UPDATED" },
  uploadEventImage: { resource: "EVENT", action: "UPDATED" },
  removeEventImage: { resource: "EVENT", action: "UPDATED" },
  attachParticipant: { resource: "EVENT", action: "UPDATED" },
  detachParticipant: { resource: "EVENT", action: "UPDATED" },
  deleteEvent: {
    resource: "EVENT",
    action: "DELETED",
    locate: (args, context) => context.eventService.getEvent(String(args.id)),
  },
  // The push itself travels on eventWindowForceOpened, to its targets only.
  // But pushing a Storyteller-only event also makes it PUBLIC for good, and
  // without this nobody else's timeline heard about it — other players and
  // other Storytellers kept a stale list and a stale "Storyteller only" badge.
  forceOpenEventWindow: {
    resource: "EVENT",
    action: "UPDATED",
    onlyIf: {
      before: (args, context) =>
        context.eventService.getEvent(String(args.input?.eventId)),
      changed: (before, result) =>
        before === null ||
        !isSubject(result) ||
        before.Visibility !== result.Visibility,
    },
  },

  // --- Counters -----------------------------------------------------------
  createCounter: { resource: "COUNTER", action: "CREATED" },
  updateCounter: { resource: "COUNTER", action: "UPDATED" },
  setCounterProgress: { resource: "COUNTER", action: "UPDATED" },
  advanceCounter: { resource: "COUNTER", action: "UPDATED" },
  regressCounter: { resource: "COUNTER", action: "UPDATED" },
  deleteCounter: {
    resource: "COUNTER",
    action: "DELETED",
    locate: (args, context) =>
      context.counterService.getCounter(String(args.id)),
  },

  // --- Relationships ------------------------------------------------------
  // A player sees an edge only when they can see both ends it names (a
  // concealed end excepted), so the id follows the strictest of the three.
  createRelationship: {
    resource: "RELATIONSHIP",
    action: "CREATED",
    refineSubject: relationshipSubject,
  },
  updateRelationship: {
    resource: "RELATIONSHIP",
    action: "UPDATED",
    refineSubject: relationshipSubject,
  },
  deleteRelationship: {
    resource: "RELATIONSHIP",
    action: "DELETED",
    locate: (args, context) =>
      context.relationshipService.getRelationship(String(args.id)),
    refineSubject: relationshipSubject,
  },

  // --- Sessions -----------------------------------------------------------
  createSession: { resource: "SESSION", action: "CREATED" },
  updateSession: { resource: "SESSION", action: "UPDATED" },
  attachSessionAttendee: { resource: "SESSION", action: "UPDATED" },
  detachSessionAttendee: { resource: "SESSION", action: "UPDATED" },
  startSession: { resource: "SESSION", action: "UPDATED" },
  pauseSession: { resource: "SESSION", action: "UPDATED" },
  finalizeSession: { resource: "SESSION", action: "UPDATED" },
  setSessionVisibility: { resource: "SESSION", action: "UPDATED" },
  deleteSession: {
    resource: "SESSION",
    action: "DELETED",
    // A session's events are shown under it, so its removal restates the
    // timeline as well as the session list.
    alsoRefresh: ["EVENT"],
    locate: (args, context) =>
      context.sessionService.getSession(String(args.id)),
  },

  // --- Membership and invites ---------------------------------------------
  // A member who stops being a PLAYER has their pending sheet change requests
  // closed with the role change, here and in both transfers below.
  updateCampaignMemberRole: {
    resource: "MEMBER",
    action: "UPDATED",
    alsoRefresh: ["SHEET_CHANGE_REQUEST"],
  },
  // Two members change: the new owner (the returned row) and the outgoing
  // owner, who is the caller — the repository refuses a transfer from anyone
  // who is no longer the owner at write time.
  transferCampaignOwnership: {
    resource: "MEMBER",
    action: "UPDATED",
    alsoSubjectIds: async (_args, context) =>
      context.currentUserId ? [context.currentUserId] : [],
    alsoRefresh: ["SHEET_CHANGE_REQUEST"],
  },
  // A SysAdmin reassigning a banned owner's campaign changes the roster the
  // same way an owner-initiated transfer does — and the outgoing owner is
  // whoever holds it now, not the caller.
  adminTransferCampaignOwnership: {
    resource: "MEMBER",
    action: "UPDATED",
    subjectId: (args) => (args.userId ? String(args.userId) : null),
    alsoSubjectIds: async (args, context) => {
      const members = await context.campaignMemberService.listMembers(
        String(args.campaignId),
      );
      return members
        .filter((member) => member.Role === "OWNER")
        .map((member) => member.UserId.toString());
    },
    alsoRefresh: ["SHEET_CHANGE_REQUEST"],
  },
  acceptCampaignInvite: {
    resource: "MEMBER",
    action: "CREATED",
    // The invite it consumed leaves the pending list at the same moment.
    alsoRefresh: ["INVITE"],
  },
  removeCampaignMember: {
    resource: "MEMBER",
    action: "DELETED",
    subjectId: (args) => (args.userId ? String(args.userId) : null),
    audience: { kind: "EVERYONE" },
    // Removal drops the member's handout and relationship recipient rows, and
    // a handout left with nobody becomes PRIVATE — readable by the whole
    // Storyteller tier and no longer badged as a handout. It also unlinks the
    // characters they owned and closes their pending sheet change requests.
    alsoRefresh: ["NOTE", "RELATIONSHIP", "ENTITY", "SHEET_CHANGE_REQUEST"],
  },
  leaveCampaign: {
    resource: "MEMBER",
    action: "DELETED",
    // The member who left is always the caller — that is the whole point of
    // the mutation taking no user argument.
    subjectId: (_args, context) => context.currentUserId,
    audience: { kind: "EVERYONE" },
    alsoRefresh: ["NOTE", "RELATIONSHIP", "ENTITY", "SHEET_CHANGE_REQUEST"],
  },
  // Only member managers read invites, and an invite carries no visibility.
  createCampaignInvite: {
    resource: "INVITE",
    action: "CREATED",
    storytellersOnly: true,
  },
  revokeCampaignInvite: {
    resource: "INVITE",
    action: "DELETED",
    subjectId: (args) => (args.inviteId ? String(args.inviteId) : null),
    storytellersOnly: true,
  },

  // --- Maps ---------------------------------------------------------------
  createMap: { resource: "MAP", action: "CREATED" },
  renameMap: { resource: "MAP", action: "UPDATED" },
  // Hiding a map withholds its id from players (audienceOf reads the result's
  // visibility); they still receive the id-less ping and re-read, which is
  // what drops the map from their list.
  setMapVisibility: { resource: "MAP", action: "UPDATED" },
  uploadMapImage: { resource: "MAP", action: "UPDATED" },
  removeMapImage: { resource: "MAP", action: "UPDATED" },
  // A feature's change is announced under its map's id, so the Maps window
  // can skip re-reading the features of a map it isn't showing. The audience
  // is the stricter of the map's and the feature's visibility: a public pin
  // drawn on a hidden map must not hand players the hidden map's id, and a
  // hidden pin on a public map must not tell them that map just changed.
  createMarker: {
    resource: "MAP",
    action: "UPDATED",
    locate: async (args, context) =>
      context.mapService.getMap(String(args.input?.mapId)),
    subjectFromResult: mapFeatureSubject,
  },
  updateMarker: {
    resource: "MAP",
    action: "UPDATED",
    locate: async (args, context) => {
      const marker = await context.markerService.getMarker(
        String(args.input?.id),
      );

      return context.mapService.getMap(marker.MapId);
    },
    subjectFromResult: mapFeatureSubject,
  },
  createTerritory: {
    resource: "MAP",
    action: "UPDATED",
    locate: async (args, context) =>
      context.mapService.getMap(String(args.input?.mapId)),
    subjectFromResult: mapFeatureSubject,
  },
  updateTerritory: {
    resource: "MAP",
    action: "UPDATED",
    locate: async (args, context) => {
      const territory = await context.territoryService.getTerritory(
        String(args.input?.id),
      );

      return context.mapService.getMap(territory.MapId);
    },
    subjectFromResult: mapFeatureSubject,
  },
  deleteMap: {
    resource: "MAP",
    action: "DELETED",
    locate: (args, context) => context.mapService.getMap(String(args.id)),
  },
  // A marker or a territory is drawn *on* a map, and the Maps window re-reads
  // the map to redraw it — so a pin moving is a MAP change whose subject id
  // is deliberately the map's, not the pin's.
  deleteMarker: {
    resource: "MAP",
    action: "UPDATED",
    locate: async (args, context) => {
      const marker = await context.markerService.getMarker(String(args.id));

      return mapFeatureSubject(
        await context.mapService.getMap(marker.MapId),
        marker,
      );
    },
  },
  deleteTerritory: {
    resource: "MAP",
    action: "UPDATED",
    locate: async (args, context) => {
      const territory = await context.territoryService.getTerritory(
        String(args.id),
      );

      return mapFeatureSubject(
        await context.mapService.getMap(territory.MapId),
        territory,
      );
    },
  },

  // --- Sheet change requests ----------------------------------------------
  // The queue is writer-only; a player reads just their own request, through
  // a query that needs no id. So the id never goes below Storyteller tier.
  submitSheetChangeRequest: {
    resource: "SHEET_CHANGE_REQUEST",
    action: "CREATED",
    storytellersOnly: true,
  },
  rejectSheetChangeRequest: {
    resource: "SHEET_CHANGE_REQUEST",
    action: "UPDATED",
    storytellersOnly: true,
  },
  approveSheetChangeRequest: {
    resource: "SHEET_CHANGE_REQUEST",
    action: "UPDATED",
    storytellersOnly: true,
    // Approving is the moment the sheet itself changes, and the window the
    // player is staring at is the entity's, not the request's.
    alsoRefresh: ["ENTITY"],
  },

  // --- The campaign itself ------------------------------------------------
  updateCampaign: { resource: "CAMPAIGN", action: "UPDATED" },
  // The theme has a row and an id of its own; what changed is the campaign.
  setCampaignThemePreset: {
    resource: "CAMPAIGN",
    action: "UPDATED",
    subjectId: (args) => String(args.campaignId),
  },
  setCampaignTimerSoundStyle: {
    resource: "CAMPAIGN",
    action: "UPDATED",
    subjectId: (args) => String(args.campaignId),
  },
  uploadCampaignBackgroundImage: {
    resource: "CAMPAIGN",
    action: "UPDATED",
    subjectId: (args) => String(args.campaignId),
  },
  deleteCampaignBackgroundImage: {
    resource: "CAMPAIGN",
    action: "UPDATED",
    subjectId: (args) => String(args.campaignId),
    audience: { kind: "EVERYONE" },
  },
  archiveCampaign: {
    resource: "CAMPAIGN",
    action: "UPDATED",
    locate: (args, context) =>
      context.campaignService.getCampaignById(String(args.id)),
  },
};

/**
 * `Mutation` fields that deliberately publish nothing here, each for a stated
 * reason. Adding to this list is a decision; the coverage test keeps it a
 * visible one.
 */
export const NOT_BROADCAST: Record<string, string> = {
  // Already live on a channel of their own, which carries the row rather than
  // a ping. Pinging as well would make every client re-read what it was just
  // handed.
  rollDice: "campaignDiceRolled carries the roll",
  sendChatMessage: "campaignChatMessage carries the message",
  editChatMessage: "campaignChatMessageChanged carries the message",
  deleteChatMessage: "campaignChatMessageChanged carries the tombstone",
  mutatePluginState: "pluginStateChanged carries the state",
  createCampaignTimer: "campaignTimerChanged carries the timer",
  updateCampaignTimer: "campaignTimerChanged carries the timer",
  deleteCampaignTimer: "campaignTimerChanged carries the deletion",
  startCampaignTimer: "campaignTimerChanged carries the timer",
  pauseCampaignTimer: "campaignTimerChanged carries the timer",
  resetCampaignTimer: "campaignTimerChanged carries the timer",
  advanceCampaignTimerRound: "campaignTimerChanged carries the timer",
  addSoundscapeChannel: "soundscapeChanged carries the mix",
  updateSoundscapeChannel: "soundscapeChanged carries the mix",
  playSoundscapeChannel: "soundscapeChanged carries the mix",
  pauseSoundscapeChannel: "soundscapeChanged carries the mix",
  seekSoundscapeChannel: "soundscapeChanged carries the mix",
  removeSoundscapeChannel: "soundscapeChanged carries the mix",
  clearSoundscape: "soundscapeChanged carries the mix",
  forceOpenEntityWindow: "entityWindowForceOpened is the push",
  forceOpenImageWindow: "imageWindowForceOpened is the push",
  forceSyncViewport: "forceSyncViewport is the push",

  // The audio library is Storyteller prep, read when the Soundboard is opened
  // and never rendered anywhere a player is looking.
  uploadAudioTrack: "library management, not table state",
  renameAudioTrack: "library management, not table state",
  deleteAudioTrack: "library management, not table state",

  // Per-viewer state. Broadcasting it would tell other members where someone
  // else's windows are.
  saveWorkspaceState: "the caller's own desktop layout",
  markChatRead: "the caller's own read cursor",

  // Creates the campaign, so there is nobody subscribed to it yet.
  createCampaign: "no subscribers exist until it is created",
  createScenario: "no subscribers exist until it is created",
  copyCampaignAsScenario: "creates a separate scenario workspace",
  createCampaignFromScenario: "no subscribers exist until it is created",

  // Account, auth and platform administration: not campaign data, and in
  // several cases reachable with no campaign in scope at all.
  login: "not campaign data",
  logout: "not campaign data",
  registerUser: "not campaign data",
  requestPasswordReset: "not campaign data",
  resetPassword: "not campaign data",
  changePassword: "not campaign data",

  requestEmailChange: "not campaign data",
  confirmEmailChange: "not campaign data",
  // A ban takes effect on the banned user's own streams immediately —
  // `currentCampaignMembership` re-derives authorization per event, so they stop
  // receiving mid-session rather than at their next reconnect. What is left
  // stale is other members' rosters, which is cosmetic and resolves on their
  // next read; not worth a fan-out over every campaign a banned account touched.
  banUser: "takes effect on the banned user's own streams",
  unbanUser: "takes effect on the unbanned user's own streams",
  promoteToSysAdmin: "not campaign data",
  demoteFromSysAdmin: "not campaign data",
  createAdminInvite: "not campaign data",
  revokeAdminInvite: "not campaign data",
  createApiToken: "the caller's own credential",
  revokeApiToken: "the caller's own credential",
  revokeApiTokensForClient: "the caller's own credentials",
  revokeAllApiTokens: "the caller's own credentials",
  approveOAuthAuthorization: "the caller's own grant",
};

/**
 * Who may be told this row's id.
 *
 * Derived structurally, from getters every aggregate in `packages/domain`
 * already exposes, rather than from a per-resource table — which is what
 * keeps a new module from needing a line here. A row with no visibility of
 * its own (a map, a membership) is `EVERYONE`, which is the truth: those are
 * readable by any member.
 *
 * Note what the two "hidden" vocabularies have in common. `STORYTELLER` and
 * `PRIVATE` mean different things (`PRIVATE` on a note means its author, who
 * may be a Player) — but this only decides id disclosure, so treating both as
 * Storyteller-tier is safe in the direction that matters. A Player author who
 * is denied their own note's id still receives the ping and re-reads, and the
 * query answers correctly.
 */
export function audienceOf(subject: ChangeSubject | null): ChangeAudience {
  if (!subject) {
    return { kind: "STORYTELLERS" };
  }

  // Counters and timers phrase visibility as a boolean rather than an enum.
  if (typeof subject.VisibleToPlayers === "boolean") {
    return subject.VisibleToPlayers
      ? { kind: "EVERYONE" }
      : { kind: "STORYTELLERS" };
  }

  switch (subject.Visibility) {
    case undefined:
      return { kind: "EVERYONE" };
    case "PUBLIC":
    case "SHARED":
      return { kind: "EVERYONE" };
    case "TARGETED": {
      const recipientIds = (subject.RecipientIds ?? []).map((id) =>
        id.toString(),
      );
      // A note's author reads it as its recipients do. Only alongside them: an
      // empty list means "nobody left", which mayLearnId treats as PRIVATE.
      const authorId = subject.AuthorId?.toString();
      return {
        kind: "TARGETED",
        recipientIds:
          authorId && recipientIds.length > 0
            ? [...new Set([...recipientIds, authorId])]
            : recipientIds,
      };
    }
    default:
      // STORYTELLER, PRIVATE, and any visibility a future module adds. New
      // values are withheld until someone decides otherwise, the same
      // allow-list polarity `isStorytellerTier` argues for.
      return { kind: "STORYTELLERS" };
  }
}

/**
 * A marker or territory change, as the map it is drawn on: the map's id and
 * campaign, and the stricter of the two visibilities. A feature is hidden from
 * players when either it or its map is (`canViewMapFeature`), so its id-bearing
 * ping is too. A map that could not be loaded counts as hidden.
 */
export function mapFeatureSubject(
  map: ChangeSubject | null,
  feature: unknown,
): ChangeSubject | null {
  const featureSubject = isSubject(feature) ? feature : null;
  const mapId =
    map?.Id?.toString() ??
    (typeof (featureSubject as { MapId?: unknown } | null)?.MapId === "string"
      ? (featureSubject as { MapId: string }).MapId
      : undefined);
  const campaignId = map?.CampaignId ?? featureSubject?.CampaignId;

  if (!mapId || !campaignId) {
    return null;
  }

  const bothPublic =
    map?.Visibility === "PUBLIC" && featureSubject?.Visibility === "PUBLIC";

  return {
    Id: { toString: () => mapId },
    CampaignId: campaignId,
    Visibility: bothPublic ? "PUBLIC" : "STORYTELLER",
  };
}

/**
 * A relationship, with its visibility narrowed to STORYTELLER when either end
 * it names (a concealed end excepted, since that side is redacted rather than
 * required) is not PUBLIC. An end that cannot be loaded counts as hidden.
 */
export async function relationshipSubject(
  subject: ChangeSubject | null,
  context: GraphQLContext,
): Promise<ChangeSubject | null> {
  if (!subject) {
    return null;
  }

  const edge = subject as ChangeSubject & {
    SourceEntityId?: string;
    TargetEntityId?: string;
    ConcealedEndpoint?: string | null;
  };

  const ends = [
    edge.ConcealedEndpoint === "SOURCE" ? null : edge.SourceEntityId,
    edge.ConcealedEndpoint === "TARGET" ? null : edge.TargetEntityId,
  ].filter((id): id is string => typeof id === "string");

  const endsPublic = await Promise.all(
    ends.map(async (id) => {
      const entity = await context.entityService
        .findEntity(id)
        .catch(() => null);
      return entity?.Visibility === "PUBLIC";
    }),
  );

  if (endsPublic.every(Boolean)) {
    return subject;
  }

  return {
    Id: subject.Id,
    CampaignId: subject.CampaignId,
    Visibility: "STORYTELLER",
  };
}

function isSubject(value: unknown): value is ChangeSubject {
  return typeof value === "object" && value !== null;
}

/** The campaign the change belongs to, or null if it cannot be established. */
export function campaignIdOf(
  subject: ChangeSubject | null,
  args: MutationArgs,
  resource: CampaignDataResource,
): string | null {
  if (typeof subject?.CampaignId === "string") {
    return subject.CampaignId;
  }

  // The Campaign aggregate is the one whose *own* id is the campaign id.
  if (resource === "CAMPAIGN" && subject?.Id) {
    return subject.Id.toString();
  }

  if (typeof args.campaignId === "string") {
    return args.campaignId;
  }

  if (typeof args.input?.campaignId === "string") {
    return args.input.campaignId;
  }

  return null;
}

/** The id of the row that changed, or null when the change names no single row. */
export function subjectIdOf(
  subject: ChangeSubject | null,
  args: MutationArgs,
  spec: BroadcastSpec,
  context: GraphQLContext,
): string | null {
  if (spec.subjectId) {
    return spec.subjectId(args, context);
  }

  if (subject?.Id) {
    return subject.Id.toString();
  }

  // CampaignMember is a value object keyed by its user, not by an id of its
  // own — so for a membership change the user *is* the row.
  if (subject?.UserId) {
    return subject.UserId.toString();
  }

  if (typeof args.id === "string") {
    return args.id;
  }

  if (typeof args.input?.id === "string") {
    return args.input.id;
  }

  return null;
}

type AnyMutationResolver = (
  parent: unknown,
  args: MutationArgs,
  context: GraphQLContext,
  info: unknown,
) => unknown;

function broadcasting(
  spec: BroadcastSpec,
  resolver: AnyMutationResolver,
): AnyMutationResolver {
  return async (parent, args, context, info) => {
    // Run before the mutation, because for a delete this is the last moment
    // the row exists. A failure here must never fail the mutation — the worst
    // case is the ping the catch below still sends, with no id on it.
    const located = spec.locate
      ? await spec.locate(args ?? {}, context).catch(() => null)
      : null;
    const before = spec.onlyIf
      ? await spec.onlyIf.before(args ?? {}, context).catch(() => null)
      : null;
    const alsoSubjectIds = spec.alsoSubjectIds
      ? await spec.alsoSubjectIds(args ?? {}, context).catch((): string[] => [])
      : [];

    const result = await resolver(parent, args, context, info);

    // Only a mutation that actually succeeded is news. A thrown guard never
    // reaches here, and `false` from a delete means nothing was removed.
    if (result === false || result === null || result === undefined) {
      return result;
    }

    if (spec.onlyIf && !spec.onlyIf.changed(before, result)) {
      return result;
    }

    try {
      if (spec.campaignIds) {
        await publishToCampaigns(spec, args ?? {}, context);
      } else {
        const derived = spec.subjectFromResult
          ? spec.subjectFromResult(located, result)
          : (located ?? result);
        const subject = spec.refineSubject
          ? await spec
              .refineSubject(isSubject(derived) ? derived : null, context)
              .catch(() => null)
          : derived;

        publishChange(spec, args ?? {}, subject, context, alsoSubjectIds);
      }
    } catch {
      // A pub/sub failure degrades the UI to what it was before this file
      // existed — a window that refreshes when asked. It must not turn a
      // completed write into an error the caller will retry.
    }

    return result;
  };
}

/**
 * The user-scoped variant: one ping per campaign the subject belongs to.
 *
 * `MEMBER` with the user's own id and an `EVERYONE` audience, because that is
 * what is true — every member of a campaign can already see every other
 * member's display name and avatar, so there is nothing here to withhold, and
 * `MembersWindow` is the surface that re-reads.
 *
 * Failure is swallowed by the caller like every other publish: a profile saved
 * successfully must not be reported as an error because a fan-out query failed.
 */
async function publishToCampaigns(
  spec: BroadcastSpec,
  args: MutationArgs,
  context: GraphQLContext,
): Promise<void> {
  const actorUserId = context.currentUserId;
  const subjectUserId = spec.subjectId
    ? spec.subjectId(args, context)
    : actorUserId;
  const campaignIds = await spec.campaignIds!(args, context);

  for (const campaignId of campaignIds) {
    const publish = (resource: CampaignDataResource, id: string | null) => {
      const payload: CampaignDataChangedPayload = {
        campaignId,
        resource,
        action: spec.action,
        id,
        audience: { kind: "EVERYONE" },
        actorUserId,
      };

      context.pubSub.publish("campaignDataChanged", campaignId, payload);
    };

    publish(spec.resource, subjectUserId);
    for (const resource of spec.alsoRefresh ?? []) {
      publish(resource, null);
    }
  }
}

function publishChange(
  spec: BroadcastSpec,
  args: MutationArgs,
  rawSubject: unknown,
  context: GraphQLContext,
  alsoSubjectIds: readonly string[] = [],
): void {
  const subject = isSubject(rawSubject) ? rawSubject : null;
  const campaignId = campaignIdOf(subject, args, spec.resource);

  if (!campaignId) {
    // Nothing to scope the publish to. Deliberately silent rather than
    // thrown: the mutation itself has already succeeded, and the coverage
    // test is what is supposed to catch a spec that cannot locate its
    // campaign — not a caller's request, at runtime.
    return;
  }

  const audience: ChangeAudience = spec.storytellersOnly
    ? { kind: "STORYTELLERS" }
    : subject
      ? audienceOf(subject)
      : (spec.audience ?? audienceOf(null));
  const actorUserId = context.currentUserId;

  const publish = (
    resource: CampaignDataResource,
    action: CampaignDataAction,
    id: string | null,
    forResource: ChangeAudience,
  ): void => {
    const payload: CampaignDataChangedPayload = {
      campaignId,
      resource,
      action,
      id,
      audience: forResource,
      actorUserId,
    };

    context.pubSub.publish("campaignDataChanged", campaignId, payload);
  };

  const mainId = subjectIdOf(subject, args, spec, context);
  publish(spec.resource, spec.action, mainId, audience);

  for (const extraId of new Set(alsoSubjectIds)) {
    if (extraId !== mainId) {
      publish(spec.resource, spec.action, extraId, audience);
    }
  }

  const sendCompanions = spec.alsoRefreshWhen
    ? spec.alsoRefreshWhen(args)
    : true;

  for (const also of sendCompanions ? (spec.alsoRefresh ?? []) : []) {
    // No id: the companion resource is stale, but the row that changed there
    // is not the one this mutation returned, and guessing at it would be
    // worse than saying "re-read this kind".
    publish(also, "UPDATED", null, audience);
  }
}

/**
 * Publishes one ping per row a service changed on its own, outside the
 * mutation that is being broadcast — notes a reconcile unpinned after a link
 * target narrowed (NoteService.reconcileBacklinkPins). Each row's id is
 * disclosed to exactly the audience its own visibility allows, as for any
 * mutation's subject. No actor: the rewrite was nobody's edit.
 */
export function publishChangedRows(
  pubSub: GraphQLContext["pubSub"],
  campaignId: string,
  resource: CampaignDataResource,
  action: CampaignDataAction,
  rows: readonly ChangeSubject[],
): void {
  for (const row of rows) {
    const payload: CampaignDataChangedPayload = {
      campaignId,
      resource,
      action,
      id: row.Id?.toString() ?? null,
      audience: audienceOf(row),
      actorUserId: null,
    };
    pubSub.publish("campaignDataChanged", campaignId, payload);
  }
}

type ResolverMap = Record<string, unknown>;

/**
 * Wrap every `Mutation` field named in `MUTATION_BROADCASTS` so its success
 * publishes a `campaignDataChanged` ping.
 *
 * Composed with `withExecutionBudget` in schema.ts. Order between the two does
 * not matter: the budget wrapper charges units and this one publishes, and
 * neither reads what the other writes.
 */
export function withChangeBroadcast<T extends object>(
  resolverMaps: readonly T[],
): T[] {
  return resolverMaps.map((map) => {
    const mutations = (map as ResolverMap).Mutation;

    if (typeof mutations !== "object" || mutations === null) {
      return map;
    }

    const wrapped: ResolverMap = {};

    for (const [fieldName, value] of Object.entries(mutations as ResolverMap)) {
      const spec = MUTATION_BROADCASTS[fieldName];

      wrapped[fieldName] =
        spec && typeof value === "function"
          ? broadcasting(spec, value as AnyMutationResolver)
          : value;
    }

    return { ...map, Mutation: wrapped };
  });
}
