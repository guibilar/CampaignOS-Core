import type { $Enums, Prisma } from "@campaignos/database";
import { createWikiLinkPattern, isStorytellerTier } from "@campaignos/domain";
import type { CampaignRole } from "@campaignos/domain";

// Everything buildCampaignClonePlan reads from the source campaign. Field
// subsets of the Prisma rows (type-only import above — this module stays
// pure: rows in, plan out, no I/O), so the service can pass findMany results
// straight through.
export interface CloneSourceContent {
  campaign: {
    // The SOURCE campaign's id — used to confirm the theme background image
    // actually belongs to this campaign before copying it (see planFileCopy's
    // security note), never persisted onto the clone.
    id: string;
    description: string | null;
    disabledWindows: string[];
    combatMode: string;
    combatTurnSeconds: number;
    requireSheetApproval: boolean;
    systemId: string | null;
  };
  entities: Array<{
    id: string;
    type: string;
    category: $Enums.EntityCategory;
    isPlayerCharacter: boolean;
    hiddenFromGraph: boolean;
    name: string;
    description: string | null;
    icon: string | null;
    image: string | null;
    color: string | null;
    extensionValues: Prisma.JsonValue;
    sheetPublic: boolean;
    visibility: $Enums.Visibility;
    deletedAt: Date | null;
    createdAt?: Date;
  }>;
  // The source campaign's roster, read in the same snapshot. Decides whose
  // PRIVATE notes are Storyteller prep (kept) and whose are a player's own
  // journal (dropped) — see isNoteKept. Optional so a caller with no roster
  // keeps only the cloner's PRIVATE notes, the narrowest reading.
  members?: Array<{ userId: string; role: CampaignRole }>;
  tags: Array<{ id: string; name: string }>;
  entityTags: Array<{ entityId: string; tagId: string }>;
  relationships: Array<{
    sourceEntityId: string;
    targetEntityId: string;
    type: string;
    description: string | null;
    visibility: $Enums.RelationshipVisibility;
    concealedEndpoint: $Enums.RelationshipEndpoint | null;
    deletedAt: Date | null;
    createdAt?: Date;
  }>;
  notes: Array<{
    id: string;
    authorId: string;
    parentNoteId: string | null;
    title: string;
    content: string;
    visibility: $Enums.NoteVisibility;
    deletedAt: Date | null;
    createdAt?: Date;
  }>;
  noteLinks: Array<{
    noteId: string;
    targetEntityId: string | null;
    targetNoteId: string | null;
  }>;
  attachments: Array<{
    noteId: string;
    url: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
  }>;
  events: Array<{
    id: string;
    title: string;
    description: string | null;
    occurredAt: string;
    visibility: $Enums.EventVisibility;
    sortOrder: number;
    image: string | null;
  }>;
  eventParticipants: Array<{
    eventId: string;
    entityId: string;
    role: string | null;
  }>;
  maps: Array<{
    id: string;
    name: string;
    imageUrl: string | null;
    imageFileName: string | null;
    imageMimeType: string | null;
    imageSizeBytes: number | null;
    imageWidth: number | null;
    imageHeight: number | null;
    // Optional so a snapshot predating map visibility reads as the column's
    // own default, PUBLIC.
    visibility?: $Enums.MapVisibility;
    createdAt?: Date;
  }>;
  markers: Array<{
    mapId: string;
    entityId: string | null;
    name: string;
    lat: number;
    lng: number;
    description: string | null;
    visibility?: $Enums.MapVisibility;
    createdAt?: Date;
  }>;
  territories: Array<{
    mapId: string;
    entityId: string | null;
    name: string;
    type: string;
    geometry: Prisma.JsonValue;
    description: string | null;
    visibility?: $Enums.MapVisibility;
    createdAt?: Date;
  }>;
  counters: Array<{
    id: string;
    name: string;
    description: string | null;
    // Whether the table watches it fill. Left off the clone, every counter
    // the table could see became Storyteller-only (the column defaults false).
    visibleToPlayers: boolean;
    createdAt?: Date;
  }>;
  counterSteps: Array<{
    counterId: string;
    index: number;
    description: string | null;
  }>;
  timers: Array<{
    label: string;
    mode: string;
    durationSeconds: number | null;
    visibleToPlayers: boolean;
    // A setting, not runtime state: dropping it left a cloned round clock
    // that no longer advanced turns at zero (the column defaults false).
    autoAdvanceTurn: boolean;
    createdAt?: Date;
  }>;
  // The campaign's uploaded audio library. Channels (the live mix) are not
  // read: what was playing at another table is runtime state, like a timer's
  // elapsed time.
  audioTracks: Array<{
    name: string;
    url: string;
    fileName: string;
    mimeType: string;
    sizeBytes: number;
    durationSeconds: number;
    createdAt?: Date;
  }>;
  theme: {
    presetKey: string;
    timerSoundKey: string;
    backgroundImageUrl: string | null;
    backgroundImageFileName: string | null;
    backgroundImageMimeType: string | null;
    backgroundImageSizeBytes: number | null;
    backgroundImageWidth: number | null;
    backgroundImageHeight: number | null;
  } | null;
}

export interface CloneOptions {
  cloningUserId: string;
  targetName: string;
  // Omitted (undefined) keeps the source campaign's description; null gives
  // the new campaign none — an owner who cleared the field meant that.
  targetDescription?: string | null;
  targetKind: "CAMPAIGN" | "SCENARIO";
  // Injected so tests get deterministic ids; production passes
  // crypto.randomUUID.
  idFactory: () => string;
}

export interface FileCopy {
  sourceUrl: string;
  targetUrl: string;
}

export interface CampaignClonePlan {
  campaignId: string;
  inserts: {
    campaign: Prisma.CampaignCreateManyInput;
    member: Prisma.CampaignMemberCreateManyInput;
    tags: Prisma.TagCreateManyInput[];
    entities: Prisma.EntityCreateManyInput[];
    entityTags: Prisma.EntityTagCreateManyInput[];
    relationships: Prisma.RelationshipCreateManyInput[];
    // Ordered parent-before-child so a single sequential pass satisfies the
    // parentNoteId FK regardless of how the rows are inserted.
    notes: Prisma.NoteCreateManyInput[];
    noteLinks: Prisma.NoteLinkCreateManyInput[];
    attachments: Prisma.AttachmentCreateManyInput[];
    events: Prisma.EventCreateManyInput[];
    eventParticipants: Prisma.EventParticipantCreateManyInput[];
    maps: Prisma.MapCreateManyInput[];
    markers: Prisma.MarkerCreateManyInput[];
    territories: Prisma.TerritoryCreateManyInput[];
    counters: Prisma.CounterCreateManyInput[];
    counterSteps: Prisma.CounterStepCreateManyInput[];
    timers: Prisma.CampaignTimerCreateManyInput[];
    audioTracks: Prisma.AudioTrackCreateManyInput[];
    theme: Prisma.CampaignThemeCreateManyInput | null;
  };
  fileCopies: FileCopy[];
}

// Only files under /uploads/ with an extension LocalImageStore could have
// written are cloned; anything else (already-broken links, unexpected
// schemes) is carried over verbatim rather than aborting the whole clone.
const CLONABLE_UPLOAD_URL = /^\/uploads\/[^/]+\/[^/]+\.(jpg|png|gif|webp)$/;
// The same rule for LocalAudioStore's extensions.
const CLONABLE_AUDIO_URL = /^\/uploads\/[^/]+\/[^/]+\.(mp3|m4a|ogg|wav|weba)$/;

/**
 * Turns a source campaign's content into insert rows for a brand-new
 * campaign, with every cross-reference remapped to freshly generated ids
 * and player-related content stripped.
 *
 * What's stripped, and why (the scenario-preset contract — a scenario is
 * pre-session prep, so nothing that presumes actual players survives):
 * - soft-deleted entities/relationships/notes;
 * - player characters, cascading the way their hard delete would: the
 *   relationships touching them are dropped, their event participations are
 *   dropped (the event stays), marker/territory links are nulled (mirroring
 *   those FKs' onDelete: SetNull), and note-links to them are dropped;
 * - TARGETED relationships and TARGETED notes (per-player reveals have no
 *   meaning for other tables) — an excluded note takes its whole subtree,
 *   attachments and inbound links with it;
 * - PRIVATE notes written by a Player, an Observer or a former member — a
 *   player's own journal, which the Storyteller tier can read but which is
 *   not campaign prep. A PRIVATE note is readable by every Owner/
 *   Storyteller/Co-Storyteller (canViewNote), so a PRIVATE note whose author
 *   currently holds one of those roles is Storyteller prep and is KEPT, as
 *   are the cloner's own. SHARED notes are kept whoever wrote them; every
 *   kept note is re-authored to the cloner;
 * - members (read only to classify PRIVATE notes above, never copied),
 *   invites, sessions, dice rolls, workspace state, recipient rows and
 *   soundscape channels (the live mix), which are never read from the source
 *   at all (see PrismaCampaignCloner's queries). The audio LIBRARY is
 *   kept, files included — it is prep, like a map image.
 *
 * Every image URL the kept rows reference becomes a FileCopy entry pointing
 * at a fresh name under the NEW owning row's id, so the uploads
 * authorization chain (uploadsStaticHandler's resolveUploadOwner) works for
 * the clone with no changes.
 */
export function buildCampaignClonePlan(
  source: CloneSourceContent,
  options: CloneOptions,
): CampaignClonePlan {
  const { idFactory } = options;
  const fileCopies: FileCopy[] = [];

  // Plans a copy of `url` into the new owner's directory and returns the
  // URL the cloned row should store. Non-clonable URLs pass through.
  //
  // SECURITY: a legitimately-uploaded image always lives under its OWN row's
  // id (LocalImageStore saves entity images under the entity id, attachments
  // under the note id, etc.). But Entity.image is a free-form string a user
  // can set to any path, so we must confirm the source URL's owner segment is
  // `sourceOwnerId` before byte-copying it into the new owner's dir — copying
  // a URL that points at another tenant's upload would launder it past
  // uploadsStaticHandler's ownership check (it authorizes by the path's owner
  // segment, which the copy rewrites to the caller). A foreign/mismatched URL
  // is carried through uncopied: it stays an unauthorized reference for the
  // new owner (broken image), never a cross-tenant read.
  //
  // `sourceOwnerIds` may name more than one legitimate owner: a map image
  // predating multiple maps lives under its CAMPAIGN's id (the migration
  // that introduced maps carried the old MapImage url over as-is), not the
  // map's.
  function planFileCopy(
    url: string,
    sourceOwnerIds: string | readonly string[],
    newOwnerId: string,
    clonablePattern: RegExp = CLONABLE_UPLOAD_URL,
  ): string {
    const owners =
      typeof sourceOwnerIds === "string" ? [sourceOwnerIds] : sourceOwnerIds;
    const match = clonablePattern.exec(url);
    if (
      !match ||
      !owners.some((owner) => url.startsWith(`/uploads/${owner}/`))
    ) {
      return url;
    }
    const targetUrl = `/uploads/${newOwnerId}/${idFactory()}.${match[1]}`;
    fileCopies.push({ sourceUrl: url, targetUrl });
    return targetUrl;
  }

  const campaignId = idFactory();

  // --- Entities ---------------------------------------------------------
  const entityIdMap = new Map<string, string>();
  const keptEntities = source.entities.filter(
    (entity) => entity.deletedAt === null && !entity.isPlayerCharacter,
  );
  for (const entity of keptEntities) {
    entityIdMap.set(entity.id, idFactory());
  }

  const entities: Prisma.EntityCreateManyInput[] = keptEntities.map(
    (entity) => {
      const newId = entityIdMap.get(entity.id) as string;
      return {
        id: newId,
        campaignId,
        // A clone has no players yet, so nothing is player-owned.
        ownerUserId: null,
        type: entity.type,
        category: entity.category,
        isPlayerCharacter: false,
        hiddenFromGraph: entity.hiddenFromGraph,
        name: entity.name,
        description: entity.description,
        icon: entity.icon,
        image:
          entity.image === null
            ? null
            : planFileCopy(entity.image, entity.id, newId),
        color: entity.color,
        extensionValues: (entity.extensionValues ??
          {}) as Prisma.InputJsonValue,
        sheetPublic: entity.sheetPublic,
        visibility: entity.visibility,
        createdAt: entity.createdAt,
      };
    },
  );

  // --- Tags -------------------------------------------------------------
  // Only tags still attached to a kept entity. Copying every source tag
  // carried names that exist only on stripped player characters or
  // soft-deleted entities into the scenario, where nothing explains them.
  const keptEntityTags = source.entityTags.filter((entityTag) =>
    entityIdMap.has(entityTag.entityId),
  );
  const referencedTagIds = new Set(
    keptEntityTags.map((entityTag) => entityTag.tagId),
  );
  const tagIdMap = new Map<string, string>();
  for (const tag of source.tags) {
    if (referencedTagIds.has(tag.id)) {
      tagIdMap.set(tag.id, idFactory());
    }
  }
  const tags: Prisma.TagCreateManyInput[] = source.tags
    .filter((tag) => tagIdMap.has(tag.id))
    .map((tag) => ({
      id: tagIdMap.get(tag.id) as string,
      campaignId,
      name: tag.name,
    }));

  const entityTags: Prisma.EntityTagCreateManyInput[] = keptEntityTags
    .filter((entityTag) => tagIdMap.has(entityTag.tagId))
    .map((entityTag) => ({
      id: idFactory(),
      entityId: entityIdMap.get(entityTag.entityId) as string,
      tagId: tagIdMap.get(entityTag.tagId) as string,
    }));

  // --- Relationships ----------------------------------------------------
  const relationships: Prisma.RelationshipCreateManyInput[] =
    source.relationships
      .filter(
        (relationship) =>
          relationship.deletedAt === null &&
          relationship.visibility !== "TARGETED" &&
          entityIdMap.has(relationship.sourceEntityId) &&
          entityIdMap.has(relationship.targetEntityId),
      )
      .map((relationship) => ({
        id: idFactory(),
        campaignId,
        sourceEntityId: entityIdMap.get(relationship.sourceEntityId) as string,
        targetEntityId: entityIdMap.get(relationship.targetEntityId) as string,
        type: relationship.type,
        description: relationship.description,
        visibility: relationship.visibility,
        concealedEndpoint: relationship.concealedEndpoint,
        createdAt: relationship.createdAt,
      }));

  // --- Notes (subtree-aware filtering, parent-before-child ordering) -----
  const noteById = new Map(source.notes.map((note) => [note.id, note]));
  const storytellerTierAuthors = new Set(
    (source.members ?? [])
      .filter((member) => isStorytellerTier(member.role))
      .map((member) => member.userId),
  );
  const keptByNoteId = new Map<string, boolean>();

  function isNoteKept(noteId: string): boolean {
    const memo = keptByNoteId.get(noteId);
    if (memo !== undefined) {
      return memo;
    }

    const note = noteById.get(noteId);
    const keptOnItsOwn =
      note !== undefined &&
      note.deletedAt === null &&
      (note.visibility === "SHARED" ||
        (note.visibility === "PRIVATE" &&
          (note.authorId === options.cloningUserId ||
            storytellerTierAuthors.has(note.authorId))));
    // An excluded note takes its whole subtree with it — a child of a
    // dropped TARGETED/foreign-private note is gone too, however shareable
    // the child itself is.
    // Provisionally false while this note's ancestors are walked, so a
    // parentNoteId cycle (NoteService prevents them, but a row is still just
    // data) ends the recursion and drops the cycle instead of overflowing
    // the stack.
    keptByNoteId.set(noteId, false);
    const kept =
      keptOnItsOwn &&
      (note.parentNoteId === null || isNoteKept(note.parentNoteId));

    keptByNoteId.set(noteId, kept);
    return kept;
  }

  const keptNotes = source.notes.filter((note) => isNoteKept(note.id));

  // Parent-before-child: sort by ancestor-chain depth. Kept notes always
  // have kept (or no) parents, so depth is well-defined.
  const depthByNoteId = new Map<string, number>();
  function noteDepth(noteId: string): number {
    const memo = depthByNoteId.get(noteId);
    if (memo !== undefined) {
      return memo;
    }
    const note = noteById.get(noteId);
    // Same cycle guard as isNoteKept (kept notes can't form one, since a
    // cycle is dropped there, but the walk shouldn't rely on that).
    depthByNoteId.set(noteId, 0);
    const depth =
      note === undefined || note.parentNoteId === null
        ? 0
        : noteDepth(note.parentNoteId) + 1;
    depthByNoteId.set(noteId, depth);
    return depth;
  }
  keptNotes.sort((a, b) => noteDepth(a.id) - noteDepth(b.id));

  const noteIdMap = new Map<string, string>();
  for (const note of keptNotes) {
    noteIdMap.set(note.id, idFactory());
  }

  // The NoteLink rows are remapped below, but the body text names its
  // targets too: `[[Label|entity:<id>]]` (the form an entity's Notes tab
  // seeds every note with) would otherwise still point into the source
  // campaign — opening the old NPC for the owner, FORBIDDEN for everyone
  // else, and the first edit's re-parse would then drop the cloned links.
  // A target that was not carried over keeps its label as a plain
  // `[[Label]]`, which resolves by name in the new campaign if it can.
  function remapWikiLinks(content: string): string {
    return content.replace(
      createWikiLinkPattern(),
      (whole, label: string, kind?: string, targetId?: string) => {
        if (!kind || !targetId) {
          return whole;
        }
        const map = kind === "entity" ? entityIdMap : noteIdMap;
        const mapped = map.get(targetId.trim());
        if (!mapped) {
          return `[[${label.trim()}]]`;
        }
        // The target id is the LAST thing in the link, so it is the last
        // occurrence that gets replaced. Replacing the first one rewrote the
        // label instead whenever the label itself contained the id (a bare
        // `[[<uuid>|entity:<uuid>]]`), leaving the link pointing at the
        // source campaign. Splicing rather than rebuilding keeps the
        // author's spacing.
        const at = whole.lastIndexOf(targetId);
        return whole.slice(0, at) + mapped + whole.slice(at + targetId.length);
      },
    );
  }

  const notes: Prisma.NoteCreateManyInput[] = keptNotes.map((note) => ({
    id: noteIdMap.get(note.id) as string,
    campaignId,
    // The scenario's owner is the only person who exists in the clone;
    // Note.authorId is NOT NULL, so every kept note becomes theirs.
    authorId: options.cloningUserId,
    parentNoteId:
      note.parentNoteId === null
        ? null
        : (noteIdMap.get(note.parentNoteId) as string),
    title: note.title,
    content: remapWikiLinks(note.content),
    visibility: note.visibility,
    createdAt: note.createdAt,
  }));

  const noteLinks: Prisma.NoteLinkCreateManyInput[] = source.noteLinks
    .filter(
      (link) =>
        noteIdMap.has(link.noteId) &&
        (link.targetEntityId === null ||
          entityIdMap.has(link.targetEntityId)) &&
        (link.targetNoteId === null || noteIdMap.has(link.targetNoteId)) &&
        // A link needs a surviving target to mean anything.
        (link.targetEntityId !== null || link.targetNoteId !== null),
    )
    .map((link) => ({
      id: idFactory(),
      noteId: noteIdMap.get(link.noteId) as string,
      targetEntityId:
        link.targetEntityId === null
          ? null
          : (entityIdMap.get(link.targetEntityId) as string),
      targetNoteId:
        link.targetNoteId === null
          ? null
          : (noteIdMap.get(link.targetNoteId) as string),
    }));

  const attachments: Prisma.AttachmentCreateManyInput[] = source.attachments
    .filter((attachment) => noteIdMap.has(attachment.noteId))
    .map((attachment) => {
      const newNoteId = noteIdMap.get(attachment.noteId) as string;
      return {
        id: idFactory(),
        noteId: newNoteId,
        url: planFileCopy(attachment.url, attachment.noteId, newNoteId),
        fileName: attachment.fileName,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
      };
    });

  // --- Events (sessions are never cloned, so sessionId is always null) ---
  const eventIdMap = new Map<string, string>();
  for (const event of source.events) {
    eventIdMap.set(event.id, idFactory());
  }
  const events: Prisma.EventCreateManyInput[] = source.events.map((event) => {
    const newId = eventIdMap.get(event.id) as string;
    return {
      id: newId,
      campaignId,
      sessionId: null,
      title: event.title,
      description: event.description,
      occurredAt: event.occurredAt,
      // Carried over rather than left to default: a STORYTELLER event that
      // came back as PUBLIC in the clone would publish it to the new
      // campaign's table.
      visibility: event.visibility,
      // Likewise carried: the timeline's order is hand-built by the
      // Storyteller and is most of what a scenario is worth. Re-deriving it
      // would scramble the clone, and `sortOrder` has no default to fall back
      // on anyway.
      sortOrder: event.sortOrder,
      // Through planFileCopy so the file lands under the *new* event's id and
      // stays servable — and so a path owned by some other record is carried
      // through uncopied rather than laundered into this campaign.
      image:
        event.image === null
          ? null
          : planFileCopy(event.image, event.id, newId),
    };
  });

  const eventParticipants: Prisma.EventParticipantCreateManyInput[] =
    source.eventParticipants
      // Both ends, defensively: a row whose event isn't in this snapshot
      // would otherwise reach createMany with an undefined eventId.
      .filter(
        (participant) =>
          entityIdMap.has(participant.entityId) &&
          eventIdMap.has(participant.eventId),
      )
      .map((participant) => ({
        id: idFactory(),
        eventId: eventIdMap.get(participant.eventId) as string,
        entityId: entityIdMap.get(participant.entityId) as string,
        role: participant.role,
      }));

  // --- Maps -------------------------------------------------------------
  const mapIdMap = new Map<string, string>();
  for (const map of source.maps) {
    mapIdMap.set(map.id, idFactory());
  }
  const maps: Prisma.MapCreateManyInput[] = source.maps.map((map) => {
    const newId = mapIdMap.get(map.id) as string;
    return {
      id: newId,
      campaignId,
      name: map.name,
      imageUrl:
        map.imageUrl === null
          ? null
          : planFileCopy(map.imageUrl, [map.id, source.campaign.id], newId),
      imageFileName: map.imageFileName,
      imageMimeType: map.imageMimeType,
      imageSizeBytes: map.imageSizeBytes,
      imageWidth: map.imageWidth,
      imageHeight: map.imageHeight,
      // A hidden map stays hidden in the copy: its secret is prep too.
      visibility: map.visibility ?? "PUBLIC",
      createdAt: map.createdAt,
    };
  });

  // Dropped-entity links are nulled, not dropped — mirroring the live
  // schema's onDelete: SetNull: tidying world data must not erase pins.
  //
  // A feature whose map isn't in this snapshot is skipped rather than
  // written with an undefined mapId.
  const markers: Prisma.MarkerCreateManyInput[] = source.markers
    .filter((marker) => mapIdMap.has(marker.mapId))
    .map((marker) => ({
      id: idFactory(),
      campaignId,
      mapId: mapIdMap.get(marker.mapId) as string,
      entityId:
        marker.entityId === null
          ? null
          : (entityIdMap.get(marker.entityId) ?? null),
      name: marker.name,
      lat: marker.lat,
      lng: marker.lng,
      description: marker.description,
      visibility: marker.visibility ?? "PUBLIC",
      createdAt: marker.createdAt,
    }));

  const territories: Prisma.TerritoryCreateManyInput[] = source.territories
    .filter((territory) => mapIdMap.has(territory.mapId))
    .map((territory) => ({
      id: idFactory(),
      campaignId,
      mapId: mapIdMap.get(territory.mapId) as string,
      entityId:
        territory.entityId === null
          ? null
          : (entityIdMap.get(territory.entityId) ?? null),
      name: territory.name,
      type: territory.type,
      geometry: (territory.geometry ?? {}) as Prisma.InputJsonValue,
      description: territory.description,
      visibility: territory.visibility ?? "PUBLIC",
      createdAt: territory.createdAt,
    }));

  // --- Counters ---------------------------------------------------------
  // Definitions carry over, progress does not: a clock is prep, but how full
  // it got at another table says nothing about this one, so every clone
  // starts empty (Counter.filled defaults to 0 — deliberately not written).
  const counterIdMap = new Map<string, string>();
  for (const counter of source.counters) {
    counterIdMap.set(counter.id, idFactory());
  }
  const counters: Prisma.CounterCreateManyInput[] = source.counters.map(
    (counter) => ({
      id: counterIdMap.get(counter.id) as string,
      campaignId,
      name: counter.name,
      description: counter.description,
      visibleToPlayers: counter.visibleToPlayers,
      createdAt: counter.createdAt,
    }),
  );

  const counterSteps: Prisma.CounterStepCreateManyInput[] = source.counterSteps
    .filter((step) => counterIdMap.has(step.counterId))
    .map((step) => ({
      id: idFactory(),
      counterId: counterIdMap.get(step.counterId) as string,
      index: step.index,
      description: step.description,
    }));

  // --- Timers -----------------------------------------------------------
  // Same split as counters: the definitions are prep worth reusing ("Ritual
  // countdown", a 60s turn clock), the runtime state is not — how far another
  // table's clock had run says nothing about this one. Every clone therefore
  // lands IDLE at zero on round 1, which is just the column defaults, so
  // state/elapsedSeconds/startedAt/roundNumber are deliberately not written.
  const timers: Prisma.CampaignTimerCreateManyInput[] = source.timers.map(
    (timer) => ({
      id: idFactory(),
      campaignId,
      label: timer.label,
      mode: timer.mode,
      durationSeconds: timer.durationSeconds,
      visibleToPlayers: timer.visibleToPlayers,
      autoAdvanceTurn: timer.autoAdvanceTurn,
      createdAt: timer.createdAt,
    }),
  );

  // --- Audio library ----------------------------------------------------
  // LocalAudioStore keeps a track under its CAMPAIGN's id (the row doesn't
  // exist yet when the bytes land), so the owner check is the source
  // campaign and the copy goes under the new one. A track whose url names
  // anything else is not carried at all: unlike an image column, a track row
  // is nothing BUT its file, and a copy pointing at a foreign upload would be
  // a broken row at best.
  const audioTracks: Prisma.AudioTrackCreateManyInput[] = [];
  for (const track of source.audioTracks) {
    const url = planFileCopy(
      track.url,
      source.campaign.id,
      campaignId,
      CLONABLE_AUDIO_URL,
    );
    if (url === track.url) {
      continue;
    }
    audioTracks.push({
      id: idFactory(),
      campaignId,
      name: track.name,
      url,
      fileName: track.fileName,
      mimeType: track.mimeType,
      sizeBytes: track.sizeBytes,
      durationSeconds: track.durationSeconds,
      createdAt: track.createdAt,
    });
  }

  // --- Theme ------------------------------------------------------------
  const theme: Prisma.CampaignThemeCreateManyInput | null =
    source.theme === null
      ? null
      : {
          id: idFactory(),
          campaignId,
          presetKey: source.theme.presetKey,
          timerSoundKey: source.theme.timerSoundKey,
          backgroundImageUrl:
            source.theme.backgroundImageUrl === null
              ? null
              : planFileCopy(
                  source.theme.backgroundImageUrl,
                  source.campaign.id,
                  campaignId,
                ),
          backgroundImageFileName: source.theme.backgroundImageFileName,
          backgroundImageMimeType: source.theme.backgroundImageMimeType,
          backgroundImageSizeBytes: source.theme.backgroundImageSizeBytes,
          backgroundImageWidth: source.theme.backgroundImageWidth,
          backgroundImageHeight: source.theme.backgroundImageHeight,
        };

  return {
    campaignId,
    inserts: {
      campaign: {
        id: campaignId,
        name: options.targetName,
        description:
          options.targetDescription === undefined
            ? source.campaign.description
            : options.targetDescription,
        disabledWindows: source.campaign.disabledWindows,
        combatMode: source.campaign.combatMode,
        combatTurnSeconds: source.campaign.combatTurnSeconds,
        requireSheetApproval: source.campaign.requireSheetApproval,
        systemId: source.campaign.systemId,
        kind: options.targetKind,
      },
      member: {
        id: idFactory(),
        campaignId,
        userId: options.cloningUserId,
        role: "OWNER",
      },
      tags,
      entities,
      entityTags,
      relationships,
      notes,
      noteLinks,
      attachments,
      events,
      eventParticipants,
      maps,
      markers,
      territories,
      counters,
      counterSteps,
      timers,
      audioTracks,
      theme,
    },
    fileCopies,
  };
}
