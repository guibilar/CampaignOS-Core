/* eslint-disable */
import * as types from "./graphql";
import type { TypedDocumentNode as DocumentNode } from "@graphql-typed-document-node/core";

/**
 * Map of all GraphQL operations in the project.
 *
 * This map has several performance disadvantages:
 * 1. It is not tree-shakeable, so it will include all operations in the project.
 * 2. It is not minifiable, so the string of a GraphQL query will be multiple times inside the bundle.
 * 3. It does not support dead code elimination, so it will add unused operations.
 *
 * Therefore it is highly recommended to use the babel or swc plugin for production.
 * Learn more about it here: https://the-guild.dev/graphql/codegen/plugins/presets/preset-client#reducing-bundle-size
 */
type Documents = {
  "mutation AcceptCampaignInvite($token: String!) {\n  acceptCampaignInvite(token: $token) {\n    campaignId\n  }\n}": typeof types.AcceptCampaignInviteDocument;
  "mutation AddSoundscapeChannel($input: AddSoundscapeChannelInput!) {\n  addSoundscapeChannel(input: $input) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}": typeof types.AddSoundscapeChannelDocument;
  "mutation AddTagToEntity($entityId: ID!, $name: String!) {\n  addTagToEntity(entityId: $entityId, name: $name) {\n    id\n    tags {\n      id\n      name\n    }\n  }\n}": typeof types.AddTagToEntityDocument;
  "query AdminAuditLog($before: String, $limit: Int) {\n  adminAuditLog(before: $before, limit: $limit) {\n    entries {\n      id\n      action\n      createdAt\n      actor {\n        id\n        displayName\n      }\n      target {\n        id\n        displayName\n      }\n      targetType\n      targetId\n    }\n    hasMore\n  }\n}": typeof types.AdminAuditLogDocument;
  "query AdminInviteByToken($token: String!) {\n  adminInviteByToken(token: $token) {\n    email\n  }\n}": typeof types.AdminInviteByTokenDocument;
  "query AdminInvites {\n  adminInvites {\n    id\n    email\n    status\n    isExpired\n    createdAt\n  }\n}": typeof types.AdminInvitesDocument;
  "query AdminOwnedCampaigns($userId: ID!) {\n  adminOwnedCampaigns(userId: $userId) {\n    id\n    name\n    candidates {\n      userId\n      displayName\n      role\n    }\n  }\n}": typeof types.AdminOwnedCampaignsDocument;
  "mutation AdminTransferCampaignOwnership($campaignId: ID!, $userId: ID!) {\n  adminTransferCampaignOwnership(campaignId: $campaignId, userId: $userId)\n}": typeof types.AdminTransferCampaignOwnershipDocument;
  "query AdminUsers($before: String, $beforeId: ID, $limit: Int) {\n  adminUsers(before: $before, beforeId: $beforeId, limit: $limit) {\n    users {\n      id\n      email\n      displayName\n      role\n      isBanned\n      createdAt\n      lastLoginAt\n    }\n    hasMore\n  }\n}": typeof types.AdminUsersDocument;
  "mutation AdvanceCampaignTimerRound($id: ID!, $round: Int, $expectedStartedAt: String) {\n  advanceCampaignTimerRound(\n    id: $id\n    round: $round\n    expectedStartedAt: $expectedStartedAt\n  ) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}": typeof types.AdvanceCampaignTimerRoundDocument;
  "mutation AdvanceCounter($id: ID!) {\n  advanceCounter(id: $id) {\n    id\n    filled\n    isComplete\n    visibleToPlayers\n    currentStepDescription\n  }\n}": typeof types.AdvanceCounterDocument;
  "mutation ApproveOAuthAuthorization($input: ApproveOAuthAuthorizationInput!) {\n  approveOAuthAuthorization(input: $input)\n}": typeof types.ApproveOAuthAuthorizationDocument;
  "mutation ApproveSheetChangeRequest($id: ID!, $expectedUpdatedAt: String) {\n  approveSheetChangeRequest(id: $id, expectedUpdatedAt: $expectedUpdatedAt) {\n    id\n    status\n    reviewedAt\n    entity {\n      id\n      extensionValues\n      updatedAt\n    }\n  }\n}": typeof types.ApproveSheetChangeRequestDocument;
  "mutation ArchiveCampaign($id: ID!) {\n  archiveCampaign(id: $id)\n}": typeof types.ArchiveCampaignDocument;
  "mutation AttachParticipant($eventId: ID!, $entityId: ID!) {\n  attachParticipant(eventId: $eventId, entityId: $entityId) {\n    id\n    participants {\n      id\n      name\n    }\n  }\n}": typeof types.AttachParticipantDocument;
  "mutation AttachSessionAttendee($sessionId: ID!, $userId: ID!) {\n  attachSessionAttendee(sessionId: $sessionId, userId: $userId) {\n    id\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}": typeof types.AttachSessionAttendeeDocument;
  "mutation BanUser($userId: ID!) {\n  banUser(userId: $userId) {\n    id\n    isBanned\n  }\n}": typeof types.BanUserDocument;
  "query Campaign($id: ID!) {\n  campaign(id: $id) {\n    id\n    name\n    disabledWindows\n    combatMode\n    combatTurnSeconds\n    requireSheetApproval\n    systemId\n    kind\n    archivedAt\n    members {\n      userId\n      role\n      user {\n        id\n        displayName\n        avatarUrl\n      }\n    }\n  }\n}": typeof types.CampaignDocument;
  "query CampaignAudioLibraryUsage($campaignId: ID!) {\n  campaignAudioLibraryUsage(campaignId: $campaignId) {\n    trackCount\n    totalBytes\n    maxTracks\n    maxBytes\n  }\n}": typeof types.CampaignAudioLibraryUsageDocument;
  "query CampaignAudioTracks($campaignId: ID!) {\n  campaignAudioTracks(campaignId: $campaignId) {\n    id\n    name\n    url\n    fileName\n    mimeType\n    sizeBytes\n    durationSeconds\n  }\n}": typeof types.CampaignAudioTracksDocument;
  "query CampaignChatMessages($campaignId: ID!, $before: String, $limit: Int) {\n  campaignChatMessages(campaignId: $campaignId, before: $before, limit: $limit) {\n    hasMore\n    nextCursor\n    syncedAt\n    messages {\n      id\n      authorUserId\n      author {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      body\n      visibility\n      inCharacter\n      recipients {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      createdAt\n      editedAt\n      deletedAt\n      cursor\n    }\n  }\n}": typeof types.CampaignChatMessagesDocument;
  "query CampaignChatMessagesSince($campaignId: ID!, $after: String!, $limit: Int) {\n  campaignChatMessagesSince(campaignId: $campaignId, after: $after, limit: $limit) {\n    hasMore\n    syncedAt\n    messages {\n      id\n      authorUserId\n      author {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      body\n      visibility\n      inCharacter\n      recipients {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      createdAt\n      editedAt\n      deletedAt\n      cursor\n    }\n  }\n}": typeof types.CampaignChatMessagesSinceDocument;
  "query CampaignChatRevisionsSince($campaignId: ID!, $since: String!, $limit: Int) {\n  campaignChatRevisionsSince(\n    campaignId: $campaignId\n    since: $since\n    limit: $limit\n  ) {\n    hasMore\n    syncedAt\n    messages {\n      id\n      authorUserId\n      author {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      body\n      visibility\n      inCharacter\n      recipients {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      createdAt\n      editedAt\n      deletedAt\n      cursor\n    }\n  }\n}": typeof types.CampaignChatRevisionsSinceDocument;
  "query CampaignDiceRolls($campaignId: ID!, $before: String, $limit: Int, $entityId: ID) {\n  campaignDiceRolls(\n    campaignId: $campaignId\n    before: $before\n    limit: $limit\n    entityId: $entityId\n  ) {\n    hasMore\n    nextBefore\n    rolls {\n      id\n      sessionId\n      session {\n        id\n        sessionNumber\n      }\n      rollerUserId\n      roller {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      entityId\n      entity {\n        id\n        name\n        type\n      }\n      label\n      kind\n      metadataJson\n      groups {\n        sides\n        count\n        sign\n        results\n      }\n      modifier\n      total\n      createdAt\n    }\n  }\n}": typeof types.CampaignDiceRollsDocument;
  "query CampaignInviteByToken($token: String!) {\n  campaignInviteByToken(token: $token) {\n    campaignName\n    invitedUserId\n    invitedUserDisplayName\n    invitedUserAvatarUrl\n    role\n  }\n}": typeof types.CampaignInviteByTokenDocument;
  "query CampaignInvites($campaignId: ID!) {\n  campaignInvites(campaignId: $campaignId) {\n    id\n    invitedUser {\n      id\n      displayName\n      avatarUrl\n    }\n    role\n    status\n    isExpired\n    createdAt\n  }\n}": typeof types.CampaignInvitesDocument;
  "query CampaignSoundscape($campaignId: ID!) {\n  campaignSoundscape(campaignId: $campaignId) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}": typeof types.CampaignSoundscapeDocument;
  "query CampaignTags($campaignId: ID!) {\n  campaignTags(campaignId: $campaignId) {\n    id\n    name\n  }\n}": typeof types.CampaignTagsDocument;
  "query CampaignTheme($campaignId: ID!) {\n  campaignTheme(campaignId: $campaignId) {\n    campaignId\n    presetKey\n    timerSoundKey\n    backgroundImage {\n      url\n      fileName\n      width\n      height\n    }\n    updatedAt\n  }\n}": typeof types.CampaignThemeDocument;
  "query CampaignTimers($campaignId: ID!) {\n  campaignTimers(campaignId: $campaignId) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}": typeof types.CampaignTimersDocument;
  "query Campaigns {\n  campaigns {\n    id\n    name\n    description\n    archivedAt\n    disabledWindows\n    combatMode\n    combatTurnSeconds\n    requireSheetApproval\n    systemId\n    lastSessionAt\n    theme {\n      campaignId\n      presetKey\n      backgroundImage {\n        url\n      }\n    }\n    members {\n      userId\n      role\n    }\n  }\n}": typeof types.CampaignsDocument;
  "mutation ChangePassword($input: ChangePasswordInput!) {\n  changePassword(input: $input) {\n    token\n    user {\n      id\n      email\n    }\n  }\n}": typeof types.ChangePasswordDocument;
  "query CharacterOptions($campaignId: ID!) {\n  entities(campaignId: $campaignId, filter: {category: CHARACTER}) {\n    id\n    name\n    ownerUserId\n  }\n}": typeof types.CharacterOptionsDocument;
  "mutation ClearSoundscape($campaignId: ID!) {\n  clearSoundscape(campaignId: $campaignId) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}": typeof types.ClearSoundscapeDocument;
  "query Combatants($campaignId: ID!) {\n  entities(campaignId: $campaignId, filter: {category: CHARACTER}) {\n    id\n    name\n    type\n    visibility\n    ownerUserId\n    extensionValues\n    canViewSheet\n  }\n}": typeof types.CombatantsDocument;
  "mutation ConfirmEmailChange($token: String!) {\n  confirmEmailChange(token: $token)\n}": typeof types.ConfirmEmailChangeDocument;
  "mutation CopyCampaignAsScenario($input: CopyCampaignAsScenarioInput!) {\n  copyCampaignAsScenario(input: $input) {\n    id\n    name\n    kind\n  }\n}": typeof types.CopyCampaignAsScenarioDocument;
  "query Counters($campaignId: ID!) {\n  counters(campaignId: $campaignId) {\n    id\n    name\n    description\n    stepCount\n    filled\n    isComplete\n    visibleToPlayers\n    currentStepDescription\n    steps {\n      index\n      description\n    }\n  }\n}": typeof types.CountersDocument;
  "mutation CreateAdminInvite($input: CreateAdminInviteInput!) {\n  createAdminInvite(input: $input) {\n    id\n    email\n    status\n    createdAt\n  }\n}": typeof types.CreateAdminInviteDocument;
  "mutation CreateApiToken($input: CreateApiTokenInput!) {\n  createApiToken(input: $input) {\n    token\n    apiToken {\n      id\n      name\n      scope\n      campaignIds\n      expiresAt\n      isExpired\n      lastUsedAt\n      revokedAt\n      createdAt\n    }\n  }\n}": typeof types.CreateApiTokenDocument;
  "mutation CreateCampaign($input: CreateCampaignDTO!) {\n  createCampaign(input: $input) {\n    id\n    name\n    description\n    archivedAt\n    disabledWindows\n    combatMode\n    systemId\n    members {\n      userId\n      role\n    }\n  }\n}": typeof types.CreateCampaignDocument;
  "mutation CreateCampaignFromScenario($input: CreateCampaignFromScenarioInput!) {\n  createCampaignFromScenario(input: $input) {\n    id\n    name\n    description\n    kind\n  }\n}": typeof types.CreateCampaignFromScenarioDocument;
  "mutation CreateCampaignInvite($input: CreateCampaignInviteInput!) {\n  createCampaignInvite(input: $input) {\n    id\n    invitedUser {\n      id\n      displayName\n      avatarUrl\n    }\n    role\n    status\n    createdAt\n  }\n}": typeof types.CreateCampaignInviteDocument;
  "mutation CreateCampaignTimer($input: CreateCampaignTimerInput!) {\n  createCampaignTimer(input: $input) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}": typeof types.CreateCampaignTimerDocument;
  "mutation CreateCounter($input: CreateCounterInput!) {\n  createCounter(input: $input) {\n    id\n    name\n    description\n    stepCount\n    filled\n    visibleToPlayers\n    steps {\n      index\n      description\n    }\n  }\n}": typeof types.CreateCounterDocument;
  "mutation CreateEntity($input: CreateEntityInput!) {\n  createEntity(input: $input) {\n    id\n    name\n    type\n    category\n    description\n    image\n    color\n    visibility\n    hiddenFromGraph\n    isPlayerCharacter\n    ownerUserId\n    tags {\n      id\n      name\n    }\n  }\n}": typeof types.CreateEntityDocument;
  "mutation CreateEvent($input: CreateEventInput!) {\n  createEvent(input: $input) {\n    id\n    campaignId\n    title\n    description\n    occurredAt\n    visibility\n    sortOrder\n    sessionId\n    session {\n      id\n      sessionNumber\n    }\n    participants {\n      id\n      name\n    }\n    createdAt\n    updatedAt\n  }\n}": typeof types.CreateEventDocument;
  "mutation CreateMap($campaignId: ID!, $name: String!, $visibility: MapVisibility) {\n  createMap(campaignId: $campaignId, name: $name, visibility: $visibility) {\n    id\n    campaignId\n    name\n    imageUrl\n    imageWidth\n    imageHeight\n    visibility\n  }\n}": typeof types.CreateMapDocument;
  "mutation CreateMarker($input: CreateMarkerInput!) {\n  createMarker(input: $input) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      description\n      visibility\n    }\n    name\n    lat\n    lng\n    description\n    visibility\n  }\n}": typeof types.CreateMarkerDocument;
  "mutation CreateNote($input: CreateNoteInput!) {\n  createNote(input: $input) {\n    id\n    campaignId\n    authorId\n    title\n    content\n    visibility\n    recipientIds\n    createdAt\n    updatedAt\n  }\n}": typeof types.CreateNoteDocument;
  "mutation CreateRelationship($input: CreateRelationshipInput!) {\n  createRelationship(input: $input) {\n    id\n    sourceEntityId\n    targetEntityId\n    type\n    description\n    visibility\n    recipientIds\n  }\n}": typeof types.CreateRelationshipDocument;
  "mutation CreateScenario($input: CreateScenarioInput!) {\n  createScenario(input: $input) {\n    id\n    name\n    description\n    systemId\n    kind\n  }\n}": typeof types.CreateScenarioDocument;
  "mutation CreateSession($input: CreateSessionInput!) {\n  createSession(input: $input) {\n    id\n    sessionNumber\n    date\n    summary\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}": typeof types.CreateSessionDocument;
  "mutation CreateTerritory($input: CreateTerritoryInput!) {\n  createTerritory(input: $input) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      description\n      visibility\n    }\n    name\n    type\n    geometry\n    description\n    visibility\n  }\n}": typeof types.CreateTerritoryDocument;
  "mutation DeleteAttachment($id: ID!) {\n  deleteAttachment(id: $id)\n}": typeof types.DeleteAttachmentDocument;
  "mutation DeleteAudioTrack($id: ID!) {\n  deleteAudioTrack(id: $id)\n}": typeof types.DeleteAudioTrackDocument;
  "mutation DeleteCampaignBackgroundImage($campaignId: ID!) {\n  deleteCampaignBackgroundImage(campaignId: $campaignId)\n}": typeof types.DeleteCampaignBackgroundImageDocument;
  "mutation DeleteCampaignTimer($id: ID!) {\n  deleteCampaignTimer(id: $id)\n}": typeof types.DeleteCampaignTimerDocument;
  "mutation DeleteChatMessage($messageId: ID!) {\n  deleteChatMessage(messageId: $messageId) {\n    id\n    authorUserId\n    author {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    body\n    visibility\n    inCharacter\n    recipients {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}": typeof types.DeleteChatMessageDocument;
  "mutation DeleteCounter($id: ID!) {\n  deleteCounter(id: $id)\n}": typeof types.DeleteCounterDocument;
  "mutation DeleteEntity($id: ID!) {\n  deleteEntity(id: $id)\n}": typeof types.DeleteEntityDocument;
  "mutation DeleteEvent($id: ID!) {\n  deleteEvent(id: $id)\n}": typeof types.DeleteEventDocument;
  "mutation DeleteMap($id: ID!) {\n  deleteMap(id: $id)\n}": typeof types.DeleteMapDocument;
  "mutation DeleteMarker($id: ID!) {\n  deleteMarker(id: $id)\n}": typeof types.DeleteMarkerDocument;
  "mutation DeleteMyAccount($currentPassword: String!) {\n  deleteMyAccount(currentPassword: $currentPassword)\n}": typeof types.DeleteMyAccountDocument;
  "mutation DeleteNote($id: ID!) {\n  deleteNote(id: $id)\n}": typeof types.DeleteNoteDocument;
  "mutation DeleteRelationship($id: ID!) {\n  deleteRelationship(id: $id)\n}": typeof types.DeleteRelationshipDocument;
  "mutation DeleteSession($id: ID!) {\n  deleteSession(id: $id)\n}": typeof types.DeleteSessionDocument;
  "mutation DeleteTerritory($id: ID!) {\n  deleteTerritory(id: $id)\n}": typeof types.DeleteTerritoryDocument;
  "mutation DemoteFromSysAdmin($userId: ID!) {\n  demoteFromSysAdmin(userId: $userId) {\n    id\n    role\n  }\n}": typeof types.DemoteFromSysAdminDocument;
  "mutation DetachParticipant($eventId: ID!, $entityId: ID!) {\n  detachParticipant(eventId: $eventId, entityId: $entityId) {\n    id\n    participants {\n      id\n      name\n    }\n  }\n}": typeof types.DetachParticipantDocument;
  "mutation DetachSessionAttendee($sessionId: ID!, $userId: ID!) {\n  detachSessionAttendee(sessionId: $sessionId, userId: $userId) {\n    id\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}": typeof types.DetachSessionAttendeeDocument;
  "mutation EditChatMessage($input: EditChatMessageInput!) {\n  editChatMessage(input: $input) {\n    id\n    authorUserId\n    author {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    body\n    visibility\n    inCharacter\n    recipients {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}": typeof types.EditChatMessageDocument;
  "query Entities($campaignId: ID!, $filter: EntityFilter, $after: ID) {\n  entities(campaignId: $campaignId, filter: $filter, after: $after) {\n    id\n    name\n    description\n    type\n    category\n    isPlayerCharacter\n    ownerUserId\n    hiddenFromGraph\n    image\n    color\n    visibility\n    createdAt\n    updatedAt\n    tags {\n      id\n      name\n    }\n    pageCursor\n  }\n}": typeof types.EntitiesDocument;
  "query Entity($id: ID!) {\n  entity(id: $id) {\n    id\n    campaignId\n    name\n    type\n    category\n    description\n    image\n    color\n    extensionValues\n    canViewSheet\n    sheetPublic\n    visibility\n    isPlayerCharacter\n    ownerUserId\n    ownerMember {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    hiddenFromGraph\n    tags {\n      id\n      name\n    }\n    createdAt\n    updatedAt\n  }\n}": typeof types.EntityDocument;
  "query EntityMapAppearances($id: ID!) {\n  entity(id: $id) {\n    id\n    markers {\n      id\n      mapId\n      name\n      lat\n      lng\n      description\n      visibility\n    }\n    territories {\n      id\n      mapId\n      name\n      type\n      geometry\n      description\n      visibility\n    }\n  }\n}": typeof types.EntityMapAppearancesDocument;
  "query EntityNotes($id: ID!, $after: ID) {\n  entity(id: $id) {\n    id\n    backlinks(after: $after) {\n      id\n      authorId\n      title\n      content\n      visibility\n      recipientIds\n      updatedAt\n    }\n  }\n}": typeof types.EntityNotesDocument;
  "query EntityTypeChangePreview($id: ID!, $type: String!) {\n  entityTypeChangePreview(id: $id, type: $type) {\n    keptKeys\n    droppedKeys\n  }\n}": typeof types.EntityTypeChangePreviewDocument;
  "query Event($id: ID!) {\n  event(id: $id) {\n    id\n    campaignId\n    title\n    description\n    occurredAt\n    visibility\n    sortOrder\n    image\n    sessionId\n    session {\n      id\n      sessionNumber\n      date\n    }\n    participants {\n      id\n      name\n      type\n      category\n      description\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    createdAt\n    updatedAt\n  }\n}": typeof types.EventDocument;
  "query Events($campaignId: ID!) {\n  events(campaignId: $campaignId) {\n    id\n    campaignId\n    title\n    description\n    occurredAt\n    visibility\n    sortOrder\n    sessionId\n    session {\n      id\n      sessionNumber\n    }\n    participants {\n      id\n      name\n    }\n    createdAt\n    updatedAt\n  }\n}": typeof types.EventsDocument;
  "mutation FinalizeSession($id: ID!) {\n  finalizeSession(id: $id) {\n    id\n    status\n  }\n}": typeof types.FinalizeSessionDocument;
  "mutation ForceOpenEntityWindow($input: ForceOpenEntityWindowInput!) {\n  forceOpenEntityWindow(input: $input)\n}": typeof types.ForceOpenEntityWindowDocument;
  "mutation ForceOpenEventWindow($input: ForceOpenEventWindowInput!) {\n  forceOpenEventWindow(input: $input) {\n    id\n    visibility\n  }\n}": typeof types.ForceOpenEventWindowDocument;
  "mutation ForceOpenImageWindow($input: ForceOpenImageWindowInput!) {\n  forceOpenImageWindow(input: $input)\n}": typeof types.ForceOpenImageWindowDocument;
  "mutation ForceSyncViewport($input: ForceSyncViewportInput!) {\n  forceSyncViewport(input: $input)\n}": typeof types.ForceSyncViewportDocument;
  "mutation LeaveCampaign($campaignId: ID!) {\n  leaveCampaign(campaignId: $campaignId)\n}": typeof types.LeaveCampaignDocument;
  "mutation Login($input: LoginInput!) {\n  login(input: $input) {\n    user {\n      id\n      email\n    }\n  }\n}": typeof types.LoginDocument;
  "mutation Logout {\n  logout\n}": typeof types.LogoutDocument;
  "query Maps($campaignId: ID!, $after: ID) {\n  maps(campaignId: $campaignId, after: $after) {\n    id\n    campaignId\n    name\n    imageUrl\n    imageFileName\n    imageWidth\n    imageHeight\n    visibility\n  }\n}": typeof types.MapsDocument;
  "mutation MarkChatRead($campaignId: ID!, $cursor: String!) {\n  markChatRead(campaignId: $campaignId, cursor: $cursor)\n}": typeof types.MarkChatReadDocument;
  "query Markers($campaignId: ID!, $mapId: ID!, $after: ID) {\n  markers(campaignId: $campaignId, mapId: $mapId, after: $after) {\n    id\n    mapId\n    entityId\n    entity {\n      id\n      name\n      type\n      category\n      description\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    name\n    lat\n    lng\n    description\n    visibility\n  }\n}": typeof types.MarkersDocument;
  "query Me {\n  me {\n    id\n    email\n    campaignOsNumber\n    displayName\n    avatarUrl\n    role\n  }\n}": typeof types.MeDocument;
  "mutation MoveEvent($eventId: ID!, $afterEventId: ID) {\n  moveEvent(eventId: $eventId, afterEventId: $afterEventId) {\n    id\n    sortOrder\n  }\n}": typeof types.MoveEventDocument;
  "mutation MoveNote($id: ID!, $parentNoteId: ID) {\n  moveNote(id: $id, parentNoteId: $parentNoteId) {\n    id\n    title\n    parentNoteId\n    hasHiddenParent\n  }\n}": typeof types.MoveNoteDocument;
  "mutation MutatePluginState($campaignId: ID!, $pluginId: ID!, $key: String!, $method: String!, $argsJson: String!) {\n  mutatePluginState(\n    campaignId: $campaignId\n    pluginId: $pluginId\n    key: $key\n    method: $method\n    argsJson: $argsJson\n  ) {\n    campaignId\n    pluginId\n    key\n    state\n  }\n}": typeof types.MutatePluginStateDocument;
  "query MyApiTokens {\n  myApiTokens {\n    truncated\n    tokens {\n      id\n      name\n      scope\n      campaignIds\n      expiresAt\n      isExpired\n      lastUsedAt\n      revokedAt\n      createdAt\n      clientId\n    }\n  }\n}": typeof types.MyApiTokensDocument;
  "query MyScenarios {\n  myScenarios {\n    id\n    name\n    description\n    disabledWindows\n    combatMode\n    combatTurnSeconds\n    systemId\n    kind\n    updatedAt\n    theme {\n      campaignId\n      presetKey\n      backgroundImage {\n        url\n      }\n    }\n    members {\n      userId\n      role\n    }\n  }\n}": typeof types.MyScenariosDocument;
  "query MySheetChangeRequest($entityId: ID!) {\n  mySheetChangeRequest(entityId: $entityId) {\n    id\n    status\n    proposedExtensionValues\n    createdAt\n    updatedAt\n  }\n}": typeof types.MySheetChangeRequestDocument;
  "query MySheetChangeRequestById($id: ID!) {\n  mySheetChangeRequestById(id: $id) {\n    id\n    status\n    reviewerUserId\n    reviewedAt\n  }\n}": typeof types.MySheetChangeRequestByIdDocument;
  "query MyWorkspaceState($campaignId: ID!) {\n  myWorkspaceState(campaignId: $campaignId) {\n    id\n    layout\n    recentEntityIds\n    theme\n    presets\n    preferences\n    updatedAt\n  }\n}": typeof types.MyWorkspaceStateDocument;
  "query Note($id: ID!, $afterChildren: ID, $afterBacklinks: ID) {\n  note(id: $id) {\n    id\n    campaignId\n    authorId\n    title\n    content\n    visibility\n    recipientIds\n    createdAt\n    updatedAt\n    linkedEntities {\n      id\n      name\n      type\n      category\n      description\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    linkedNotes {\n      id\n      title\n    }\n    children(after: $afterChildren) {\n      id\n      authorId\n      title\n      content\n      visibility\n    }\n    backlinks(after: $afterBacklinks) {\n      id\n      title\n    }\n    attachments {\n      id\n      url\n      fileName\n      mimeType\n      sizeBytes\n      createdAt\n    }\n  }\n}": typeof types.NoteDocument;
  "query Notes($campaignId: ID!, $after: ID) {\n  notes(campaignId: $campaignId, after: $after) {\n    id\n    authorId\n    title\n    parentNoteId\n    hasHiddenParent\n    visibility\n    recipientIds\n    createdAt\n    updatedAt\n  }\n}": typeof types.NotesDocument;
  "query OAuthConsentRequest($clientId: ID!, $redirectUri: String!) {\n  oauthConsentRequest(clientId: $clientId, redirectUri: $redirectUri) {\n    clientId\n    clientName\n    redirectHost\n  }\n}": typeof types.OAuthConsentRequestDocument;
  "subscription OnCampaignChatMessage($campaignId: ID!) {\n  campaignChatMessage(campaignId: $campaignId) {\n    id\n    authorUserId\n    author {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    body\n    visibility\n    inCharacter\n    recipients {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}": typeof types.OnCampaignChatMessageDocument;
  "subscription OnCampaignChatMessageChanged($campaignId: ID!) {\n  campaignChatMessageChanged(campaignId: $campaignId) {\n    id\n    authorUserId\n    author {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    body\n    visibility\n    inCharacter\n    recipients {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}": typeof types.OnCampaignChatMessageChangedDocument;
  "subscription OnCampaignDataChanged($campaignId: ID!) {\n  campaignDataChanged(campaignId: $campaignId) {\n    resource\n    action\n    id\n    actorUserId\n  }\n}": typeof types.OnCampaignDataChangedDocument;
  "subscription OnCampaignDiceRolled($campaignId: ID!) {\n  campaignDiceRolled(campaignId: $campaignId) {\n    id\n    sessionId\n    session {\n      id\n      sessionNumber\n    }\n    rollerUserId\n    roller {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    entityId\n    entity {\n      id\n      name\n      type\n    }\n    label\n    kind\n    metadataJson\n    groups {\n      sides\n      count\n      sign\n      results\n    }\n    modifier\n    total\n    createdAt\n  }\n}": typeof types.OnCampaignDiceRolledDocument;
  "subscription OnCampaignTimerChanged($campaignId: ID!) {\n  campaignTimerChanged(campaignId: $campaignId) {\n    kind\n    timerId\n    timer {\n      id\n      campaignId\n      label\n      mode\n      state\n      durationSeconds\n      elapsedSeconds\n      startedAt\n      roundNumber\n      visibleToPlayers\n      autoAdvanceTurn\n      serverNow\n    }\n  }\n}": typeof types.OnCampaignTimerChangedDocument;
  "subscription OnEntityWindowForceOpened($campaignId: ID!) {\n  entityWindowForceOpened(campaignId: $campaignId) {\n    id\n    campaignId\n    type\n    category\n    name\n    description\n    image\n    color\n    visibility\n    hiddenFromGraph\n  }\n}": typeof types.OnEntityWindowForceOpenedDocument;
  "subscription OnEventWindowForceOpened($campaignId: ID!) {\n  eventWindowForceOpened(campaignId: $campaignId) {\n    id\n    title\n  }\n}": typeof types.OnEventWindowForceOpenedDocument;
  "subscription OnForceSyncViewport($campaignId: ID!) {\n  forceSyncViewport(campaignId: $campaignId) {\n    campaignId\n    mapId\n    center {\n      lat\n      lng\n    }\n    zoom\n    broadcasterId\n  }\n}": typeof types.OnForceSyncViewportDocument;
  "subscription OnImageWindowForceOpened($campaignId: ID!) {\n  imageWindowForceOpened(campaignId: $campaignId) {\n    id\n    url\n    caption\n  }\n}": typeof types.OnImageWindowForceOpenedDocument;
  "subscription OnPluginStateChanged($campaignId: ID!, $pluginId: ID!, $key: String!) {\n  pluginStateChanged(campaignId: $campaignId, pluginId: $pluginId, key: $key) {\n    campaignId\n    pluginId\n    key\n    state\n  }\n}": typeof types.OnPluginStateChangedDocument;
  "subscription OnSoundscapeChanged($campaignId: ID!) {\n  soundscapeChanged(campaignId: $campaignId) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}": typeof types.OnSoundscapeChangedDocument;
  "mutation PauseCampaignTimer($id: ID!) {\n  pauseCampaignTimer(id: $id) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}": typeof types.PauseCampaignTimerDocument;
  "mutation PauseSession($id: ID!) {\n  pauseSession(id: $id) {\n    id\n    status\n  }\n}": typeof types.PauseSessionDocument;
  "mutation PauseSoundscapeChannel($id: ID!) {\n  pauseSoundscapeChannel(id: $id) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}": typeof types.PauseSoundscapeChannelDocument;
  "mutation PlaySoundscapeChannel($id: ID!) {\n  playSoundscapeChannel(id: $id) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}": typeof types.PlaySoundscapeChannelDocument;
  "query PluginState($campaignId: ID!, $pluginId: ID!, $key: String!) {\n  pluginState(campaignId: $campaignId, pluginId: $pluginId, key: $key) {\n    campaignId\n    pluginId\n    key\n    state\n  }\n}": typeof types.PluginStateDocument;
  "mutation PromoteToSysAdmin($userId: ID!) {\n  promoteToSysAdmin(userId: $userId) {\n    id\n    role\n  }\n}": typeof types.PromoteToSysAdminDocument;
  "mutation Register($input: RegisterUserInput!) {\n  registerUser(input: $input) {\n    user {\n      id\n      email\n      displayName\n      role\n    }\n  }\n}": typeof types.RegisterDocument;
  "mutation RegressCounter($id: ID!) {\n  regressCounter(id: $id) {\n    id\n    filled\n    isComplete\n    visibleToPlayers\n    currentStepDescription\n  }\n}": typeof types.RegressCounterDocument;
  "mutation RejectSheetChangeRequest($id: ID!, $expectedUpdatedAt: String) {\n  rejectSheetChangeRequest(id: $id, expectedUpdatedAt: $expectedUpdatedAt) {\n    id\n    status\n    reviewedAt\n  }\n}": typeof types.RejectSheetChangeRequestDocument;
  "query Relationships($campaignId: ID!, $after: ID) {\n  relationships(campaignId: $campaignId, after: $after) {\n    id\n    sourceEntityId\n    targetEntityId\n    concealedEndpoint\n    type\n    description\n    visibility\n    recipientIds\n  }\n}\n\nquery EntityRelationships($campaignId: ID!, $entityId: ID!, $after: ID) {\n  relationships(campaignId: $campaignId, entityId: $entityId, after: $after) {\n    id\n    sourceEntityId\n    targetEntityId\n    sourceEntity {\n      id\n      name\n      description\n      type\n      category\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    targetEntity {\n      id\n      name\n      description\n      type\n      category\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    concealedEndpoint\n    type\n    description\n    visibility\n    recipientIds\n  }\n}": typeof types.RelationshipsDocument;
  "mutation RemoveAvatar {\n  removeAvatar {\n    id\n    avatarUrl\n  }\n}": typeof types.RemoveAvatarDocument;
  "mutation RemoveCampaignMember($campaignId: ID!, $userId: ID!) {\n  removeCampaignMember(campaignId: $campaignId, userId: $userId)\n}": typeof types.RemoveCampaignMemberDocument;
  "mutation RemoveEventImage($eventId: ID!) {\n  removeEventImage(eventId: $eventId) {\n    id\n    image\n  }\n}": typeof types.RemoveEventImageDocument;
  "mutation RemoveMapImage($mapId: ID!) {\n  removeMapImage(mapId: $mapId) {\n    id\n    imageUrl\n  }\n}": typeof types.RemoveMapImageDocument;
  "mutation RemoveSoundscapeChannel($id: ID!) {\n  removeSoundscapeChannel(id: $id) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}": typeof types.RemoveSoundscapeChannelDocument;
  "mutation RemoveTagFromEntity($entityId: ID!, $tagId: ID!) {\n  removeTagFromEntity(entityId: $entityId, tagId: $tagId) {\n    id\n    tags {\n      id\n      name\n    }\n  }\n}": typeof types.RemoveTagFromEntityDocument;
  "mutation RenameAudioTrack($id: ID!, $name: String!) {\n  renameAudioTrack(id: $id, name: $name) {\n    id\n    name\n  }\n}": typeof types.RenameAudioTrackDocument;
  "mutation RenameMap($id: ID!, $name: String!) {\n  renameMap(id: $id, name: $name) {\n    id\n    name\n  }\n}": typeof types.RenameMapDocument;
  "mutation RequestEmailChange($newEmail: String!, $currentPassword: String!) {\n  requestEmailChange(newEmail: $newEmail, currentPassword: $currentPassword)\n}": typeof types.RequestEmailChangeDocument;
  "mutation RequestPasswordReset($email: String!) {\n  requestPasswordReset(email: $email)\n}": typeof types.RequestPasswordResetDocument;
  "mutation ResetCampaignTimer($id: ID!) {\n  resetCampaignTimer(id: $id) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}": typeof types.ResetCampaignTimerDocument;
  "mutation ResetPassword($token: String!, $newPassword: String!) {\n  resetPassword(token: $token, newPassword: $newPassword)\n}": typeof types.ResetPasswordDocument;
  "mutation RevokeAdminInvite($inviteId: ID!) {\n  revokeAdminInvite(inviteId: $inviteId)\n}": typeof types.RevokeAdminInviteDocument;
  "mutation RevokeAllApiTokens {\n  revokeAllApiTokens\n}": typeof types.RevokeAllApiTokensDocument;
  "mutation RevokeApiToken($id: ID!) {\n  revokeApiToken(id: $id)\n}": typeof types.RevokeApiTokenDocument;
  "mutation RevokeApiTokensForClient($clientId: ID!) {\n  revokeApiTokensForClient(clientId: $clientId)\n}": typeof types.RevokeApiTokensForClientDocument;
  "mutation RevokeCampaignInvite($campaignId: ID!, $inviteId: ID!) {\n  revokeCampaignInvite(campaignId: $campaignId, inviteId: $inviteId)\n}": typeof types.RevokeCampaignInviteDocument;
  "mutation RollDice($input: RollDiceInput!) {\n  rollDice(input: $input) {\n    id\n    campaignId\n    sessionId\n    rollerUserId\n    entityId\n    label\n    kind\n    metadataJson\n    groups {\n      sides\n      count\n      sign\n      results\n    }\n    modifier\n    total\n    createdAt\n  }\n}": typeof types.RollDiceDocument;
  "mutation SaveWorkspaceState($input: SaveWorkspaceStateInput!) {\n  saveWorkspaceState(input: $input) {\n    id\n    updatedAt\n  }\n}": typeof types.SaveWorkspaceStateDocument;
  "query SearchCampaign($campaignId: ID!, $query: String!, $types: [SearchResultType!], $limit: Int) {\n  searchCampaign(\n    campaignId: $campaignId\n    query: $query\n    types: $types\n    limit: $limit\n  ) {\n    query\n    totalCount\n    groups {\n      type\n      hasMore\n      hits {\n        id\n        type\n        title\n        subtitle\n        rank\n        updatedAt\n        author {\n          userId\n          user {\n            id\n            displayName\n          }\n        }\n        snippet {\n          text\n          matched\n        }\n      }\n    }\n  }\n}": typeof types.SearchCampaignDocument;
  "mutation SeekSoundscapeChannel($id: ID!, $positionSeconds: Float!) {\n  seekSoundscapeChannel(id: $id, positionSeconds: $positionSeconds) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}": typeof types.SeekSoundscapeChannelDocument;
  "mutation SendChatMessage($input: SendChatMessageInput!) {\n  sendChatMessage(input: $input) {\n    id\n    authorUserId\n    body\n    visibility\n    inCharacter\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}": typeof types.SendChatMessageDocument;
  "query Sessions($campaignId: ID!) {\n  sessions(campaignId: $campaignId) {\n    id\n    sessionNumber\n    date\n    summary\n    status\n    visibility\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}": typeof types.SessionsDocument;
  "mutation SetCampaignThemePreset($campaignId: ID!, $presetKey: String!) {\n  setCampaignThemePreset(campaignId: $campaignId, presetKey: $presetKey) {\n    campaignId\n    presetKey\n    timerSoundKey\n    updatedAt\n  }\n}": typeof types.SetCampaignThemePresetDocument;
  "mutation SetCampaignTimerSoundStyle($campaignId: ID!, $timerSoundKey: String!) {\n  setCampaignTimerSoundStyle(\n    campaignId: $campaignId\n    timerSoundKey: $timerSoundKey\n  ) {\n    campaignId\n    presetKey\n    timerSoundKey\n    updatedAt\n  }\n}": typeof types.SetCampaignTimerSoundStyleDocument;
  "mutation SetCounterProgress($id: ID!, $filled: Int!) {\n  setCounterProgress(id: $id, filled: $filled) {\n    id\n    filled\n    isComplete\n    visibleToPlayers\n    currentStepDescription\n  }\n}": typeof types.SetCounterProgressDocument;
  "mutation SetMapVisibility($id: ID!, $visibility: MapVisibility!) {\n  setMapVisibility(id: $id, visibility: $visibility) {\n    id\n    visibility\n  }\n}": typeof types.SetMapVisibilityDocument;
  "mutation SetSessionVisibility($id: ID!, $visibility: SessionVisibility!) {\n  setSessionVisibility(id: $id, visibility: $visibility) {\n    id\n    visibility\n  }\n}": typeof types.SetSessionVisibilityDocument;
  "query SheetChangeRequests($campaignId: ID!, $status: SheetChangeRequestStatus) {\n  sheetChangeRequests(campaignId: $campaignId, status: $status) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      extensionValues\n      updatedAt\n    }\n    requesterUserId\n    requesterMember {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    proposedExtensionValues\n    status\n    createdAt\n    updatedAt\n  }\n}": typeof types.SheetChangeRequestsDocument;
  "mutation StartCampaignTimer($id: ID!) {\n  startCampaignTimer(id: $id) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}": typeof types.StartCampaignTimerDocument;
  "mutation StartSession($id: ID!) {\n  startSession(id: $id) {\n    id\n    status\n  }\n}": typeof types.StartSessionDocument;
  "mutation SubmitSheetChangeRequest($input: SubmitSheetChangeRequestInput!) {\n  submitSheetChangeRequest(input: $input) {\n    id\n    status\n    proposedExtensionValues\n    createdAt\n    updatedAt\n  }\n}": typeof types.SubmitSheetChangeRequestDocument;
  "query Territories($campaignId: ID!, $mapId: ID!, $after: ID) {\n  territories(campaignId: $campaignId, mapId: $mapId, after: $after) {\n    id\n    mapId\n    entityId\n    entity {\n      id\n      name\n      type\n      category\n      description\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    name\n    type\n    geometry\n    description\n    visibility\n  }\n}": typeof types.TerritoriesDocument;
  "mutation TransferCampaignOwnership($campaignId: ID!, $userId: ID!) {\n  transferCampaignOwnership(campaignId: $campaignId, userId: $userId) {\n    userId\n    role\n  }\n}": typeof types.TransferCampaignOwnershipDocument;
  "mutation UnbanUser($userId: ID!) {\n  unbanUser(userId: $userId) {\n    id\n    isBanned\n  }\n}": typeof types.UnbanUserDocument;
  "query UnreadChatCount($campaignId: ID!) {\n  unreadChatCount(campaignId: $campaignId) {\n    count\n    capped\n    countedThrough\n  }\n}": typeof types.UnreadChatCountDocument;
  "mutation UpdateCampaign($input: UpdateCampaignInput!) {\n  updateCampaign(input: $input) {\n    id\n    name\n    description\n    archivedAt\n    disabledWindows\n    combatMode\n    combatTurnSeconds\n    requireSheetApproval\n    systemId\n  }\n}": typeof types.UpdateCampaignDocument;
  "mutation UpdateCampaignMemberRole($input: UpdateCampaignMemberRoleInput!) {\n  updateCampaignMemberRole(input: $input) {\n    userId\n    role\n  }\n}": typeof types.UpdateCampaignMemberRoleDocument;
  "mutation UpdateCampaignTimer($input: UpdateCampaignTimerInput!) {\n  updateCampaignTimer(input: $input) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}": typeof types.UpdateCampaignTimerDocument;
  "mutation UpdateCounter($input: UpdateCounterInput!) {\n  updateCounter(input: $input) {\n    id\n    name\n    description\n    stepCount\n    filled\n    visibleToPlayers\n    steps {\n      index\n      description\n    }\n  }\n}": typeof types.UpdateCounterDocument;
  "mutation UpdateEntity($input: UpdateEntityInput!) {\n  updateEntity(input: $input) {\n    id\n    name\n    type\n    category\n    description\n    image\n    color\n    extensionValues\n    canViewSheet\n    sheetPublic\n    visibility\n    isPlayerCharacter\n    ownerUserId\n    hiddenFromGraph\n    updatedAt\n  }\n}": typeof types.UpdateEntityDocument;
  "mutation UpdateEvent($input: UpdateEventInput!) {\n  updateEvent(input: $input) {\n    id\n    campaignId\n    title\n    description\n    occurredAt\n    visibility\n    sortOrder\n    sessionId\n    session {\n      id\n      sessionNumber\n    }\n    participants {\n      id\n      name\n    }\n    createdAt\n    updatedAt\n  }\n}": typeof types.UpdateEventDocument;
  "mutation UpdateMarker($input: UpdateMarkerInput!) {\n  updateMarker(input: $input) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      description\n      visibility\n    }\n    name\n    lat\n    lng\n    description\n    visibility\n  }\n}": typeof types.UpdateMarkerDocument;
  "mutation UpdateNote($input: UpdateNoteInput!) {\n  updateNote(input: $input) {\n    id\n    campaignId\n    authorId\n    title\n    content\n    visibility\n    recipientIds\n    createdAt\n    updatedAt\n  }\n}": typeof types.UpdateNoteDocument;
  "mutation UpdateProfile($input: UpdateProfileInput!) {\n  updateProfile(input: $input) {\n    id\n    displayName\n    avatarUrl\n  }\n}": typeof types.UpdateProfileDocument;
  "mutation UpdateRelationship($input: UpdateRelationshipInput!) {\n  updateRelationship(input: $input) {\n    id\n    sourceEntityId\n    targetEntityId\n    type\n    description\n    visibility\n    recipientIds\n  }\n}": typeof types.UpdateRelationshipDocument;
  "mutation UpdateSession($input: UpdateSessionInput!) {\n  updateSession(input: $input) {\n    id\n    sessionNumber\n    date\n    summary\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}": typeof types.UpdateSessionDocument;
  "mutation UpdateSoundscapeChannel($input: UpdateSoundscapeChannelInput!) {\n  updateSoundscapeChannel(input: $input) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}": typeof types.UpdateSoundscapeChannelDocument;
  "mutation UpdateTerritory($input: UpdateTerritoryInput!) {\n  updateTerritory(input: $input) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      description\n      visibility\n    }\n    name\n    type\n    geometry\n    description\n    visibility\n  }\n}": typeof types.UpdateTerritoryDocument;
  "mutation UploadAudioTrack($campaignId: ID!, $file: Upload!, $durationSeconds: Float!, $name: String) {\n  uploadAudioTrack(\n    campaignId: $campaignId\n    file: $file\n    durationSeconds: $durationSeconds\n    name: $name\n  ) {\n    id\n    name\n    durationSeconds\n  }\n}": typeof types.UploadAudioTrackDocument;
  "mutation UploadAvatar($file: Upload!) {\n  uploadAvatar(file: $file) {\n    id\n    avatarUrl\n  }\n}": typeof types.UploadAvatarDocument;
  "mutation UploadCampaignBackgroundImage($campaignId: ID!, $file: Upload!) {\n  uploadCampaignBackgroundImage(campaignId: $campaignId, file: $file) {\n    campaignId\n    presetKey\n    timerSoundKey\n    backgroundImage {\n      url\n      fileName\n      width\n      height\n    }\n    updatedAt\n  }\n}": typeof types.UploadCampaignBackgroundImageDocument;
  "mutation UploadEntityImage($entityId: ID!, $file: Upload!) {\n  uploadEntityImage(entityId: $entityId, file: $file) {\n    id\n    image\n  }\n}": typeof types.UploadEntityImageDocument;
  "mutation UploadEventImage($eventId: ID!, $file: Upload!) {\n  uploadEventImage(eventId: $eventId, file: $file) {\n    id\n    image\n  }\n}": typeof types.UploadEventImageDocument;
  "mutation UploadMapImage($mapId: ID!, $file: Upload!) {\n  uploadMapImage(mapId: $mapId, file: $file) {\n    id\n    imageUrl\n    imageFileName\n    imageWidth\n    imageHeight\n  }\n}": typeof types.UploadMapImageDocument;
  "mutation UploadNoteAttachment($noteId: ID!, $file: Upload!) {\n  uploadNoteAttachment(noteId: $noteId, file: $file) {\n    id\n    fileName\n    mimeType\n    sizeBytes\n    url\n  }\n}": typeof types.UploadNoteAttachmentDocument;
  "query UserByCampaignOsNumber($campaignId: ID!, $campaignOsNumber: String!) {\n  userByCampaignOsNumber(\n    campaignId: $campaignId\n    campaignOsNumber: $campaignOsNumber\n  ) {\n    id\n    displayName\n    avatarUrl\n  }\n}": typeof types.UserByCampaignOsNumberDocument;
};
const documents: Documents = {
  "mutation AcceptCampaignInvite($token: String!) {\n  acceptCampaignInvite(token: $token) {\n    campaignId\n  }\n}":
    types.AcceptCampaignInviteDocument,
  "mutation AddSoundscapeChannel($input: AddSoundscapeChannelInput!) {\n  addSoundscapeChannel(input: $input) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}":
    types.AddSoundscapeChannelDocument,
  "mutation AddTagToEntity($entityId: ID!, $name: String!) {\n  addTagToEntity(entityId: $entityId, name: $name) {\n    id\n    tags {\n      id\n      name\n    }\n  }\n}":
    types.AddTagToEntityDocument,
  "query AdminAuditLog($before: String, $limit: Int) {\n  adminAuditLog(before: $before, limit: $limit) {\n    entries {\n      id\n      action\n      createdAt\n      actor {\n        id\n        displayName\n      }\n      target {\n        id\n        displayName\n      }\n      targetType\n      targetId\n    }\n    hasMore\n  }\n}":
    types.AdminAuditLogDocument,
  "query AdminInviteByToken($token: String!) {\n  adminInviteByToken(token: $token) {\n    email\n  }\n}":
    types.AdminInviteByTokenDocument,
  "query AdminInvites {\n  adminInvites {\n    id\n    email\n    status\n    isExpired\n    createdAt\n  }\n}":
    types.AdminInvitesDocument,
  "query AdminOwnedCampaigns($userId: ID!) {\n  adminOwnedCampaigns(userId: $userId) {\n    id\n    name\n    candidates {\n      userId\n      displayName\n      role\n    }\n  }\n}":
    types.AdminOwnedCampaignsDocument,
  "mutation AdminTransferCampaignOwnership($campaignId: ID!, $userId: ID!) {\n  adminTransferCampaignOwnership(campaignId: $campaignId, userId: $userId)\n}":
    types.AdminTransferCampaignOwnershipDocument,
  "query AdminUsers($before: String, $beforeId: ID, $limit: Int) {\n  adminUsers(before: $before, beforeId: $beforeId, limit: $limit) {\n    users {\n      id\n      email\n      displayName\n      role\n      isBanned\n      createdAt\n      lastLoginAt\n    }\n    hasMore\n  }\n}":
    types.AdminUsersDocument,
  "mutation AdvanceCampaignTimerRound($id: ID!, $round: Int, $expectedStartedAt: String) {\n  advanceCampaignTimerRound(\n    id: $id\n    round: $round\n    expectedStartedAt: $expectedStartedAt\n  ) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}":
    types.AdvanceCampaignTimerRoundDocument,
  "mutation AdvanceCounter($id: ID!) {\n  advanceCounter(id: $id) {\n    id\n    filled\n    isComplete\n    visibleToPlayers\n    currentStepDescription\n  }\n}":
    types.AdvanceCounterDocument,
  "mutation ApproveOAuthAuthorization($input: ApproveOAuthAuthorizationInput!) {\n  approveOAuthAuthorization(input: $input)\n}":
    types.ApproveOAuthAuthorizationDocument,
  "mutation ApproveSheetChangeRequest($id: ID!, $expectedUpdatedAt: String) {\n  approveSheetChangeRequest(id: $id, expectedUpdatedAt: $expectedUpdatedAt) {\n    id\n    status\n    reviewedAt\n    entity {\n      id\n      extensionValues\n      updatedAt\n    }\n  }\n}":
    types.ApproveSheetChangeRequestDocument,
  "mutation ArchiveCampaign($id: ID!) {\n  archiveCampaign(id: $id)\n}":
    types.ArchiveCampaignDocument,
  "mutation AttachParticipant($eventId: ID!, $entityId: ID!) {\n  attachParticipant(eventId: $eventId, entityId: $entityId) {\n    id\n    participants {\n      id\n      name\n    }\n  }\n}":
    types.AttachParticipantDocument,
  "mutation AttachSessionAttendee($sessionId: ID!, $userId: ID!) {\n  attachSessionAttendee(sessionId: $sessionId, userId: $userId) {\n    id\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}":
    types.AttachSessionAttendeeDocument,
  "mutation BanUser($userId: ID!) {\n  banUser(userId: $userId) {\n    id\n    isBanned\n  }\n}":
    types.BanUserDocument,
  "query Campaign($id: ID!) {\n  campaign(id: $id) {\n    id\n    name\n    disabledWindows\n    combatMode\n    combatTurnSeconds\n    requireSheetApproval\n    systemId\n    kind\n    archivedAt\n    members {\n      userId\n      role\n      user {\n        id\n        displayName\n        avatarUrl\n      }\n    }\n  }\n}":
    types.CampaignDocument,
  "query CampaignAudioLibraryUsage($campaignId: ID!) {\n  campaignAudioLibraryUsage(campaignId: $campaignId) {\n    trackCount\n    totalBytes\n    maxTracks\n    maxBytes\n  }\n}":
    types.CampaignAudioLibraryUsageDocument,
  "query CampaignAudioTracks($campaignId: ID!) {\n  campaignAudioTracks(campaignId: $campaignId) {\n    id\n    name\n    url\n    fileName\n    mimeType\n    sizeBytes\n    durationSeconds\n  }\n}":
    types.CampaignAudioTracksDocument,
  "query CampaignChatMessages($campaignId: ID!, $before: String, $limit: Int) {\n  campaignChatMessages(campaignId: $campaignId, before: $before, limit: $limit) {\n    hasMore\n    nextCursor\n    syncedAt\n    messages {\n      id\n      authorUserId\n      author {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      body\n      visibility\n      inCharacter\n      recipients {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      createdAt\n      editedAt\n      deletedAt\n      cursor\n    }\n  }\n}":
    types.CampaignChatMessagesDocument,
  "query CampaignChatMessagesSince($campaignId: ID!, $after: String!, $limit: Int) {\n  campaignChatMessagesSince(campaignId: $campaignId, after: $after, limit: $limit) {\n    hasMore\n    syncedAt\n    messages {\n      id\n      authorUserId\n      author {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      body\n      visibility\n      inCharacter\n      recipients {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      createdAt\n      editedAt\n      deletedAt\n      cursor\n    }\n  }\n}":
    types.CampaignChatMessagesSinceDocument,
  "query CampaignChatRevisionsSince($campaignId: ID!, $since: String!, $limit: Int) {\n  campaignChatRevisionsSince(\n    campaignId: $campaignId\n    since: $since\n    limit: $limit\n  ) {\n    hasMore\n    syncedAt\n    messages {\n      id\n      authorUserId\n      author {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      body\n      visibility\n      inCharacter\n      recipients {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      createdAt\n      editedAt\n      deletedAt\n      cursor\n    }\n  }\n}":
    types.CampaignChatRevisionsSinceDocument,
  "query CampaignDiceRolls($campaignId: ID!, $before: String, $limit: Int, $entityId: ID) {\n  campaignDiceRolls(\n    campaignId: $campaignId\n    before: $before\n    limit: $limit\n    entityId: $entityId\n  ) {\n    hasMore\n    nextBefore\n    rolls {\n      id\n      sessionId\n      session {\n        id\n        sessionNumber\n      }\n      rollerUserId\n      roller {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      entityId\n      entity {\n        id\n        name\n        type\n      }\n      label\n      kind\n      metadataJson\n      groups {\n        sides\n        count\n        sign\n        results\n      }\n      modifier\n      total\n      createdAt\n    }\n  }\n}":
    types.CampaignDiceRollsDocument,
  "query CampaignInviteByToken($token: String!) {\n  campaignInviteByToken(token: $token) {\n    campaignName\n    invitedUserId\n    invitedUserDisplayName\n    invitedUserAvatarUrl\n    role\n  }\n}":
    types.CampaignInviteByTokenDocument,
  "query CampaignInvites($campaignId: ID!) {\n  campaignInvites(campaignId: $campaignId) {\n    id\n    invitedUser {\n      id\n      displayName\n      avatarUrl\n    }\n    role\n    status\n    isExpired\n    createdAt\n  }\n}":
    types.CampaignInvitesDocument,
  "query CampaignSoundscape($campaignId: ID!) {\n  campaignSoundscape(campaignId: $campaignId) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}":
    types.CampaignSoundscapeDocument,
  "query CampaignTags($campaignId: ID!) {\n  campaignTags(campaignId: $campaignId) {\n    id\n    name\n  }\n}":
    types.CampaignTagsDocument,
  "query CampaignTheme($campaignId: ID!) {\n  campaignTheme(campaignId: $campaignId) {\n    campaignId\n    presetKey\n    timerSoundKey\n    backgroundImage {\n      url\n      fileName\n      width\n      height\n    }\n    updatedAt\n  }\n}":
    types.CampaignThemeDocument,
  "query CampaignTimers($campaignId: ID!) {\n  campaignTimers(campaignId: $campaignId) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}":
    types.CampaignTimersDocument,
  "query Campaigns {\n  campaigns {\n    id\n    name\n    description\n    archivedAt\n    disabledWindows\n    combatMode\n    combatTurnSeconds\n    requireSheetApproval\n    systemId\n    lastSessionAt\n    theme {\n      campaignId\n      presetKey\n      backgroundImage {\n        url\n      }\n    }\n    members {\n      userId\n      role\n    }\n  }\n}":
    types.CampaignsDocument,
  "mutation ChangePassword($input: ChangePasswordInput!) {\n  changePassword(input: $input) {\n    token\n    user {\n      id\n      email\n    }\n  }\n}":
    types.ChangePasswordDocument,
  "query CharacterOptions($campaignId: ID!) {\n  entities(campaignId: $campaignId, filter: {category: CHARACTER}) {\n    id\n    name\n    ownerUserId\n  }\n}":
    types.CharacterOptionsDocument,
  "mutation ClearSoundscape($campaignId: ID!) {\n  clearSoundscape(campaignId: $campaignId) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}":
    types.ClearSoundscapeDocument,
  "query Combatants($campaignId: ID!) {\n  entities(campaignId: $campaignId, filter: {category: CHARACTER}) {\n    id\n    name\n    type\n    visibility\n    ownerUserId\n    extensionValues\n    canViewSheet\n  }\n}":
    types.CombatantsDocument,
  "mutation ConfirmEmailChange($token: String!) {\n  confirmEmailChange(token: $token)\n}":
    types.ConfirmEmailChangeDocument,
  "mutation CopyCampaignAsScenario($input: CopyCampaignAsScenarioInput!) {\n  copyCampaignAsScenario(input: $input) {\n    id\n    name\n    kind\n  }\n}":
    types.CopyCampaignAsScenarioDocument,
  "query Counters($campaignId: ID!) {\n  counters(campaignId: $campaignId) {\n    id\n    name\n    description\n    stepCount\n    filled\n    isComplete\n    visibleToPlayers\n    currentStepDescription\n    steps {\n      index\n      description\n    }\n  }\n}":
    types.CountersDocument,
  "mutation CreateAdminInvite($input: CreateAdminInviteInput!) {\n  createAdminInvite(input: $input) {\n    id\n    email\n    status\n    createdAt\n  }\n}":
    types.CreateAdminInviteDocument,
  "mutation CreateApiToken($input: CreateApiTokenInput!) {\n  createApiToken(input: $input) {\n    token\n    apiToken {\n      id\n      name\n      scope\n      campaignIds\n      expiresAt\n      isExpired\n      lastUsedAt\n      revokedAt\n      createdAt\n    }\n  }\n}":
    types.CreateApiTokenDocument,
  "mutation CreateCampaign($input: CreateCampaignDTO!) {\n  createCampaign(input: $input) {\n    id\n    name\n    description\n    archivedAt\n    disabledWindows\n    combatMode\n    systemId\n    members {\n      userId\n      role\n    }\n  }\n}":
    types.CreateCampaignDocument,
  "mutation CreateCampaignFromScenario($input: CreateCampaignFromScenarioInput!) {\n  createCampaignFromScenario(input: $input) {\n    id\n    name\n    description\n    kind\n  }\n}":
    types.CreateCampaignFromScenarioDocument,
  "mutation CreateCampaignInvite($input: CreateCampaignInviteInput!) {\n  createCampaignInvite(input: $input) {\n    id\n    invitedUser {\n      id\n      displayName\n      avatarUrl\n    }\n    role\n    status\n    createdAt\n  }\n}":
    types.CreateCampaignInviteDocument,
  "mutation CreateCampaignTimer($input: CreateCampaignTimerInput!) {\n  createCampaignTimer(input: $input) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}":
    types.CreateCampaignTimerDocument,
  "mutation CreateCounter($input: CreateCounterInput!) {\n  createCounter(input: $input) {\n    id\n    name\n    description\n    stepCount\n    filled\n    visibleToPlayers\n    steps {\n      index\n      description\n    }\n  }\n}":
    types.CreateCounterDocument,
  "mutation CreateEntity($input: CreateEntityInput!) {\n  createEntity(input: $input) {\n    id\n    name\n    type\n    category\n    description\n    image\n    color\n    visibility\n    hiddenFromGraph\n    isPlayerCharacter\n    ownerUserId\n    tags {\n      id\n      name\n    }\n  }\n}":
    types.CreateEntityDocument,
  "mutation CreateEvent($input: CreateEventInput!) {\n  createEvent(input: $input) {\n    id\n    campaignId\n    title\n    description\n    occurredAt\n    visibility\n    sortOrder\n    sessionId\n    session {\n      id\n      sessionNumber\n    }\n    participants {\n      id\n      name\n    }\n    createdAt\n    updatedAt\n  }\n}":
    types.CreateEventDocument,
  "mutation CreateMap($campaignId: ID!, $name: String!, $visibility: MapVisibility) {\n  createMap(campaignId: $campaignId, name: $name, visibility: $visibility) {\n    id\n    campaignId\n    name\n    imageUrl\n    imageWidth\n    imageHeight\n    visibility\n  }\n}":
    types.CreateMapDocument,
  "mutation CreateMarker($input: CreateMarkerInput!) {\n  createMarker(input: $input) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      description\n      visibility\n    }\n    name\n    lat\n    lng\n    description\n    visibility\n  }\n}":
    types.CreateMarkerDocument,
  "mutation CreateNote($input: CreateNoteInput!) {\n  createNote(input: $input) {\n    id\n    campaignId\n    authorId\n    title\n    content\n    visibility\n    recipientIds\n    createdAt\n    updatedAt\n  }\n}":
    types.CreateNoteDocument,
  "mutation CreateRelationship($input: CreateRelationshipInput!) {\n  createRelationship(input: $input) {\n    id\n    sourceEntityId\n    targetEntityId\n    type\n    description\n    visibility\n    recipientIds\n  }\n}":
    types.CreateRelationshipDocument,
  "mutation CreateScenario($input: CreateScenarioInput!) {\n  createScenario(input: $input) {\n    id\n    name\n    description\n    systemId\n    kind\n  }\n}":
    types.CreateScenarioDocument,
  "mutation CreateSession($input: CreateSessionInput!) {\n  createSession(input: $input) {\n    id\n    sessionNumber\n    date\n    summary\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}":
    types.CreateSessionDocument,
  "mutation CreateTerritory($input: CreateTerritoryInput!) {\n  createTerritory(input: $input) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      description\n      visibility\n    }\n    name\n    type\n    geometry\n    description\n    visibility\n  }\n}":
    types.CreateTerritoryDocument,
  "mutation DeleteAttachment($id: ID!) {\n  deleteAttachment(id: $id)\n}":
    types.DeleteAttachmentDocument,
  "mutation DeleteAudioTrack($id: ID!) {\n  deleteAudioTrack(id: $id)\n}":
    types.DeleteAudioTrackDocument,
  "mutation DeleteCampaignBackgroundImage($campaignId: ID!) {\n  deleteCampaignBackgroundImage(campaignId: $campaignId)\n}":
    types.DeleteCampaignBackgroundImageDocument,
  "mutation DeleteCampaignTimer($id: ID!) {\n  deleteCampaignTimer(id: $id)\n}":
    types.DeleteCampaignTimerDocument,
  "mutation DeleteChatMessage($messageId: ID!) {\n  deleteChatMessage(messageId: $messageId) {\n    id\n    authorUserId\n    author {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    body\n    visibility\n    inCharacter\n    recipients {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}":
    types.DeleteChatMessageDocument,
  "mutation DeleteCounter($id: ID!) {\n  deleteCounter(id: $id)\n}":
    types.DeleteCounterDocument,
  "mutation DeleteEntity($id: ID!) {\n  deleteEntity(id: $id)\n}":
    types.DeleteEntityDocument,
  "mutation DeleteEvent($id: ID!) {\n  deleteEvent(id: $id)\n}":
    types.DeleteEventDocument,
  "mutation DeleteMap($id: ID!) {\n  deleteMap(id: $id)\n}":
    types.DeleteMapDocument,
  "mutation DeleteMarker($id: ID!) {\n  deleteMarker(id: $id)\n}":
    types.DeleteMarkerDocument,
  "mutation DeleteMyAccount($currentPassword: String!) {\n  deleteMyAccount(currentPassword: $currentPassword)\n}":
    types.DeleteMyAccountDocument,
  "mutation DeleteNote($id: ID!) {\n  deleteNote(id: $id)\n}":
    types.DeleteNoteDocument,
  "mutation DeleteRelationship($id: ID!) {\n  deleteRelationship(id: $id)\n}":
    types.DeleteRelationshipDocument,
  "mutation DeleteSession($id: ID!) {\n  deleteSession(id: $id)\n}":
    types.DeleteSessionDocument,
  "mutation DeleteTerritory($id: ID!) {\n  deleteTerritory(id: $id)\n}":
    types.DeleteTerritoryDocument,
  "mutation DemoteFromSysAdmin($userId: ID!) {\n  demoteFromSysAdmin(userId: $userId) {\n    id\n    role\n  }\n}":
    types.DemoteFromSysAdminDocument,
  "mutation DetachParticipant($eventId: ID!, $entityId: ID!) {\n  detachParticipant(eventId: $eventId, entityId: $entityId) {\n    id\n    participants {\n      id\n      name\n    }\n  }\n}":
    types.DetachParticipantDocument,
  "mutation DetachSessionAttendee($sessionId: ID!, $userId: ID!) {\n  detachSessionAttendee(sessionId: $sessionId, userId: $userId) {\n    id\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}":
    types.DetachSessionAttendeeDocument,
  "mutation EditChatMessage($input: EditChatMessageInput!) {\n  editChatMessage(input: $input) {\n    id\n    authorUserId\n    author {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    body\n    visibility\n    inCharacter\n    recipients {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}":
    types.EditChatMessageDocument,
  "query Entities($campaignId: ID!, $filter: EntityFilter, $after: ID) {\n  entities(campaignId: $campaignId, filter: $filter, after: $after) {\n    id\n    name\n    description\n    type\n    category\n    isPlayerCharacter\n    ownerUserId\n    hiddenFromGraph\n    image\n    color\n    visibility\n    createdAt\n    updatedAt\n    tags {\n      id\n      name\n    }\n    pageCursor\n  }\n}":
    types.EntitiesDocument,
  "query Entity($id: ID!) {\n  entity(id: $id) {\n    id\n    campaignId\n    name\n    type\n    category\n    description\n    image\n    color\n    extensionValues\n    canViewSheet\n    sheetPublic\n    visibility\n    isPlayerCharacter\n    ownerUserId\n    ownerMember {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    hiddenFromGraph\n    tags {\n      id\n      name\n    }\n    createdAt\n    updatedAt\n  }\n}":
    types.EntityDocument,
  "query EntityMapAppearances($id: ID!) {\n  entity(id: $id) {\n    id\n    markers {\n      id\n      mapId\n      name\n      lat\n      lng\n      description\n      visibility\n    }\n    territories {\n      id\n      mapId\n      name\n      type\n      geometry\n      description\n      visibility\n    }\n  }\n}":
    types.EntityMapAppearancesDocument,
  "query EntityNotes($id: ID!, $after: ID) {\n  entity(id: $id) {\n    id\n    backlinks(after: $after) {\n      id\n      authorId\n      title\n      content\n      visibility\n      recipientIds\n      updatedAt\n    }\n  }\n}":
    types.EntityNotesDocument,
  "query EntityTypeChangePreview($id: ID!, $type: String!) {\n  entityTypeChangePreview(id: $id, type: $type) {\n    keptKeys\n    droppedKeys\n  }\n}":
    types.EntityTypeChangePreviewDocument,
  "query Event($id: ID!) {\n  event(id: $id) {\n    id\n    campaignId\n    title\n    description\n    occurredAt\n    visibility\n    sortOrder\n    image\n    sessionId\n    session {\n      id\n      sessionNumber\n      date\n    }\n    participants {\n      id\n      name\n      type\n      category\n      description\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    createdAt\n    updatedAt\n  }\n}":
    types.EventDocument,
  "query Events($campaignId: ID!) {\n  events(campaignId: $campaignId) {\n    id\n    campaignId\n    title\n    description\n    occurredAt\n    visibility\n    sortOrder\n    sessionId\n    session {\n      id\n      sessionNumber\n    }\n    participants {\n      id\n      name\n    }\n    createdAt\n    updatedAt\n  }\n}":
    types.EventsDocument,
  "mutation FinalizeSession($id: ID!) {\n  finalizeSession(id: $id) {\n    id\n    status\n  }\n}":
    types.FinalizeSessionDocument,
  "mutation ForceOpenEntityWindow($input: ForceOpenEntityWindowInput!) {\n  forceOpenEntityWindow(input: $input)\n}":
    types.ForceOpenEntityWindowDocument,
  "mutation ForceOpenEventWindow($input: ForceOpenEventWindowInput!) {\n  forceOpenEventWindow(input: $input) {\n    id\n    visibility\n  }\n}":
    types.ForceOpenEventWindowDocument,
  "mutation ForceOpenImageWindow($input: ForceOpenImageWindowInput!) {\n  forceOpenImageWindow(input: $input)\n}":
    types.ForceOpenImageWindowDocument,
  "mutation ForceSyncViewport($input: ForceSyncViewportInput!) {\n  forceSyncViewport(input: $input)\n}":
    types.ForceSyncViewportDocument,
  "mutation LeaveCampaign($campaignId: ID!) {\n  leaveCampaign(campaignId: $campaignId)\n}":
    types.LeaveCampaignDocument,
  "mutation Login($input: LoginInput!) {\n  login(input: $input) {\n    user {\n      id\n      email\n    }\n  }\n}":
    types.LoginDocument,
  "mutation Logout {\n  logout\n}": types.LogoutDocument,
  "query Maps($campaignId: ID!, $after: ID) {\n  maps(campaignId: $campaignId, after: $after) {\n    id\n    campaignId\n    name\n    imageUrl\n    imageFileName\n    imageWidth\n    imageHeight\n    visibility\n  }\n}":
    types.MapsDocument,
  "mutation MarkChatRead($campaignId: ID!, $cursor: String!) {\n  markChatRead(campaignId: $campaignId, cursor: $cursor)\n}":
    types.MarkChatReadDocument,
  "query Markers($campaignId: ID!, $mapId: ID!, $after: ID) {\n  markers(campaignId: $campaignId, mapId: $mapId, after: $after) {\n    id\n    mapId\n    entityId\n    entity {\n      id\n      name\n      type\n      category\n      description\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    name\n    lat\n    lng\n    description\n    visibility\n  }\n}":
    types.MarkersDocument,
  "query Me {\n  me {\n    id\n    email\n    campaignOsNumber\n    displayName\n    avatarUrl\n    role\n  }\n}":
    types.MeDocument,
  "mutation MoveEvent($eventId: ID!, $afterEventId: ID) {\n  moveEvent(eventId: $eventId, afterEventId: $afterEventId) {\n    id\n    sortOrder\n  }\n}":
    types.MoveEventDocument,
  "mutation MoveNote($id: ID!, $parentNoteId: ID) {\n  moveNote(id: $id, parentNoteId: $parentNoteId) {\n    id\n    title\n    parentNoteId\n    hasHiddenParent\n  }\n}":
    types.MoveNoteDocument,
  "mutation MutatePluginState($campaignId: ID!, $pluginId: ID!, $key: String!, $method: String!, $argsJson: String!) {\n  mutatePluginState(\n    campaignId: $campaignId\n    pluginId: $pluginId\n    key: $key\n    method: $method\n    argsJson: $argsJson\n  ) {\n    campaignId\n    pluginId\n    key\n    state\n  }\n}":
    types.MutatePluginStateDocument,
  "query MyApiTokens {\n  myApiTokens {\n    truncated\n    tokens {\n      id\n      name\n      scope\n      campaignIds\n      expiresAt\n      isExpired\n      lastUsedAt\n      revokedAt\n      createdAt\n      clientId\n    }\n  }\n}":
    types.MyApiTokensDocument,
  "query MyScenarios {\n  myScenarios {\n    id\n    name\n    description\n    disabledWindows\n    combatMode\n    combatTurnSeconds\n    systemId\n    kind\n    updatedAt\n    theme {\n      campaignId\n      presetKey\n      backgroundImage {\n        url\n      }\n    }\n    members {\n      userId\n      role\n    }\n  }\n}":
    types.MyScenariosDocument,
  "query MySheetChangeRequest($entityId: ID!) {\n  mySheetChangeRequest(entityId: $entityId) {\n    id\n    status\n    proposedExtensionValues\n    createdAt\n    updatedAt\n  }\n}":
    types.MySheetChangeRequestDocument,
  "query MySheetChangeRequestById($id: ID!) {\n  mySheetChangeRequestById(id: $id) {\n    id\n    status\n    reviewerUserId\n    reviewedAt\n  }\n}":
    types.MySheetChangeRequestByIdDocument,
  "query MyWorkspaceState($campaignId: ID!) {\n  myWorkspaceState(campaignId: $campaignId) {\n    id\n    layout\n    recentEntityIds\n    theme\n    presets\n    preferences\n    updatedAt\n  }\n}":
    types.MyWorkspaceStateDocument,
  "query Note($id: ID!, $afterChildren: ID, $afterBacklinks: ID) {\n  note(id: $id) {\n    id\n    campaignId\n    authorId\n    title\n    content\n    visibility\n    recipientIds\n    createdAt\n    updatedAt\n    linkedEntities {\n      id\n      name\n      type\n      category\n      description\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    linkedNotes {\n      id\n      title\n    }\n    children(after: $afterChildren) {\n      id\n      authorId\n      title\n      content\n      visibility\n    }\n    backlinks(after: $afterBacklinks) {\n      id\n      title\n    }\n    attachments {\n      id\n      url\n      fileName\n      mimeType\n      sizeBytes\n      createdAt\n    }\n  }\n}":
    types.NoteDocument,
  "query Notes($campaignId: ID!, $after: ID) {\n  notes(campaignId: $campaignId, after: $after) {\n    id\n    authorId\n    title\n    parentNoteId\n    hasHiddenParent\n    visibility\n    recipientIds\n    createdAt\n    updatedAt\n  }\n}":
    types.NotesDocument,
  "query OAuthConsentRequest($clientId: ID!, $redirectUri: String!) {\n  oauthConsentRequest(clientId: $clientId, redirectUri: $redirectUri) {\n    clientId\n    clientName\n    redirectHost\n  }\n}":
    types.OAuthConsentRequestDocument,
  "subscription OnCampaignChatMessage($campaignId: ID!) {\n  campaignChatMessage(campaignId: $campaignId) {\n    id\n    authorUserId\n    author {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    body\n    visibility\n    inCharacter\n    recipients {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}":
    types.OnCampaignChatMessageDocument,
  "subscription OnCampaignChatMessageChanged($campaignId: ID!) {\n  campaignChatMessageChanged(campaignId: $campaignId) {\n    id\n    authorUserId\n    author {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    body\n    visibility\n    inCharacter\n    recipients {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}":
    types.OnCampaignChatMessageChangedDocument,
  "subscription OnCampaignDataChanged($campaignId: ID!) {\n  campaignDataChanged(campaignId: $campaignId) {\n    resource\n    action\n    id\n    actorUserId\n  }\n}":
    types.OnCampaignDataChangedDocument,
  "subscription OnCampaignDiceRolled($campaignId: ID!) {\n  campaignDiceRolled(campaignId: $campaignId) {\n    id\n    sessionId\n    session {\n      id\n      sessionNumber\n    }\n    rollerUserId\n    roller {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    entityId\n    entity {\n      id\n      name\n      type\n    }\n    label\n    kind\n    metadataJson\n    groups {\n      sides\n      count\n      sign\n      results\n    }\n    modifier\n    total\n    createdAt\n  }\n}":
    types.OnCampaignDiceRolledDocument,
  "subscription OnCampaignTimerChanged($campaignId: ID!) {\n  campaignTimerChanged(campaignId: $campaignId) {\n    kind\n    timerId\n    timer {\n      id\n      campaignId\n      label\n      mode\n      state\n      durationSeconds\n      elapsedSeconds\n      startedAt\n      roundNumber\n      visibleToPlayers\n      autoAdvanceTurn\n      serverNow\n    }\n  }\n}":
    types.OnCampaignTimerChangedDocument,
  "subscription OnEntityWindowForceOpened($campaignId: ID!) {\n  entityWindowForceOpened(campaignId: $campaignId) {\n    id\n    campaignId\n    type\n    category\n    name\n    description\n    image\n    color\n    visibility\n    hiddenFromGraph\n  }\n}":
    types.OnEntityWindowForceOpenedDocument,
  "subscription OnEventWindowForceOpened($campaignId: ID!) {\n  eventWindowForceOpened(campaignId: $campaignId) {\n    id\n    title\n  }\n}":
    types.OnEventWindowForceOpenedDocument,
  "subscription OnForceSyncViewport($campaignId: ID!) {\n  forceSyncViewport(campaignId: $campaignId) {\n    campaignId\n    mapId\n    center {\n      lat\n      lng\n    }\n    zoom\n    broadcasterId\n  }\n}":
    types.OnForceSyncViewportDocument,
  "subscription OnImageWindowForceOpened($campaignId: ID!) {\n  imageWindowForceOpened(campaignId: $campaignId) {\n    id\n    url\n    caption\n  }\n}":
    types.OnImageWindowForceOpenedDocument,
  "subscription OnPluginStateChanged($campaignId: ID!, $pluginId: ID!, $key: String!) {\n  pluginStateChanged(campaignId: $campaignId, pluginId: $pluginId, key: $key) {\n    campaignId\n    pluginId\n    key\n    state\n  }\n}":
    types.OnPluginStateChangedDocument,
  "subscription OnSoundscapeChanged($campaignId: ID!) {\n  soundscapeChanged(campaignId: $campaignId) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}":
    types.OnSoundscapeChangedDocument,
  "mutation PauseCampaignTimer($id: ID!) {\n  pauseCampaignTimer(id: $id) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}":
    types.PauseCampaignTimerDocument,
  "mutation PauseSession($id: ID!) {\n  pauseSession(id: $id) {\n    id\n    status\n  }\n}":
    types.PauseSessionDocument,
  "mutation PauseSoundscapeChannel($id: ID!) {\n  pauseSoundscapeChannel(id: $id) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}":
    types.PauseSoundscapeChannelDocument,
  "mutation PlaySoundscapeChannel($id: ID!) {\n  playSoundscapeChannel(id: $id) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}":
    types.PlaySoundscapeChannelDocument,
  "query PluginState($campaignId: ID!, $pluginId: ID!, $key: String!) {\n  pluginState(campaignId: $campaignId, pluginId: $pluginId, key: $key) {\n    campaignId\n    pluginId\n    key\n    state\n  }\n}":
    types.PluginStateDocument,
  "mutation PromoteToSysAdmin($userId: ID!) {\n  promoteToSysAdmin(userId: $userId) {\n    id\n    role\n  }\n}":
    types.PromoteToSysAdminDocument,
  "mutation Register($input: RegisterUserInput!) {\n  registerUser(input: $input) {\n    user {\n      id\n      email\n      displayName\n      role\n    }\n  }\n}":
    types.RegisterDocument,
  "mutation RegressCounter($id: ID!) {\n  regressCounter(id: $id) {\n    id\n    filled\n    isComplete\n    visibleToPlayers\n    currentStepDescription\n  }\n}":
    types.RegressCounterDocument,
  "mutation RejectSheetChangeRequest($id: ID!, $expectedUpdatedAt: String) {\n  rejectSheetChangeRequest(id: $id, expectedUpdatedAt: $expectedUpdatedAt) {\n    id\n    status\n    reviewedAt\n  }\n}":
    types.RejectSheetChangeRequestDocument,
  "query Relationships($campaignId: ID!, $after: ID) {\n  relationships(campaignId: $campaignId, after: $after) {\n    id\n    sourceEntityId\n    targetEntityId\n    concealedEndpoint\n    type\n    description\n    visibility\n    recipientIds\n  }\n}\n\nquery EntityRelationships($campaignId: ID!, $entityId: ID!, $after: ID) {\n  relationships(campaignId: $campaignId, entityId: $entityId, after: $after) {\n    id\n    sourceEntityId\n    targetEntityId\n    sourceEntity {\n      id\n      name\n      description\n      type\n      category\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    targetEntity {\n      id\n      name\n      description\n      type\n      category\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    concealedEndpoint\n    type\n    description\n    visibility\n    recipientIds\n  }\n}":
    types.RelationshipsDocument,
  "mutation RemoveAvatar {\n  removeAvatar {\n    id\n    avatarUrl\n  }\n}":
    types.RemoveAvatarDocument,
  "mutation RemoveCampaignMember($campaignId: ID!, $userId: ID!) {\n  removeCampaignMember(campaignId: $campaignId, userId: $userId)\n}":
    types.RemoveCampaignMemberDocument,
  "mutation RemoveEventImage($eventId: ID!) {\n  removeEventImage(eventId: $eventId) {\n    id\n    image\n  }\n}":
    types.RemoveEventImageDocument,
  "mutation RemoveMapImage($mapId: ID!) {\n  removeMapImage(mapId: $mapId) {\n    id\n    imageUrl\n  }\n}":
    types.RemoveMapImageDocument,
  "mutation RemoveSoundscapeChannel($id: ID!) {\n  removeSoundscapeChannel(id: $id) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}":
    types.RemoveSoundscapeChannelDocument,
  "mutation RemoveTagFromEntity($entityId: ID!, $tagId: ID!) {\n  removeTagFromEntity(entityId: $entityId, tagId: $tagId) {\n    id\n    tags {\n      id\n      name\n    }\n  }\n}":
    types.RemoveTagFromEntityDocument,
  "mutation RenameAudioTrack($id: ID!, $name: String!) {\n  renameAudioTrack(id: $id, name: $name) {\n    id\n    name\n  }\n}":
    types.RenameAudioTrackDocument,
  "mutation RenameMap($id: ID!, $name: String!) {\n  renameMap(id: $id, name: $name) {\n    id\n    name\n  }\n}":
    types.RenameMapDocument,
  "mutation RequestEmailChange($newEmail: String!, $currentPassword: String!) {\n  requestEmailChange(newEmail: $newEmail, currentPassword: $currentPassword)\n}":
    types.RequestEmailChangeDocument,
  "mutation RequestPasswordReset($email: String!) {\n  requestPasswordReset(email: $email)\n}":
    types.RequestPasswordResetDocument,
  "mutation ResetCampaignTimer($id: ID!) {\n  resetCampaignTimer(id: $id) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}":
    types.ResetCampaignTimerDocument,
  "mutation ResetPassword($token: String!, $newPassword: String!) {\n  resetPassword(token: $token, newPassword: $newPassword)\n}":
    types.ResetPasswordDocument,
  "mutation RevokeAdminInvite($inviteId: ID!) {\n  revokeAdminInvite(inviteId: $inviteId)\n}":
    types.RevokeAdminInviteDocument,
  "mutation RevokeAllApiTokens {\n  revokeAllApiTokens\n}":
    types.RevokeAllApiTokensDocument,
  "mutation RevokeApiToken($id: ID!) {\n  revokeApiToken(id: $id)\n}":
    types.RevokeApiTokenDocument,
  "mutation RevokeApiTokensForClient($clientId: ID!) {\n  revokeApiTokensForClient(clientId: $clientId)\n}":
    types.RevokeApiTokensForClientDocument,
  "mutation RevokeCampaignInvite($campaignId: ID!, $inviteId: ID!) {\n  revokeCampaignInvite(campaignId: $campaignId, inviteId: $inviteId)\n}":
    types.RevokeCampaignInviteDocument,
  "mutation RollDice($input: RollDiceInput!) {\n  rollDice(input: $input) {\n    id\n    campaignId\n    sessionId\n    rollerUserId\n    entityId\n    label\n    kind\n    metadataJson\n    groups {\n      sides\n      count\n      sign\n      results\n    }\n    modifier\n    total\n    createdAt\n  }\n}":
    types.RollDiceDocument,
  "mutation SaveWorkspaceState($input: SaveWorkspaceStateInput!) {\n  saveWorkspaceState(input: $input) {\n    id\n    updatedAt\n  }\n}":
    types.SaveWorkspaceStateDocument,
  "query SearchCampaign($campaignId: ID!, $query: String!, $types: [SearchResultType!], $limit: Int) {\n  searchCampaign(\n    campaignId: $campaignId\n    query: $query\n    types: $types\n    limit: $limit\n  ) {\n    query\n    totalCount\n    groups {\n      type\n      hasMore\n      hits {\n        id\n        type\n        title\n        subtitle\n        rank\n        updatedAt\n        author {\n          userId\n          user {\n            id\n            displayName\n          }\n        }\n        snippet {\n          text\n          matched\n        }\n      }\n    }\n  }\n}":
    types.SearchCampaignDocument,
  "mutation SeekSoundscapeChannel($id: ID!, $positionSeconds: Float!) {\n  seekSoundscapeChannel(id: $id, positionSeconds: $positionSeconds) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}":
    types.SeekSoundscapeChannelDocument,
  "mutation SendChatMessage($input: SendChatMessageInput!) {\n  sendChatMessage(input: $input) {\n    id\n    authorUserId\n    body\n    visibility\n    inCharacter\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}":
    types.SendChatMessageDocument,
  "query Sessions($campaignId: ID!) {\n  sessions(campaignId: $campaignId) {\n    id\n    sessionNumber\n    date\n    summary\n    status\n    visibility\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}":
    types.SessionsDocument,
  "mutation SetCampaignThemePreset($campaignId: ID!, $presetKey: String!) {\n  setCampaignThemePreset(campaignId: $campaignId, presetKey: $presetKey) {\n    campaignId\n    presetKey\n    timerSoundKey\n    updatedAt\n  }\n}":
    types.SetCampaignThemePresetDocument,
  "mutation SetCampaignTimerSoundStyle($campaignId: ID!, $timerSoundKey: String!) {\n  setCampaignTimerSoundStyle(\n    campaignId: $campaignId\n    timerSoundKey: $timerSoundKey\n  ) {\n    campaignId\n    presetKey\n    timerSoundKey\n    updatedAt\n  }\n}":
    types.SetCampaignTimerSoundStyleDocument,
  "mutation SetCounterProgress($id: ID!, $filled: Int!) {\n  setCounterProgress(id: $id, filled: $filled) {\n    id\n    filled\n    isComplete\n    visibleToPlayers\n    currentStepDescription\n  }\n}":
    types.SetCounterProgressDocument,
  "mutation SetMapVisibility($id: ID!, $visibility: MapVisibility!) {\n  setMapVisibility(id: $id, visibility: $visibility) {\n    id\n    visibility\n  }\n}":
    types.SetMapVisibilityDocument,
  "mutation SetSessionVisibility($id: ID!, $visibility: SessionVisibility!) {\n  setSessionVisibility(id: $id, visibility: $visibility) {\n    id\n    visibility\n  }\n}":
    types.SetSessionVisibilityDocument,
  "query SheetChangeRequests($campaignId: ID!, $status: SheetChangeRequestStatus) {\n  sheetChangeRequests(campaignId: $campaignId, status: $status) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      extensionValues\n      updatedAt\n    }\n    requesterUserId\n    requesterMember {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    proposedExtensionValues\n    status\n    createdAt\n    updatedAt\n  }\n}":
    types.SheetChangeRequestsDocument,
  "mutation StartCampaignTimer($id: ID!) {\n  startCampaignTimer(id: $id) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}":
    types.StartCampaignTimerDocument,
  "mutation StartSession($id: ID!) {\n  startSession(id: $id) {\n    id\n    status\n  }\n}":
    types.StartSessionDocument,
  "mutation SubmitSheetChangeRequest($input: SubmitSheetChangeRequestInput!) {\n  submitSheetChangeRequest(input: $input) {\n    id\n    status\n    proposedExtensionValues\n    createdAt\n    updatedAt\n  }\n}":
    types.SubmitSheetChangeRequestDocument,
  "query Territories($campaignId: ID!, $mapId: ID!, $after: ID) {\n  territories(campaignId: $campaignId, mapId: $mapId, after: $after) {\n    id\n    mapId\n    entityId\n    entity {\n      id\n      name\n      type\n      category\n      description\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    name\n    type\n    geometry\n    description\n    visibility\n  }\n}":
    types.TerritoriesDocument,
  "mutation TransferCampaignOwnership($campaignId: ID!, $userId: ID!) {\n  transferCampaignOwnership(campaignId: $campaignId, userId: $userId) {\n    userId\n    role\n  }\n}":
    types.TransferCampaignOwnershipDocument,
  "mutation UnbanUser($userId: ID!) {\n  unbanUser(userId: $userId) {\n    id\n    isBanned\n  }\n}":
    types.UnbanUserDocument,
  "query UnreadChatCount($campaignId: ID!) {\n  unreadChatCount(campaignId: $campaignId) {\n    count\n    capped\n    countedThrough\n  }\n}":
    types.UnreadChatCountDocument,
  "mutation UpdateCampaign($input: UpdateCampaignInput!) {\n  updateCampaign(input: $input) {\n    id\n    name\n    description\n    archivedAt\n    disabledWindows\n    combatMode\n    combatTurnSeconds\n    requireSheetApproval\n    systemId\n  }\n}":
    types.UpdateCampaignDocument,
  "mutation UpdateCampaignMemberRole($input: UpdateCampaignMemberRoleInput!) {\n  updateCampaignMemberRole(input: $input) {\n    userId\n    role\n  }\n}":
    types.UpdateCampaignMemberRoleDocument,
  "mutation UpdateCampaignTimer($input: UpdateCampaignTimerInput!) {\n  updateCampaignTimer(input: $input) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}":
    types.UpdateCampaignTimerDocument,
  "mutation UpdateCounter($input: UpdateCounterInput!) {\n  updateCounter(input: $input) {\n    id\n    name\n    description\n    stepCount\n    filled\n    visibleToPlayers\n    steps {\n      index\n      description\n    }\n  }\n}":
    types.UpdateCounterDocument,
  "mutation UpdateEntity($input: UpdateEntityInput!) {\n  updateEntity(input: $input) {\n    id\n    name\n    type\n    category\n    description\n    image\n    color\n    extensionValues\n    canViewSheet\n    sheetPublic\n    visibility\n    isPlayerCharacter\n    ownerUserId\n    hiddenFromGraph\n    updatedAt\n  }\n}":
    types.UpdateEntityDocument,
  "mutation UpdateEvent($input: UpdateEventInput!) {\n  updateEvent(input: $input) {\n    id\n    campaignId\n    title\n    description\n    occurredAt\n    visibility\n    sortOrder\n    sessionId\n    session {\n      id\n      sessionNumber\n    }\n    participants {\n      id\n      name\n    }\n    createdAt\n    updatedAt\n  }\n}":
    types.UpdateEventDocument,
  "mutation UpdateMarker($input: UpdateMarkerInput!) {\n  updateMarker(input: $input) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      description\n      visibility\n    }\n    name\n    lat\n    lng\n    description\n    visibility\n  }\n}":
    types.UpdateMarkerDocument,
  "mutation UpdateNote($input: UpdateNoteInput!) {\n  updateNote(input: $input) {\n    id\n    campaignId\n    authorId\n    title\n    content\n    visibility\n    recipientIds\n    createdAt\n    updatedAt\n  }\n}":
    types.UpdateNoteDocument,
  "mutation UpdateProfile($input: UpdateProfileInput!) {\n  updateProfile(input: $input) {\n    id\n    displayName\n    avatarUrl\n  }\n}":
    types.UpdateProfileDocument,
  "mutation UpdateRelationship($input: UpdateRelationshipInput!) {\n  updateRelationship(input: $input) {\n    id\n    sourceEntityId\n    targetEntityId\n    type\n    description\n    visibility\n    recipientIds\n  }\n}":
    types.UpdateRelationshipDocument,
  "mutation UpdateSession($input: UpdateSessionInput!) {\n  updateSession(input: $input) {\n    id\n    sessionNumber\n    date\n    summary\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}":
    types.UpdateSessionDocument,
  "mutation UpdateSoundscapeChannel($input: UpdateSoundscapeChannelInput!) {\n  updateSoundscapeChannel(input: $input) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}":
    types.UpdateSoundscapeChannelDocument,
  "mutation UpdateTerritory($input: UpdateTerritoryInput!) {\n  updateTerritory(input: $input) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      description\n      visibility\n    }\n    name\n    type\n    geometry\n    description\n    visibility\n  }\n}":
    types.UpdateTerritoryDocument,
  "mutation UploadAudioTrack($campaignId: ID!, $file: Upload!, $durationSeconds: Float!, $name: String) {\n  uploadAudioTrack(\n    campaignId: $campaignId\n    file: $file\n    durationSeconds: $durationSeconds\n    name: $name\n  ) {\n    id\n    name\n    durationSeconds\n  }\n}":
    types.UploadAudioTrackDocument,
  "mutation UploadAvatar($file: Upload!) {\n  uploadAvatar(file: $file) {\n    id\n    avatarUrl\n  }\n}":
    types.UploadAvatarDocument,
  "mutation UploadCampaignBackgroundImage($campaignId: ID!, $file: Upload!) {\n  uploadCampaignBackgroundImage(campaignId: $campaignId, file: $file) {\n    campaignId\n    presetKey\n    timerSoundKey\n    backgroundImage {\n      url\n      fileName\n      width\n      height\n    }\n    updatedAt\n  }\n}":
    types.UploadCampaignBackgroundImageDocument,
  "mutation UploadEntityImage($entityId: ID!, $file: Upload!) {\n  uploadEntityImage(entityId: $entityId, file: $file) {\n    id\n    image\n  }\n}":
    types.UploadEntityImageDocument,
  "mutation UploadEventImage($eventId: ID!, $file: Upload!) {\n  uploadEventImage(eventId: $eventId, file: $file) {\n    id\n    image\n  }\n}":
    types.UploadEventImageDocument,
  "mutation UploadMapImage($mapId: ID!, $file: Upload!) {\n  uploadMapImage(mapId: $mapId, file: $file) {\n    id\n    imageUrl\n    imageFileName\n    imageWidth\n    imageHeight\n  }\n}":
    types.UploadMapImageDocument,
  "mutation UploadNoteAttachment($noteId: ID!, $file: Upload!) {\n  uploadNoteAttachment(noteId: $noteId, file: $file) {\n    id\n    fileName\n    mimeType\n    sizeBytes\n    url\n  }\n}":
    types.UploadNoteAttachmentDocument,
  "query UserByCampaignOsNumber($campaignId: ID!, $campaignOsNumber: String!) {\n  userByCampaignOsNumber(\n    campaignId: $campaignId\n    campaignOsNumber: $campaignOsNumber\n  ) {\n    id\n    displayName\n    avatarUrl\n  }\n}":
    types.UserByCampaignOsNumberDocument,
};

/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 *
 *
 * @example
 * ```ts
 * const query = graphql(`query GetUser($id: ID!) { user(id: $id) { name } }`);
 * ```
 *
 * The query argument is unknown!
 * Please regenerate the types.
 */
export function graphql(source: string): unknown;

/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation AcceptCampaignInvite($token: String!) {\n  acceptCampaignInvite(token: $token) {\n    campaignId\n  }\n}",
): (typeof documents)["mutation AcceptCampaignInvite($token: String!) {\n  acceptCampaignInvite(token: $token) {\n    campaignId\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation AddSoundscapeChannel($input: AddSoundscapeChannelInput!) {\n  addSoundscapeChannel(input: $input) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}",
): (typeof documents)["mutation AddSoundscapeChannel($input: AddSoundscapeChannelInput!) {\n  addSoundscapeChannel(input: $input) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation AddTagToEntity($entityId: ID!, $name: String!) {\n  addTagToEntity(entityId: $entityId, name: $name) {\n    id\n    tags {\n      id\n      name\n    }\n  }\n}",
): (typeof documents)["mutation AddTagToEntity($entityId: ID!, $name: String!) {\n  addTagToEntity(entityId: $entityId, name: $name) {\n    id\n    tags {\n      id\n      name\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query AdminAuditLog($before: String, $limit: Int) {\n  adminAuditLog(before: $before, limit: $limit) {\n    entries {\n      id\n      action\n      createdAt\n      actor {\n        id\n        displayName\n      }\n      target {\n        id\n        displayName\n      }\n      targetType\n      targetId\n    }\n    hasMore\n  }\n}",
): (typeof documents)["query AdminAuditLog($before: String, $limit: Int) {\n  adminAuditLog(before: $before, limit: $limit) {\n    entries {\n      id\n      action\n      createdAt\n      actor {\n        id\n        displayName\n      }\n      target {\n        id\n        displayName\n      }\n      targetType\n      targetId\n    }\n    hasMore\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query AdminInviteByToken($token: String!) {\n  adminInviteByToken(token: $token) {\n    email\n  }\n}",
): (typeof documents)["query AdminInviteByToken($token: String!) {\n  adminInviteByToken(token: $token) {\n    email\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query AdminInvites {\n  adminInvites {\n    id\n    email\n    status\n    isExpired\n    createdAt\n  }\n}",
): (typeof documents)["query AdminInvites {\n  adminInvites {\n    id\n    email\n    status\n    isExpired\n    createdAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query AdminOwnedCampaigns($userId: ID!) {\n  adminOwnedCampaigns(userId: $userId) {\n    id\n    name\n    candidates {\n      userId\n      displayName\n      role\n    }\n  }\n}",
): (typeof documents)["query AdminOwnedCampaigns($userId: ID!) {\n  adminOwnedCampaigns(userId: $userId) {\n    id\n    name\n    candidates {\n      userId\n      displayName\n      role\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation AdminTransferCampaignOwnership($campaignId: ID!, $userId: ID!) {\n  adminTransferCampaignOwnership(campaignId: $campaignId, userId: $userId)\n}",
): (typeof documents)["mutation AdminTransferCampaignOwnership($campaignId: ID!, $userId: ID!) {\n  adminTransferCampaignOwnership(campaignId: $campaignId, userId: $userId)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query AdminUsers($before: String, $beforeId: ID, $limit: Int) {\n  adminUsers(before: $before, beforeId: $beforeId, limit: $limit) {\n    users {\n      id\n      email\n      displayName\n      role\n      isBanned\n      createdAt\n      lastLoginAt\n    }\n    hasMore\n  }\n}",
): (typeof documents)["query AdminUsers($before: String, $beforeId: ID, $limit: Int) {\n  adminUsers(before: $before, beforeId: $beforeId, limit: $limit) {\n    users {\n      id\n      email\n      displayName\n      role\n      isBanned\n      createdAt\n      lastLoginAt\n    }\n    hasMore\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation AdvanceCampaignTimerRound($id: ID!, $round: Int, $expectedStartedAt: String) {\n  advanceCampaignTimerRound(\n    id: $id\n    round: $round\n    expectedStartedAt: $expectedStartedAt\n  ) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}",
): (typeof documents)["mutation AdvanceCampaignTimerRound($id: ID!, $round: Int, $expectedStartedAt: String) {\n  advanceCampaignTimerRound(\n    id: $id\n    round: $round\n    expectedStartedAt: $expectedStartedAt\n  ) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation AdvanceCounter($id: ID!) {\n  advanceCounter(id: $id) {\n    id\n    filled\n    isComplete\n    visibleToPlayers\n    currentStepDescription\n  }\n}",
): (typeof documents)["mutation AdvanceCounter($id: ID!) {\n  advanceCounter(id: $id) {\n    id\n    filled\n    isComplete\n    visibleToPlayers\n    currentStepDescription\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation ApproveOAuthAuthorization($input: ApproveOAuthAuthorizationInput!) {\n  approveOAuthAuthorization(input: $input)\n}",
): (typeof documents)["mutation ApproveOAuthAuthorization($input: ApproveOAuthAuthorizationInput!) {\n  approveOAuthAuthorization(input: $input)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation ApproveSheetChangeRequest($id: ID!, $expectedUpdatedAt: String) {\n  approveSheetChangeRequest(id: $id, expectedUpdatedAt: $expectedUpdatedAt) {\n    id\n    status\n    reviewedAt\n    entity {\n      id\n      extensionValues\n      updatedAt\n    }\n  }\n}",
): (typeof documents)["mutation ApproveSheetChangeRequest($id: ID!, $expectedUpdatedAt: String) {\n  approveSheetChangeRequest(id: $id, expectedUpdatedAt: $expectedUpdatedAt) {\n    id\n    status\n    reviewedAt\n    entity {\n      id\n      extensionValues\n      updatedAt\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation ArchiveCampaign($id: ID!) {\n  archiveCampaign(id: $id)\n}",
): (typeof documents)["mutation ArchiveCampaign($id: ID!) {\n  archiveCampaign(id: $id)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation AttachParticipant($eventId: ID!, $entityId: ID!) {\n  attachParticipant(eventId: $eventId, entityId: $entityId) {\n    id\n    participants {\n      id\n      name\n    }\n  }\n}",
): (typeof documents)["mutation AttachParticipant($eventId: ID!, $entityId: ID!) {\n  attachParticipant(eventId: $eventId, entityId: $entityId) {\n    id\n    participants {\n      id\n      name\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation AttachSessionAttendee($sessionId: ID!, $userId: ID!) {\n  attachSessionAttendee(sessionId: $sessionId, userId: $userId) {\n    id\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}",
): (typeof documents)["mutation AttachSessionAttendee($sessionId: ID!, $userId: ID!) {\n  attachSessionAttendee(sessionId: $sessionId, userId: $userId) {\n    id\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation BanUser($userId: ID!) {\n  banUser(userId: $userId) {\n    id\n    isBanned\n  }\n}",
): (typeof documents)["mutation BanUser($userId: ID!) {\n  banUser(userId: $userId) {\n    id\n    isBanned\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query Campaign($id: ID!) {\n  campaign(id: $id) {\n    id\n    name\n    disabledWindows\n    combatMode\n    combatTurnSeconds\n    requireSheetApproval\n    systemId\n    kind\n    archivedAt\n    members {\n      userId\n      role\n      user {\n        id\n        displayName\n        avatarUrl\n      }\n    }\n  }\n}",
): (typeof documents)["query Campaign($id: ID!) {\n  campaign(id: $id) {\n    id\n    name\n    disabledWindows\n    combatMode\n    combatTurnSeconds\n    requireSheetApproval\n    systemId\n    kind\n    archivedAt\n    members {\n      userId\n      role\n      user {\n        id\n        displayName\n        avatarUrl\n      }\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query CampaignAudioLibraryUsage($campaignId: ID!) {\n  campaignAudioLibraryUsage(campaignId: $campaignId) {\n    trackCount\n    totalBytes\n    maxTracks\n    maxBytes\n  }\n}",
): (typeof documents)["query CampaignAudioLibraryUsage($campaignId: ID!) {\n  campaignAudioLibraryUsage(campaignId: $campaignId) {\n    trackCount\n    totalBytes\n    maxTracks\n    maxBytes\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query CampaignAudioTracks($campaignId: ID!) {\n  campaignAudioTracks(campaignId: $campaignId) {\n    id\n    name\n    url\n    fileName\n    mimeType\n    sizeBytes\n    durationSeconds\n  }\n}",
): (typeof documents)["query CampaignAudioTracks($campaignId: ID!) {\n  campaignAudioTracks(campaignId: $campaignId) {\n    id\n    name\n    url\n    fileName\n    mimeType\n    sizeBytes\n    durationSeconds\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query CampaignChatMessages($campaignId: ID!, $before: String, $limit: Int) {\n  campaignChatMessages(campaignId: $campaignId, before: $before, limit: $limit) {\n    hasMore\n    nextCursor\n    syncedAt\n    messages {\n      id\n      authorUserId\n      author {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      body\n      visibility\n      inCharacter\n      recipients {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      createdAt\n      editedAt\n      deletedAt\n      cursor\n    }\n  }\n}",
): (typeof documents)["query CampaignChatMessages($campaignId: ID!, $before: String, $limit: Int) {\n  campaignChatMessages(campaignId: $campaignId, before: $before, limit: $limit) {\n    hasMore\n    nextCursor\n    syncedAt\n    messages {\n      id\n      authorUserId\n      author {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      body\n      visibility\n      inCharacter\n      recipients {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      createdAt\n      editedAt\n      deletedAt\n      cursor\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query CampaignChatMessagesSince($campaignId: ID!, $after: String!, $limit: Int) {\n  campaignChatMessagesSince(campaignId: $campaignId, after: $after, limit: $limit) {\n    hasMore\n    syncedAt\n    messages {\n      id\n      authorUserId\n      author {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      body\n      visibility\n      inCharacter\n      recipients {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      createdAt\n      editedAt\n      deletedAt\n      cursor\n    }\n  }\n}",
): (typeof documents)["query CampaignChatMessagesSince($campaignId: ID!, $after: String!, $limit: Int) {\n  campaignChatMessagesSince(campaignId: $campaignId, after: $after, limit: $limit) {\n    hasMore\n    syncedAt\n    messages {\n      id\n      authorUserId\n      author {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      body\n      visibility\n      inCharacter\n      recipients {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      createdAt\n      editedAt\n      deletedAt\n      cursor\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query CampaignChatRevisionsSince($campaignId: ID!, $since: String!, $limit: Int) {\n  campaignChatRevisionsSince(\n    campaignId: $campaignId\n    since: $since\n    limit: $limit\n  ) {\n    hasMore\n    syncedAt\n    messages {\n      id\n      authorUserId\n      author {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      body\n      visibility\n      inCharacter\n      recipients {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      createdAt\n      editedAt\n      deletedAt\n      cursor\n    }\n  }\n}",
): (typeof documents)["query CampaignChatRevisionsSince($campaignId: ID!, $since: String!, $limit: Int) {\n  campaignChatRevisionsSince(\n    campaignId: $campaignId\n    since: $since\n    limit: $limit\n  ) {\n    hasMore\n    syncedAt\n    messages {\n      id\n      authorUserId\n      author {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      body\n      visibility\n      inCharacter\n      recipients {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      createdAt\n      editedAt\n      deletedAt\n      cursor\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query CampaignDiceRolls($campaignId: ID!, $before: String, $limit: Int, $entityId: ID) {\n  campaignDiceRolls(\n    campaignId: $campaignId\n    before: $before\n    limit: $limit\n    entityId: $entityId\n  ) {\n    hasMore\n    nextBefore\n    rolls {\n      id\n      sessionId\n      session {\n        id\n        sessionNumber\n      }\n      rollerUserId\n      roller {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      entityId\n      entity {\n        id\n        name\n        type\n      }\n      label\n      kind\n      metadataJson\n      groups {\n        sides\n        count\n        sign\n        results\n      }\n      modifier\n      total\n      createdAt\n    }\n  }\n}",
): (typeof documents)["query CampaignDiceRolls($campaignId: ID!, $before: String, $limit: Int, $entityId: ID) {\n  campaignDiceRolls(\n    campaignId: $campaignId\n    before: $before\n    limit: $limit\n    entityId: $entityId\n  ) {\n    hasMore\n    nextBefore\n    rolls {\n      id\n      sessionId\n      session {\n        id\n        sessionNumber\n      }\n      rollerUserId\n      roller {\n        userId\n        user {\n          id\n          displayName\n        }\n      }\n      entityId\n      entity {\n        id\n        name\n        type\n      }\n      label\n      kind\n      metadataJson\n      groups {\n        sides\n        count\n        sign\n        results\n      }\n      modifier\n      total\n      createdAt\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query CampaignInviteByToken($token: String!) {\n  campaignInviteByToken(token: $token) {\n    campaignName\n    invitedUserId\n    invitedUserDisplayName\n    invitedUserAvatarUrl\n    role\n  }\n}",
): (typeof documents)["query CampaignInviteByToken($token: String!) {\n  campaignInviteByToken(token: $token) {\n    campaignName\n    invitedUserId\n    invitedUserDisplayName\n    invitedUserAvatarUrl\n    role\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query CampaignInvites($campaignId: ID!) {\n  campaignInvites(campaignId: $campaignId) {\n    id\n    invitedUser {\n      id\n      displayName\n      avatarUrl\n    }\n    role\n    status\n    isExpired\n    createdAt\n  }\n}",
): (typeof documents)["query CampaignInvites($campaignId: ID!) {\n  campaignInvites(campaignId: $campaignId) {\n    id\n    invitedUser {\n      id\n      displayName\n      avatarUrl\n    }\n    role\n    status\n    isExpired\n    createdAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query CampaignSoundscape($campaignId: ID!) {\n  campaignSoundscape(campaignId: $campaignId) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}",
): (typeof documents)["query CampaignSoundscape($campaignId: ID!) {\n  campaignSoundscape(campaignId: $campaignId) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query CampaignTags($campaignId: ID!) {\n  campaignTags(campaignId: $campaignId) {\n    id\n    name\n  }\n}",
): (typeof documents)["query CampaignTags($campaignId: ID!) {\n  campaignTags(campaignId: $campaignId) {\n    id\n    name\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query CampaignTheme($campaignId: ID!) {\n  campaignTheme(campaignId: $campaignId) {\n    campaignId\n    presetKey\n    timerSoundKey\n    backgroundImage {\n      url\n      fileName\n      width\n      height\n    }\n    updatedAt\n  }\n}",
): (typeof documents)["query CampaignTheme($campaignId: ID!) {\n  campaignTheme(campaignId: $campaignId) {\n    campaignId\n    presetKey\n    timerSoundKey\n    backgroundImage {\n      url\n      fileName\n      width\n      height\n    }\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query CampaignTimers($campaignId: ID!) {\n  campaignTimers(campaignId: $campaignId) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}",
): (typeof documents)["query CampaignTimers($campaignId: ID!) {\n  campaignTimers(campaignId: $campaignId) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query Campaigns {\n  campaigns {\n    id\n    name\n    description\n    archivedAt\n    disabledWindows\n    combatMode\n    combatTurnSeconds\n    requireSheetApproval\n    systemId\n    lastSessionAt\n    theme {\n      campaignId\n      presetKey\n      backgroundImage {\n        url\n      }\n    }\n    members {\n      userId\n      role\n    }\n  }\n}",
): (typeof documents)["query Campaigns {\n  campaigns {\n    id\n    name\n    description\n    archivedAt\n    disabledWindows\n    combatMode\n    combatTurnSeconds\n    requireSheetApproval\n    systemId\n    lastSessionAt\n    theme {\n      campaignId\n      presetKey\n      backgroundImage {\n        url\n      }\n    }\n    members {\n      userId\n      role\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation ChangePassword($input: ChangePasswordInput!) {\n  changePassword(input: $input) {\n    token\n    user {\n      id\n      email\n    }\n  }\n}",
): (typeof documents)["mutation ChangePassword($input: ChangePasswordInput!) {\n  changePassword(input: $input) {\n    token\n    user {\n      id\n      email\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query CharacterOptions($campaignId: ID!) {\n  entities(campaignId: $campaignId, filter: {category: CHARACTER}) {\n    id\n    name\n    ownerUserId\n  }\n}",
): (typeof documents)["query CharacterOptions($campaignId: ID!) {\n  entities(campaignId: $campaignId, filter: {category: CHARACTER}) {\n    id\n    name\n    ownerUserId\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation ClearSoundscape($campaignId: ID!) {\n  clearSoundscape(campaignId: $campaignId) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}",
): (typeof documents)["mutation ClearSoundscape($campaignId: ID!) {\n  clearSoundscape(campaignId: $campaignId) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query Combatants($campaignId: ID!) {\n  entities(campaignId: $campaignId, filter: {category: CHARACTER}) {\n    id\n    name\n    type\n    visibility\n    ownerUserId\n    extensionValues\n    canViewSheet\n  }\n}",
): (typeof documents)["query Combatants($campaignId: ID!) {\n  entities(campaignId: $campaignId, filter: {category: CHARACTER}) {\n    id\n    name\n    type\n    visibility\n    ownerUserId\n    extensionValues\n    canViewSheet\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation ConfirmEmailChange($token: String!) {\n  confirmEmailChange(token: $token)\n}",
): (typeof documents)["mutation ConfirmEmailChange($token: String!) {\n  confirmEmailChange(token: $token)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation CopyCampaignAsScenario($input: CopyCampaignAsScenarioInput!) {\n  copyCampaignAsScenario(input: $input) {\n    id\n    name\n    kind\n  }\n}",
): (typeof documents)["mutation CopyCampaignAsScenario($input: CopyCampaignAsScenarioInput!) {\n  copyCampaignAsScenario(input: $input) {\n    id\n    name\n    kind\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query Counters($campaignId: ID!) {\n  counters(campaignId: $campaignId) {\n    id\n    name\n    description\n    stepCount\n    filled\n    isComplete\n    visibleToPlayers\n    currentStepDescription\n    steps {\n      index\n      description\n    }\n  }\n}",
): (typeof documents)["query Counters($campaignId: ID!) {\n  counters(campaignId: $campaignId) {\n    id\n    name\n    description\n    stepCount\n    filled\n    isComplete\n    visibleToPlayers\n    currentStepDescription\n    steps {\n      index\n      description\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation CreateAdminInvite($input: CreateAdminInviteInput!) {\n  createAdminInvite(input: $input) {\n    id\n    email\n    status\n    createdAt\n  }\n}",
): (typeof documents)["mutation CreateAdminInvite($input: CreateAdminInviteInput!) {\n  createAdminInvite(input: $input) {\n    id\n    email\n    status\n    createdAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation CreateApiToken($input: CreateApiTokenInput!) {\n  createApiToken(input: $input) {\n    token\n    apiToken {\n      id\n      name\n      scope\n      campaignIds\n      expiresAt\n      isExpired\n      lastUsedAt\n      revokedAt\n      createdAt\n    }\n  }\n}",
): (typeof documents)["mutation CreateApiToken($input: CreateApiTokenInput!) {\n  createApiToken(input: $input) {\n    token\n    apiToken {\n      id\n      name\n      scope\n      campaignIds\n      expiresAt\n      isExpired\n      lastUsedAt\n      revokedAt\n      createdAt\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation CreateCampaign($input: CreateCampaignDTO!) {\n  createCampaign(input: $input) {\n    id\n    name\n    description\n    archivedAt\n    disabledWindows\n    combatMode\n    systemId\n    members {\n      userId\n      role\n    }\n  }\n}",
): (typeof documents)["mutation CreateCampaign($input: CreateCampaignDTO!) {\n  createCampaign(input: $input) {\n    id\n    name\n    description\n    archivedAt\n    disabledWindows\n    combatMode\n    systemId\n    members {\n      userId\n      role\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation CreateCampaignFromScenario($input: CreateCampaignFromScenarioInput!) {\n  createCampaignFromScenario(input: $input) {\n    id\n    name\n    description\n    kind\n  }\n}",
): (typeof documents)["mutation CreateCampaignFromScenario($input: CreateCampaignFromScenarioInput!) {\n  createCampaignFromScenario(input: $input) {\n    id\n    name\n    description\n    kind\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation CreateCampaignInvite($input: CreateCampaignInviteInput!) {\n  createCampaignInvite(input: $input) {\n    id\n    invitedUser {\n      id\n      displayName\n      avatarUrl\n    }\n    role\n    status\n    createdAt\n  }\n}",
): (typeof documents)["mutation CreateCampaignInvite($input: CreateCampaignInviteInput!) {\n  createCampaignInvite(input: $input) {\n    id\n    invitedUser {\n      id\n      displayName\n      avatarUrl\n    }\n    role\n    status\n    createdAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation CreateCampaignTimer($input: CreateCampaignTimerInput!) {\n  createCampaignTimer(input: $input) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}",
): (typeof documents)["mutation CreateCampaignTimer($input: CreateCampaignTimerInput!) {\n  createCampaignTimer(input: $input) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation CreateCounter($input: CreateCounterInput!) {\n  createCounter(input: $input) {\n    id\n    name\n    description\n    stepCount\n    filled\n    visibleToPlayers\n    steps {\n      index\n      description\n    }\n  }\n}",
): (typeof documents)["mutation CreateCounter($input: CreateCounterInput!) {\n  createCounter(input: $input) {\n    id\n    name\n    description\n    stepCount\n    filled\n    visibleToPlayers\n    steps {\n      index\n      description\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation CreateEntity($input: CreateEntityInput!) {\n  createEntity(input: $input) {\n    id\n    name\n    type\n    category\n    description\n    image\n    color\n    visibility\n    hiddenFromGraph\n    isPlayerCharacter\n    ownerUserId\n    tags {\n      id\n      name\n    }\n  }\n}",
): (typeof documents)["mutation CreateEntity($input: CreateEntityInput!) {\n  createEntity(input: $input) {\n    id\n    name\n    type\n    category\n    description\n    image\n    color\n    visibility\n    hiddenFromGraph\n    isPlayerCharacter\n    ownerUserId\n    tags {\n      id\n      name\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation CreateEvent($input: CreateEventInput!) {\n  createEvent(input: $input) {\n    id\n    campaignId\n    title\n    description\n    occurredAt\n    visibility\n    sortOrder\n    sessionId\n    session {\n      id\n      sessionNumber\n    }\n    participants {\n      id\n      name\n    }\n    createdAt\n    updatedAt\n  }\n}",
): (typeof documents)["mutation CreateEvent($input: CreateEventInput!) {\n  createEvent(input: $input) {\n    id\n    campaignId\n    title\n    description\n    occurredAt\n    visibility\n    sortOrder\n    sessionId\n    session {\n      id\n      sessionNumber\n    }\n    participants {\n      id\n      name\n    }\n    createdAt\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation CreateMap($campaignId: ID!, $name: String!, $visibility: MapVisibility) {\n  createMap(campaignId: $campaignId, name: $name, visibility: $visibility) {\n    id\n    campaignId\n    name\n    imageUrl\n    imageWidth\n    imageHeight\n    visibility\n  }\n}",
): (typeof documents)["mutation CreateMap($campaignId: ID!, $name: String!, $visibility: MapVisibility) {\n  createMap(campaignId: $campaignId, name: $name, visibility: $visibility) {\n    id\n    campaignId\n    name\n    imageUrl\n    imageWidth\n    imageHeight\n    visibility\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation CreateMarker($input: CreateMarkerInput!) {\n  createMarker(input: $input) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      description\n      visibility\n    }\n    name\n    lat\n    lng\n    description\n    visibility\n  }\n}",
): (typeof documents)["mutation CreateMarker($input: CreateMarkerInput!) {\n  createMarker(input: $input) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      description\n      visibility\n    }\n    name\n    lat\n    lng\n    description\n    visibility\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation CreateNote($input: CreateNoteInput!) {\n  createNote(input: $input) {\n    id\n    campaignId\n    authorId\n    title\n    content\n    visibility\n    recipientIds\n    createdAt\n    updatedAt\n  }\n}",
): (typeof documents)["mutation CreateNote($input: CreateNoteInput!) {\n  createNote(input: $input) {\n    id\n    campaignId\n    authorId\n    title\n    content\n    visibility\n    recipientIds\n    createdAt\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation CreateRelationship($input: CreateRelationshipInput!) {\n  createRelationship(input: $input) {\n    id\n    sourceEntityId\n    targetEntityId\n    type\n    description\n    visibility\n    recipientIds\n  }\n}",
): (typeof documents)["mutation CreateRelationship($input: CreateRelationshipInput!) {\n  createRelationship(input: $input) {\n    id\n    sourceEntityId\n    targetEntityId\n    type\n    description\n    visibility\n    recipientIds\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation CreateScenario($input: CreateScenarioInput!) {\n  createScenario(input: $input) {\n    id\n    name\n    description\n    systemId\n    kind\n  }\n}",
): (typeof documents)["mutation CreateScenario($input: CreateScenarioInput!) {\n  createScenario(input: $input) {\n    id\n    name\n    description\n    systemId\n    kind\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation CreateSession($input: CreateSessionInput!) {\n  createSession(input: $input) {\n    id\n    sessionNumber\n    date\n    summary\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}",
): (typeof documents)["mutation CreateSession($input: CreateSessionInput!) {\n  createSession(input: $input) {\n    id\n    sessionNumber\n    date\n    summary\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation CreateTerritory($input: CreateTerritoryInput!) {\n  createTerritory(input: $input) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      description\n      visibility\n    }\n    name\n    type\n    geometry\n    description\n    visibility\n  }\n}",
): (typeof documents)["mutation CreateTerritory($input: CreateTerritoryInput!) {\n  createTerritory(input: $input) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      description\n      visibility\n    }\n    name\n    type\n    geometry\n    description\n    visibility\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DeleteAttachment($id: ID!) {\n  deleteAttachment(id: $id)\n}",
): (typeof documents)["mutation DeleteAttachment($id: ID!) {\n  deleteAttachment(id: $id)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DeleteAudioTrack($id: ID!) {\n  deleteAudioTrack(id: $id)\n}",
): (typeof documents)["mutation DeleteAudioTrack($id: ID!) {\n  deleteAudioTrack(id: $id)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DeleteCampaignBackgroundImage($campaignId: ID!) {\n  deleteCampaignBackgroundImage(campaignId: $campaignId)\n}",
): (typeof documents)["mutation DeleteCampaignBackgroundImage($campaignId: ID!) {\n  deleteCampaignBackgroundImage(campaignId: $campaignId)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DeleteCampaignTimer($id: ID!) {\n  deleteCampaignTimer(id: $id)\n}",
): (typeof documents)["mutation DeleteCampaignTimer($id: ID!) {\n  deleteCampaignTimer(id: $id)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DeleteChatMessage($messageId: ID!) {\n  deleteChatMessage(messageId: $messageId) {\n    id\n    authorUserId\n    author {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    body\n    visibility\n    inCharacter\n    recipients {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}",
): (typeof documents)["mutation DeleteChatMessage($messageId: ID!) {\n  deleteChatMessage(messageId: $messageId) {\n    id\n    authorUserId\n    author {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    body\n    visibility\n    inCharacter\n    recipients {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DeleteCounter($id: ID!) {\n  deleteCounter(id: $id)\n}",
): (typeof documents)["mutation DeleteCounter($id: ID!) {\n  deleteCounter(id: $id)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DeleteEntity($id: ID!) {\n  deleteEntity(id: $id)\n}",
): (typeof documents)["mutation DeleteEntity($id: ID!) {\n  deleteEntity(id: $id)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DeleteEvent($id: ID!) {\n  deleteEvent(id: $id)\n}",
): (typeof documents)["mutation DeleteEvent($id: ID!) {\n  deleteEvent(id: $id)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DeleteMap($id: ID!) {\n  deleteMap(id: $id)\n}",
): (typeof documents)["mutation DeleteMap($id: ID!) {\n  deleteMap(id: $id)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DeleteMarker($id: ID!) {\n  deleteMarker(id: $id)\n}",
): (typeof documents)["mutation DeleteMarker($id: ID!) {\n  deleteMarker(id: $id)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DeleteMyAccount($currentPassword: String!) {\n  deleteMyAccount(currentPassword: $currentPassword)\n}",
): (typeof documents)["mutation DeleteMyAccount($currentPassword: String!) {\n  deleteMyAccount(currentPassword: $currentPassword)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DeleteNote($id: ID!) {\n  deleteNote(id: $id)\n}",
): (typeof documents)["mutation DeleteNote($id: ID!) {\n  deleteNote(id: $id)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DeleteRelationship($id: ID!) {\n  deleteRelationship(id: $id)\n}",
): (typeof documents)["mutation DeleteRelationship($id: ID!) {\n  deleteRelationship(id: $id)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DeleteSession($id: ID!) {\n  deleteSession(id: $id)\n}",
): (typeof documents)["mutation DeleteSession($id: ID!) {\n  deleteSession(id: $id)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DeleteTerritory($id: ID!) {\n  deleteTerritory(id: $id)\n}",
): (typeof documents)["mutation DeleteTerritory($id: ID!) {\n  deleteTerritory(id: $id)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DemoteFromSysAdmin($userId: ID!) {\n  demoteFromSysAdmin(userId: $userId) {\n    id\n    role\n  }\n}",
): (typeof documents)["mutation DemoteFromSysAdmin($userId: ID!) {\n  demoteFromSysAdmin(userId: $userId) {\n    id\n    role\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DetachParticipant($eventId: ID!, $entityId: ID!) {\n  detachParticipant(eventId: $eventId, entityId: $entityId) {\n    id\n    participants {\n      id\n      name\n    }\n  }\n}",
): (typeof documents)["mutation DetachParticipant($eventId: ID!, $entityId: ID!) {\n  detachParticipant(eventId: $eventId, entityId: $entityId) {\n    id\n    participants {\n      id\n      name\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation DetachSessionAttendee($sessionId: ID!, $userId: ID!) {\n  detachSessionAttendee(sessionId: $sessionId, userId: $userId) {\n    id\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}",
): (typeof documents)["mutation DetachSessionAttendee($sessionId: ID!, $userId: ID!) {\n  detachSessionAttendee(sessionId: $sessionId, userId: $userId) {\n    id\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation EditChatMessage($input: EditChatMessageInput!) {\n  editChatMessage(input: $input) {\n    id\n    authorUserId\n    author {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    body\n    visibility\n    inCharacter\n    recipients {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}",
): (typeof documents)["mutation EditChatMessage($input: EditChatMessageInput!) {\n  editChatMessage(input: $input) {\n    id\n    authorUserId\n    author {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    body\n    visibility\n    inCharacter\n    recipients {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query Entities($campaignId: ID!, $filter: EntityFilter, $after: ID) {\n  entities(campaignId: $campaignId, filter: $filter, after: $after) {\n    id\n    name\n    description\n    type\n    category\n    isPlayerCharacter\n    ownerUserId\n    hiddenFromGraph\n    image\n    color\n    visibility\n    createdAt\n    updatedAt\n    tags {\n      id\n      name\n    }\n    pageCursor\n  }\n}",
): (typeof documents)["query Entities($campaignId: ID!, $filter: EntityFilter, $after: ID) {\n  entities(campaignId: $campaignId, filter: $filter, after: $after) {\n    id\n    name\n    description\n    type\n    category\n    isPlayerCharacter\n    ownerUserId\n    hiddenFromGraph\n    image\n    color\n    visibility\n    createdAt\n    updatedAt\n    tags {\n      id\n      name\n    }\n    pageCursor\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query Entity($id: ID!) {\n  entity(id: $id) {\n    id\n    campaignId\n    name\n    type\n    category\n    description\n    image\n    color\n    extensionValues\n    canViewSheet\n    sheetPublic\n    visibility\n    isPlayerCharacter\n    ownerUserId\n    ownerMember {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    hiddenFromGraph\n    tags {\n      id\n      name\n    }\n    createdAt\n    updatedAt\n  }\n}",
): (typeof documents)["query Entity($id: ID!) {\n  entity(id: $id) {\n    id\n    campaignId\n    name\n    type\n    category\n    description\n    image\n    color\n    extensionValues\n    canViewSheet\n    sheetPublic\n    visibility\n    isPlayerCharacter\n    ownerUserId\n    ownerMember {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    hiddenFromGraph\n    tags {\n      id\n      name\n    }\n    createdAt\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query EntityMapAppearances($id: ID!) {\n  entity(id: $id) {\n    id\n    markers {\n      id\n      mapId\n      name\n      lat\n      lng\n      description\n      visibility\n    }\n    territories {\n      id\n      mapId\n      name\n      type\n      geometry\n      description\n      visibility\n    }\n  }\n}",
): (typeof documents)["query EntityMapAppearances($id: ID!) {\n  entity(id: $id) {\n    id\n    markers {\n      id\n      mapId\n      name\n      lat\n      lng\n      description\n      visibility\n    }\n    territories {\n      id\n      mapId\n      name\n      type\n      geometry\n      description\n      visibility\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query EntityNotes($id: ID!, $after: ID) {\n  entity(id: $id) {\n    id\n    backlinks(after: $after) {\n      id\n      authorId\n      title\n      content\n      visibility\n      recipientIds\n      updatedAt\n    }\n  }\n}",
): (typeof documents)["query EntityNotes($id: ID!, $after: ID) {\n  entity(id: $id) {\n    id\n    backlinks(after: $after) {\n      id\n      authorId\n      title\n      content\n      visibility\n      recipientIds\n      updatedAt\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query EntityTypeChangePreview($id: ID!, $type: String!) {\n  entityTypeChangePreview(id: $id, type: $type) {\n    keptKeys\n    droppedKeys\n  }\n}",
): (typeof documents)["query EntityTypeChangePreview($id: ID!, $type: String!) {\n  entityTypeChangePreview(id: $id, type: $type) {\n    keptKeys\n    droppedKeys\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query Event($id: ID!) {\n  event(id: $id) {\n    id\n    campaignId\n    title\n    description\n    occurredAt\n    visibility\n    sortOrder\n    image\n    sessionId\n    session {\n      id\n      sessionNumber\n      date\n    }\n    participants {\n      id\n      name\n      type\n      category\n      description\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    createdAt\n    updatedAt\n  }\n}",
): (typeof documents)["query Event($id: ID!) {\n  event(id: $id) {\n    id\n    campaignId\n    title\n    description\n    occurredAt\n    visibility\n    sortOrder\n    image\n    sessionId\n    session {\n      id\n      sessionNumber\n      date\n    }\n    participants {\n      id\n      name\n      type\n      category\n      description\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    createdAt\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query Events($campaignId: ID!) {\n  events(campaignId: $campaignId) {\n    id\n    campaignId\n    title\n    description\n    occurredAt\n    visibility\n    sortOrder\n    sessionId\n    session {\n      id\n      sessionNumber\n    }\n    participants {\n      id\n      name\n    }\n    createdAt\n    updatedAt\n  }\n}",
): (typeof documents)["query Events($campaignId: ID!) {\n  events(campaignId: $campaignId) {\n    id\n    campaignId\n    title\n    description\n    occurredAt\n    visibility\n    sortOrder\n    sessionId\n    session {\n      id\n      sessionNumber\n    }\n    participants {\n      id\n      name\n    }\n    createdAt\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation FinalizeSession($id: ID!) {\n  finalizeSession(id: $id) {\n    id\n    status\n  }\n}",
): (typeof documents)["mutation FinalizeSession($id: ID!) {\n  finalizeSession(id: $id) {\n    id\n    status\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation ForceOpenEntityWindow($input: ForceOpenEntityWindowInput!) {\n  forceOpenEntityWindow(input: $input)\n}",
): (typeof documents)["mutation ForceOpenEntityWindow($input: ForceOpenEntityWindowInput!) {\n  forceOpenEntityWindow(input: $input)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation ForceOpenEventWindow($input: ForceOpenEventWindowInput!) {\n  forceOpenEventWindow(input: $input) {\n    id\n    visibility\n  }\n}",
): (typeof documents)["mutation ForceOpenEventWindow($input: ForceOpenEventWindowInput!) {\n  forceOpenEventWindow(input: $input) {\n    id\n    visibility\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation ForceOpenImageWindow($input: ForceOpenImageWindowInput!) {\n  forceOpenImageWindow(input: $input)\n}",
): (typeof documents)["mutation ForceOpenImageWindow($input: ForceOpenImageWindowInput!) {\n  forceOpenImageWindow(input: $input)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation ForceSyncViewport($input: ForceSyncViewportInput!) {\n  forceSyncViewport(input: $input)\n}",
): (typeof documents)["mutation ForceSyncViewport($input: ForceSyncViewportInput!) {\n  forceSyncViewport(input: $input)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation LeaveCampaign($campaignId: ID!) {\n  leaveCampaign(campaignId: $campaignId)\n}",
): (typeof documents)["mutation LeaveCampaign($campaignId: ID!) {\n  leaveCampaign(campaignId: $campaignId)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation Login($input: LoginInput!) {\n  login(input: $input) {\n    user {\n      id\n      email\n    }\n  }\n}",
): (typeof documents)["mutation Login($input: LoginInput!) {\n  login(input: $input) {\n    user {\n      id\n      email\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation Logout {\n  logout\n}",
): (typeof documents)["mutation Logout {\n  logout\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query Maps($campaignId: ID!, $after: ID) {\n  maps(campaignId: $campaignId, after: $after) {\n    id\n    campaignId\n    name\n    imageUrl\n    imageFileName\n    imageWidth\n    imageHeight\n    visibility\n  }\n}",
): (typeof documents)["query Maps($campaignId: ID!, $after: ID) {\n  maps(campaignId: $campaignId, after: $after) {\n    id\n    campaignId\n    name\n    imageUrl\n    imageFileName\n    imageWidth\n    imageHeight\n    visibility\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation MarkChatRead($campaignId: ID!, $cursor: String!) {\n  markChatRead(campaignId: $campaignId, cursor: $cursor)\n}",
): (typeof documents)["mutation MarkChatRead($campaignId: ID!, $cursor: String!) {\n  markChatRead(campaignId: $campaignId, cursor: $cursor)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query Markers($campaignId: ID!, $mapId: ID!, $after: ID) {\n  markers(campaignId: $campaignId, mapId: $mapId, after: $after) {\n    id\n    mapId\n    entityId\n    entity {\n      id\n      name\n      type\n      category\n      description\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    name\n    lat\n    lng\n    description\n    visibility\n  }\n}",
): (typeof documents)["query Markers($campaignId: ID!, $mapId: ID!, $after: ID) {\n  markers(campaignId: $campaignId, mapId: $mapId, after: $after) {\n    id\n    mapId\n    entityId\n    entity {\n      id\n      name\n      type\n      category\n      description\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    name\n    lat\n    lng\n    description\n    visibility\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query Me {\n  me {\n    id\n    email\n    campaignOsNumber\n    displayName\n    avatarUrl\n    role\n  }\n}",
): (typeof documents)["query Me {\n  me {\n    id\n    email\n    campaignOsNumber\n    displayName\n    avatarUrl\n    role\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation MoveEvent($eventId: ID!, $afterEventId: ID) {\n  moveEvent(eventId: $eventId, afterEventId: $afterEventId) {\n    id\n    sortOrder\n  }\n}",
): (typeof documents)["mutation MoveEvent($eventId: ID!, $afterEventId: ID) {\n  moveEvent(eventId: $eventId, afterEventId: $afterEventId) {\n    id\n    sortOrder\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation MoveNote($id: ID!, $parentNoteId: ID) {\n  moveNote(id: $id, parentNoteId: $parentNoteId) {\n    id\n    title\n    parentNoteId\n    hasHiddenParent\n  }\n}",
): (typeof documents)["mutation MoveNote($id: ID!, $parentNoteId: ID) {\n  moveNote(id: $id, parentNoteId: $parentNoteId) {\n    id\n    title\n    parentNoteId\n    hasHiddenParent\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation MutatePluginState($campaignId: ID!, $pluginId: ID!, $key: String!, $method: String!, $argsJson: String!) {\n  mutatePluginState(\n    campaignId: $campaignId\n    pluginId: $pluginId\n    key: $key\n    method: $method\n    argsJson: $argsJson\n  ) {\n    campaignId\n    pluginId\n    key\n    state\n  }\n}",
): (typeof documents)["mutation MutatePluginState($campaignId: ID!, $pluginId: ID!, $key: String!, $method: String!, $argsJson: String!) {\n  mutatePluginState(\n    campaignId: $campaignId\n    pluginId: $pluginId\n    key: $key\n    method: $method\n    argsJson: $argsJson\n  ) {\n    campaignId\n    pluginId\n    key\n    state\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query MyApiTokens {\n  myApiTokens {\n    truncated\n    tokens {\n      id\n      name\n      scope\n      campaignIds\n      expiresAt\n      isExpired\n      lastUsedAt\n      revokedAt\n      createdAt\n      clientId\n    }\n  }\n}",
): (typeof documents)["query MyApiTokens {\n  myApiTokens {\n    truncated\n    tokens {\n      id\n      name\n      scope\n      campaignIds\n      expiresAt\n      isExpired\n      lastUsedAt\n      revokedAt\n      createdAt\n      clientId\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query MyScenarios {\n  myScenarios {\n    id\n    name\n    description\n    disabledWindows\n    combatMode\n    combatTurnSeconds\n    systemId\n    kind\n    updatedAt\n    theme {\n      campaignId\n      presetKey\n      backgroundImage {\n        url\n      }\n    }\n    members {\n      userId\n      role\n    }\n  }\n}",
): (typeof documents)["query MyScenarios {\n  myScenarios {\n    id\n    name\n    description\n    disabledWindows\n    combatMode\n    combatTurnSeconds\n    systemId\n    kind\n    updatedAt\n    theme {\n      campaignId\n      presetKey\n      backgroundImage {\n        url\n      }\n    }\n    members {\n      userId\n      role\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query MySheetChangeRequest($entityId: ID!) {\n  mySheetChangeRequest(entityId: $entityId) {\n    id\n    status\n    proposedExtensionValues\n    createdAt\n    updatedAt\n  }\n}",
): (typeof documents)["query MySheetChangeRequest($entityId: ID!) {\n  mySheetChangeRequest(entityId: $entityId) {\n    id\n    status\n    proposedExtensionValues\n    createdAt\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query MySheetChangeRequestById($id: ID!) {\n  mySheetChangeRequestById(id: $id) {\n    id\n    status\n    reviewerUserId\n    reviewedAt\n  }\n}",
): (typeof documents)["query MySheetChangeRequestById($id: ID!) {\n  mySheetChangeRequestById(id: $id) {\n    id\n    status\n    reviewerUserId\n    reviewedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query MyWorkspaceState($campaignId: ID!) {\n  myWorkspaceState(campaignId: $campaignId) {\n    id\n    layout\n    recentEntityIds\n    theme\n    presets\n    preferences\n    updatedAt\n  }\n}",
): (typeof documents)["query MyWorkspaceState($campaignId: ID!) {\n  myWorkspaceState(campaignId: $campaignId) {\n    id\n    layout\n    recentEntityIds\n    theme\n    presets\n    preferences\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query Note($id: ID!, $afterChildren: ID, $afterBacklinks: ID) {\n  note(id: $id) {\n    id\n    campaignId\n    authorId\n    title\n    content\n    visibility\n    recipientIds\n    createdAt\n    updatedAt\n    linkedEntities {\n      id\n      name\n      type\n      category\n      description\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    linkedNotes {\n      id\n      title\n    }\n    children(after: $afterChildren) {\n      id\n      authorId\n      title\n      content\n      visibility\n    }\n    backlinks(after: $afterBacklinks) {\n      id\n      title\n    }\n    attachments {\n      id\n      url\n      fileName\n      mimeType\n      sizeBytes\n      createdAt\n    }\n  }\n}",
): (typeof documents)["query Note($id: ID!, $afterChildren: ID, $afterBacklinks: ID) {\n  note(id: $id) {\n    id\n    campaignId\n    authorId\n    title\n    content\n    visibility\n    recipientIds\n    createdAt\n    updatedAt\n    linkedEntities {\n      id\n      name\n      type\n      category\n      description\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    linkedNotes {\n      id\n      title\n    }\n    children(after: $afterChildren) {\n      id\n      authorId\n      title\n      content\n      visibility\n    }\n    backlinks(after: $afterBacklinks) {\n      id\n      title\n    }\n    attachments {\n      id\n      url\n      fileName\n      mimeType\n      sizeBytes\n      createdAt\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query Notes($campaignId: ID!, $after: ID) {\n  notes(campaignId: $campaignId, after: $after) {\n    id\n    authorId\n    title\n    parentNoteId\n    hasHiddenParent\n    visibility\n    recipientIds\n    createdAt\n    updatedAt\n  }\n}",
): (typeof documents)["query Notes($campaignId: ID!, $after: ID) {\n  notes(campaignId: $campaignId, after: $after) {\n    id\n    authorId\n    title\n    parentNoteId\n    hasHiddenParent\n    visibility\n    recipientIds\n    createdAt\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query OAuthConsentRequest($clientId: ID!, $redirectUri: String!) {\n  oauthConsentRequest(clientId: $clientId, redirectUri: $redirectUri) {\n    clientId\n    clientName\n    redirectHost\n  }\n}",
): (typeof documents)["query OAuthConsentRequest($clientId: ID!, $redirectUri: String!) {\n  oauthConsentRequest(clientId: $clientId, redirectUri: $redirectUri) {\n    clientId\n    clientName\n    redirectHost\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "subscription OnCampaignChatMessage($campaignId: ID!) {\n  campaignChatMessage(campaignId: $campaignId) {\n    id\n    authorUserId\n    author {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    body\n    visibility\n    inCharacter\n    recipients {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}",
): (typeof documents)["subscription OnCampaignChatMessage($campaignId: ID!) {\n  campaignChatMessage(campaignId: $campaignId) {\n    id\n    authorUserId\n    author {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    body\n    visibility\n    inCharacter\n    recipients {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "subscription OnCampaignChatMessageChanged($campaignId: ID!) {\n  campaignChatMessageChanged(campaignId: $campaignId) {\n    id\n    authorUserId\n    author {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    body\n    visibility\n    inCharacter\n    recipients {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}",
): (typeof documents)["subscription OnCampaignChatMessageChanged($campaignId: ID!) {\n  campaignChatMessageChanged(campaignId: $campaignId) {\n    id\n    authorUserId\n    author {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    body\n    visibility\n    inCharacter\n    recipients {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "subscription OnCampaignDataChanged($campaignId: ID!) {\n  campaignDataChanged(campaignId: $campaignId) {\n    resource\n    action\n    id\n    actorUserId\n  }\n}",
): (typeof documents)["subscription OnCampaignDataChanged($campaignId: ID!) {\n  campaignDataChanged(campaignId: $campaignId) {\n    resource\n    action\n    id\n    actorUserId\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "subscription OnCampaignDiceRolled($campaignId: ID!) {\n  campaignDiceRolled(campaignId: $campaignId) {\n    id\n    sessionId\n    session {\n      id\n      sessionNumber\n    }\n    rollerUserId\n    roller {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    entityId\n    entity {\n      id\n      name\n      type\n    }\n    label\n    kind\n    metadataJson\n    groups {\n      sides\n      count\n      sign\n      results\n    }\n    modifier\n    total\n    createdAt\n  }\n}",
): (typeof documents)["subscription OnCampaignDiceRolled($campaignId: ID!) {\n  campaignDiceRolled(campaignId: $campaignId) {\n    id\n    sessionId\n    session {\n      id\n      sessionNumber\n    }\n    rollerUserId\n    roller {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    entityId\n    entity {\n      id\n      name\n      type\n    }\n    label\n    kind\n    metadataJson\n    groups {\n      sides\n      count\n      sign\n      results\n    }\n    modifier\n    total\n    createdAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "subscription OnCampaignTimerChanged($campaignId: ID!) {\n  campaignTimerChanged(campaignId: $campaignId) {\n    kind\n    timerId\n    timer {\n      id\n      campaignId\n      label\n      mode\n      state\n      durationSeconds\n      elapsedSeconds\n      startedAt\n      roundNumber\n      visibleToPlayers\n      autoAdvanceTurn\n      serverNow\n    }\n  }\n}",
): (typeof documents)["subscription OnCampaignTimerChanged($campaignId: ID!) {\n  campaignTimerChanged(campaignId: $campaignId) {\n    kind\n    timerId\n    timer {\n      id\n      campaignId\n      label\n      mode\n      state\n      durationSeconds\n      elapsedSeconds\n      startedAt\n      roundNumber\n      visibleToPlayers\n      autoAdvanceTurn\n      serverNow\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "subscription OnEntityWindowForceOpened($campaignId: ID!) {\n  entityWindowForceOpened(campaignId: $campaignId) {\n    id\n    campaignId\n    type\n    category\n    name\n    description\n    image\n    color\n    visibility\n    hiddenFromGraph\n  }\n}",
): (typeof documents)["subscription OnEntityWindowForceOpened($campaignId: ID!) {\n  entityWindowForceOpened(campaignId: $campaignId) {\n    id\n    campaignId\n    type\n    category\n    name\n    description\n    image\n    color\n    visibility\n    hiddenFromGraph\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "subscription OnEventWindowForceOpened($campaignId: ID!) {\n  eventWindowForceOpened(campaignId: $campaignId) {\n    id\n    title\n  }\n}",
): (typeof documents)["subscription OnEventWindowForceOpened($campaignId: ID!) {\n  eventWindowForceOpened(campaignId: $campaignId) {\n    id\n    title\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "subscription OnForceSyncViewport($campaignId: ID!) {\n  forceSyncViewport(campaignId: $campaignId) {\n    campaignId\n    mapId\n    center {\n      lat\n      lng\n    }\n    zoom\n    broadcasterId\n  }\n}",
): (typeof documents)["subscription OnForceSyncViewport($campaignId: ID!) {\n  forceSyncViewport(campaignId: $campaignId) {\n    campaignId\n    mapId\n    center {\n      lat\n      lng\n    }\n    zoom\n    broadcasterId\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "subscription OnImageWindowForceOpened($campaignId: ID!) {\n  imageWindowForceOpened(campaignId: $campaignId) {\n    id\n    url\n    caption\n  }\n}",
): (typeof documents)["subscription OnImageWindowForceOpened($campaignId: ID!) {\n  imageWindowForceOpened(campaignId: $campaignId) {\n    id\n    url\n    caption\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "subscription OnPluginStateChanged($campaignId: ID!, $pluginId: ID!, $key: String!) {\n  pluginStateChanged(campaignId: $campaignId, pluginId: $pluginId, key: $key) {\n    campaignId\n    pluginId\n    key\n    state\n  }\n}",
): (typeof documents)["subscription OnPluginStateChanged($campaignId: ID!, $pluginId: ID!, $key: String!) {\n  pluginStateChanged(campaignId: $campaignId, pluginId: $pluginId, key: $key) {\n    campaignId\n    pluginId\n    key\n    state\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "subscription OnSoundscapeChanged($campaignId: ID!) {\n  soundscapeChanged(campaignId: $campaignId) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}",
): (typeof documents)["subscription OnSoundscapeChanged($campaignId: ID!) {\n  soundscapeChanged(campaignId: $campaignId) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation PauseCampaignTimer($id: ID!) {\n  pauseCampaignTimer(id: $id) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}",
): (typeof documents)["mutation PauseCampaignTimer($id: ID!) {\n  pauseCampaignTimer(id: $id) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation PauseSession($id: ID!) {\n  pauseSession(id: $id) {\n    id\n    status\n  }\n}",
): (typeof documents)["mutation PauseSession($id: ID!) {\n  pauseSession(id: $id) {\n    id\n    status\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation PauseSoundscapeChannel($id: ID!) {\n  pauseSoundscapeChannel(id: $id) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}",
): (typeof documents)["mutation PauseSoundscapeChannel($id: ID!) {\n  pauseSoundscapeChannel(id: $id) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation PlaySoundscapeChannel($id: ID!) {\n  playSoundscapeChannel(id: $id) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}",
): (typeof documents)["mutation PlaySoundscapeChannel($id: ID!) {\n  playSoundscapeChannel(id: $id) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query PluginState($campaignId: ID!, $pluginId: ID!, $key: String!) {\n  pluginState(campaignId: $campaignId, pluginId: $pluginId, key: $key) {\n    campaignId\n    pluginId\n    key\n    state\n  }\n}",
): (typeof documents)["query PluginState($campaignId: ID!, $pluginId: ID!, $key: String!) {\n  pluginState(campaignId: $campaignId, pluginId: $pluginId, key: $key) {\n    campaignId\n    pluginId\n    key\n    state\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation PromoteToSysAdmin($userId: ID!) {\n  promoteToSysAdmin(userId: $userId) {\n    id\n    role\n  }\n}",
): (typeof documents)["mutation PromoteToSysAdmin($userId: ID!) {\n  promoteToSysAdmin(userId: $userId) {\n    id\n    role\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation Register($input: RegisterUserInput!) {\n  registerUser(input: $input) {\n    user {\n      id\n      email\n      displayName\n      role\n    }\n  }\n}",
): (typeof documents)["mutation Register($input: RegisterUserInput!) {\n  registerUser(input: $input) {\n    user {\n      id\n      email\n      displayName\n      role\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RegressCounter($id: ID!) {\n  regressCounter(id: $id) {\n    id\n    filled\n    isComplete\n    visibleToPlayers\n    currentStepDescription\n  }\n}",
): (typeof documents)["mutation RegressCounter($id: ID!) {\n  regressCounter(id: $id) {\n    id\n    filled\n    isComplete\n    visibleToPlayers\n    currentStepDescription\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RejectSheetChangeRequest($id: ID!, $expectedUpdatedAt: String) {\n  rejectSheetChangeRequest(id: $id, expectedUpdatedAt: $expectedUpdatedAt) {\n    id\n    status\n    reviewedAt\n  }\n}",
): (typeof documents)["mutation RejectSheetChangeRequest($id: ID!, $expectedUpdatedAt: String) {\n  rejectSheetChangeRequest(id: $id, expectedUpdatedAt: $expectedUpdatedAt) {\n    id\n    status\n    reviewedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query Relationships($campaignId: ID!, $after: ID) {\n  relationships(campaignId: $campaignId, after: $after) {\n    id\n    sourceEntityId\n    targetEntityId\n    concealedEndpoint\n    type\n    description\n    visibility\n    recipientIds\n  }\n}\n\nquery EntityRelationships($campaignId: ID!, $entityId: ID!, $after: ID) {\n  relationships(campaignId: $campaignId, entityId: $entityId, after: $after) {\n    id\n    sourceEntityId\n    targetEntityId\n    sourceEntity {\n      id\n      name\n      description\n      type\n      category\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    targetEntity {\n      id\n      name\n      description\n      type\n      category\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    concealedEndpoint\n    type\n    description\n    visibility\n    recipientIds\n  }\n}",
): (typeof documents)["query Relationships($campaignId: ID!, $after: ID) {\n  relationships(campaignId: $campaignId, after: $after) {\n    id\n    sourceEntityId\n    targetEntityId\n    concealedEndpoint\n    type\n    description\n    visibility\n    recipientIds\n  }\n}\n\nquery EntityRelationships($campaignId: ID!, $entityId: ID!, $after: ID) {\n  relationships(campaignId: $campaignId, entityId: $entityId, after: $after) {\n    id\n    sourceEntityId\n    targetEntityId\n    sourceEntity {\n      id\n      name\n      description\n      type\n      category\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    targetEntity {\n      id\n      name\n      description\n      type\n      category\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    concealedEndpoint\n    type\n    description\n    visibility\n    recipientIds\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RemoveAvatar {\n  removeAvatar {\n    id\n    avatarUrl\n  }\n}",
): (typeof documents)["mutation RemoveAvatar {\n  removeAvatar {\n    id\n    avatarUrl\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RemoveCampaignMember($campaignId: ID!, $userId: ID!) {\n  removeCampaignMember(campaignId: $campaignId, userId: $userId)\n}",
): (typeof documents)["mutation RemoveCampaignMember($campaignId: ID!, $userId: ID!) {\n  removeCampaignMember(campaignId: $campaignId, userId: $userId)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RemoveEventImage($eventId: ID!) {\n  removeEventImage(eventId: $eventId) {\n    id\n    image\n  }\n}",
): (typeof documents)["mutation RemoveEventImage($eventId: ID!) {\n  removeEventImage(eventId: $eventId) {\n    id\n    image\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RemoveMapImage($mapId: ID!) {\n  removeMapImage(mapId: $mapId) {\n    id\n    imageUrl\n  }\n}",
): (typeof documents)["mutation RemoveMapImage($mapId: ID!) {\n  removeMapImage(mapId: $mapId) {\n    id\n    imageUrl\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RemoveSoundscapeChannel($id: ID!) {\n  removeSoundscapeChannel(id: $id) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}",
): (typeof documents)["mutation RemoveSoundscapeChannel($id: ID!) {\n  removeSoundscapeChannel(id: $id) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RemoveTagFromEntity($entityId: ID!, $tagId: ID!) {\n  removeTagFromEntity(entityId: $entityId, tagId: $tagId) {\n    id\n    tags {\n      id\n      name\n    }\n  }\n}",
): (typeof documents)["mutation RemoveTagFromEntity($entityId: ID!, $tagId: ID!) {\n  removeTagFromEntity(entityId: $entityId, tagId: $tagId) {\n    id\n    tags {\n      id\n      name\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RenameAudioTrack($id: ID!, $name: String!) {\n  renameAudioTrack(id: $id, name: $name) {\n    id\n    name\n  }\n}",
): (typeof documents)["mutation RenameAudioTrack($id: ID!, $name: String!) {\n  renameAudioTrack(id: $id, name: $name) {\n    id\n    name\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RenameMap($id: ID!, $name: String!) {\n  renameMap(id: $id, name: $name) {\n    id\n    name\n  }\n}",
): (typeof documents)["mutation RenameMap($id: ID!, $name: String!) {\n  renameMap(id: $id, name: $name) {\n    id\n    name\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RequestEmailChange($newEmail: String!, $currentPassword: String!) {\n  requestEmailChange(newEmail: $newEmail, currentPassword: $currentPassword)\n}",
): (typeof documents)["mutation RequestEmailChange($newEmail: String!, $currentPassword: String!) {\n  requestEmailChange(newEmail: $newEmail, currentPassword: $currentPassword)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RequestPasswordReset($email: String!) {\n  requestPasswordReset(email: $email)\n}",
): (typeof documents)["mutation RequestPasswordReset($email: String!) {\n  requestPasswordReset(email: $email)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation ResetCampaignTimer($id: ID!) {\n  resetCampaignTimer(id: $id) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}",
): (typeof documents)["mutation ResetCampaignTimer($id: ID!) {\n  resetCampaignTimer(id: $id) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation ResetPassword($token: String!, $newPassword: String!) {\n  resetPassword(token: $token, newPassword: $newPassword)\n}",
): (typeof documents)["mutation ResetPassword($token: String!, $newPassword: String!) {\n  resetPassword(token: $token, newPassword: $newPassword)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RevokeAdminInvite($inviteId: ID!) {\n  revokeAdminInvite(inviteId: $inviteId)\n}",
): (typeof documents)["mutation RevokeAdminInvite($inviteId: ID!) {\n  revokeAdminInvite(inviteId: $inviteId)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RevokeAllApiTokens {\n  revokeAllApiTokens\n}",
): (typeof documents)["mutation RevokeAllApiTokens {\n  revokeAllApiTokens\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RevokeApiToken($id: ID!) {\n  revokeApiToken(id: $id)\n}",
): (typeof documents)["mutation RevokeApiToken($id: ID!) {\n  revokeApiToken(id: $id)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RevokeApiTokensForClient($clientId: ID!) {\n  revokeApiTokensForClient(clientId: $clientId)\n}",
): (typeof documents)["mutation RevokeApiTokensForClient($clientId: ID!) {\n  revokeApiTokensForClient(clientId: $clientId)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RevokeCampaignInvite($campaignId: ID!, $inviteId: ID!) {\n  revokeCampaignInvite(campaignId: $campaignId, inviteId: $inviteId)\n}",
): (typeof documents)["mutation RevokeCampaignInvite($campaignId: ID!, $inviteId: ID!) {\n  revokeCampaignInvite(campaignId: $campaignId, inviteId: $inviteId)\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation RollDice($input: RollDiceInput!) {\n  rollDice(input: $input) {\n    id\n    campaignId\n    sessionId\n    rollerUserId\n    entityId\n    label\n    kind\n    metadataJson\n    groups {\n      sides\n      count\n      sign\n      results\n    }\n    modifier\n    total\n    createdAt\n  }\n}",
): (typeof documents)["mutation RollDice($input: RollDiceInput!) {\n  rollDice(input: $input) {\n    id\n    campaignId\n    sessionId\n    rollerUserId\n    entityId\n    label\n    kind\n    metadataJson\n    groups {\n      sides\n      count\n      sign\n      results\n    }\n    modifier\n    total\n    createdAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation SaveWorkspaceState($input: SaveWorkspaceStateInput!) {\n  saveWorkspaceState(input: $input) {\n    id\n    updatedAt\n  }\n}",
): (typeof documents)["mutation SaveWorkspaceState($input: SaveWorkspaceStateInput!) {\n  saveWorkspaceState(input: $input) {\n    id\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query SearchCampaign($campaignId: ID!, $query: String!, $types: [SearchResultType!], $limit: Int) {\n  searchCampaign(\n    campaignId: $campaignId\n    query: $query\n    types: $types\n    limit: $limit\n  ) {\n    query\n    totalCount\n    groups {\n      type\n      hasMore\n      hits {\n        id\n        type\n        title\n        subtitle\n        rank\n        updatedAt\n        author {\n          userId\n          user {\n            id\n            displayName\n          }\n        }\n        snippet {\n          text\n          matched\n        }\n      }\n    }\n  }\n}",
): (typeof documents)["query SearchCampaign($campaignId: ID!, $query: String!, $types: [SearchResultType!], $limit: Int) {\n  searchCampaign(\n    campaignId: $campaignId\n    query: $query\n    types: $types\n    limit: $limit\n  ) {\n    query\n    totalCount\n    groups {\n      type\n      hasMore\n      hits {\n        id\n        type\n        title\n        subtitle\n        rank\n        updatedAt\n        author {\n          userId\n          user {\n            id\n            displayName\n          }\n        }\n        snippet {\n          text\n          matched\n        }\n      }\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation SeekSoundscapeChannel($id: ID!, $positionSeconds: Float!) {\n  seekSoundscapeChannel(id: $id, positionSeconds: $positionSeconds) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}",
): (typeof documents)["mutation SeekSoundscapeChannel($id: ID!, $positionSeconds: Float!) {\n  seekSoundscapeChannel(id: $id, positionSeconds: $positionSeconds) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation SendChatMessage($input: SendChatMessageInput!) {\n  sendChatMessage(input: $input) {\n    id\n    authorUserId\n    body\n    visibility\n    inCharacter\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}",
): (typeof documents)["mutation SendChatMessage($input: SendChatMessageInput!) {\n  sendChatMessage(input: $input) {\n    id\n    authorUserId\n    body\n    visibility\n    inCharacter\n    createdAt\n    editedAt\n    deletedAt\n    cursor\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query Sessions($campaignId: ID!) {\n  sessions(campaignId: $campaignId) {\n    id\n    sessionNumber\n    date\n    summary\n    status\n    visibility\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}",
): (typeof documents)["query Sessions($campaignId: ID!) {\n  sessions(campaignId: $campaignId) {\n    id\n    sessionNumber\n    date\n    summary\n    status\n    visibility\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation SetCampaignThemePreset($campaignId: ID!, $presetKey: String!) {\n  setCampaignThemePreset(campaignId: $campaignId, presetKey: $presetKey) {\n    campaignId\n    presetKey\n    timerSoundKey\n    updatedAt\n  }\n}",
): (typeof documents)["mutation SetCampaignThemePreset($campaignId: ID!, $presetKey: String!) {\n  setCampaignThemePreset(campaignId: $campaignId, presetKey: $presetKey) {\n    campaignId\n    presetKey\n    timerSoundKey\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation SetCampaignTimerSoundStyle($campaignId: ID!, $timerSoundKey: String!) {\n  setCampaignTimerSoundStyle(\n    campaignId: $campaignId\n    timerSoundKey: $timerSoundKey\n  ) {\n    campaignId\n    presetKey\n    timerSoundKey\n    updatedAt\n  }\n}",
): (typeof documents)["mutation SetCampaignTimerSoundStyle($campaignId: ID!, $timerSoundKey: String!) {\n  setCampaignTimerSoundStyle(\n    campaignId: $campaignId\n    timerSoundKey: $timerSoundKey\n  ) {\n    campaignId\n    presetKey\n    timerSoundKey\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation SetCounterProgress($id: ID!, $filled: Int!) {\n  setCounterProgress(id: $id, filled: $filled) {\n    id\n    filled\n    isComplete\n    visibleToPlayers\n    currentStepDescription\n  }\n}",
): (typeof documents)["mutation SetCounterProgress($id: ID!, $filled: Int!) {\n  setCounterProgress(id: $id, filled: $filled) {\n    id\n    filled\n    isComplete\n    visibleToPlayers\n    currentStepDescription\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation SetMapVisibility($id: ID!, $visibility: MapVisibility!) {\n  setMapVisibility(id: $id, visibility: $visibility) {\n    id\n    visibility\n  }\n}",
): (typeof documents)["mutation SetMapVisibility($id: ID!, $visibility: MapVisibility!) {\n  setMapVisibility(id: $id, visibility: $visibility) {\n    id\n    visibility\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation SetSessionVisibility($id: ID!, $visibility: SessionVisibility!) {\n  setSessionVisibility(id: $id, visibility: $visibility) {\n    id\n    visibility\n  }\n}",
): (typeof documents)["mutation SetSessionVisibility($id: ID!, $visibility: SessionVisibility!) {\n  setSessionVisibility(id: $id, visibility: $visibility) {\n    id\n    visibility\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query SheetChangeRequests($campaignId: ID!, $status: SheetChangeRequestStatus) {\n  sheetChangeRequests(campaignId: $campaignId, status: $status) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      extensionValues\n      updatedAt\n    }\n    requesterUserId\n    requesterMember {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    proposedExtensionValues\n    status\n    createdAt\n    updatedAt\n  }\n}",
): (typeof documents)["query SheetChangeRequests($campaignId: ID!, $status: SheetChangeRequestStatus) {\n  sheetChangeRequests(campaignId: $campaignId, status: $status) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      extensionValues\n      updatedAt\n    }\n    requesterUserId\n    requesterMember {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n    proposedExtensionValues\n    status\n    createdAt\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation StartCampaignTimer($id: ID!) {\n  startCampaignTimer(id: $id) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}",
): (typeof documents)["mutation StartCampaignTimer($id: ID!) {\n  startCampaignTimer(id: $id) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation StartSession($id: ID!) {\n  startSession(id: $id) {\n    id\n    status\n  }\n}",
): (typeof documents)["mutation StartSession($id: ID!) {\n  startSession(id: $id) {\n    id\n    status\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation SubmitSheetChangeRequest($input: SubmitSheetChangeRequestInput!) {\n  submitSheetChangeRequest(input: $input) {\n    id\n    status\n    proposedExtensionValues\n    createdAt\n    updatedAt\n  }\n}",
): (typeof documents)["mutation SubmitSheetChangeRequest($input: SubmitSheetChangeRequestInput!) {\n  submitSheetChangeRequest(input: $input) {\n    id\n    status\n    proposedExtensionValues\n    createdAt\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query Territories($campaignId: ID!, $mapId: ID!, $after: ID) {\n  territories(campaignId: $campaignId, mapId: $mapId, after: $after) {\n    id\n    mapId\n    entityId\n    entity {\n      id\n      name\n      type\n      category\n      description\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    name\n    type\n    geometry\n    description\n    visibility\n  }\n}",
): (typeof documents)["query Territories($campaignId: ID!, $mapId: ID!, $after: ID) {\n  territories(campaignId: $campaignId, mapId: $mapId, after: $after) {\n    id\n    mapId\n    entityId\n    entity {\n      id\n      name\n      type\n      category\n      description\n      image\n      color\n      visibility\n      hiddenFromGraph\n    }\n    name\n    type\n    geometry\n    description\n    visibility\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation TransferCampaignOwnership($campaignId: ID!, $userId: ID!) {\n  transferCampaignOwnership(campaignId: $campaignId, userId: $userId) {\n    userId\n    role\n  }\n}",
): (typeof documents)["mutation TransferCampaignOwnership($campaignId: ID!, $userId: ID!) {\n  transferCampaignOwnership(campaignId: $campaignId, userId: $userId) {\n    userId\n    role\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UnbanUser($userId: ID!) {\n  unbanUser(userId: $userId) {\n    id\n    isBanned\n  }\n}",
): (typeof documents)["mutation UnbanUser($userId: ID!) {\n  unbanUser(userId: $userId) {\n    id\n    isBanned\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query UnreadChatCount($campaignId: ID!) {\n  unreadChatCount(campaignId: $campaignId) {\n    count\n    capped\n    countedThrough\n  }\n}",
): (typeof documents)["query UnreadChatCount($campaignId: ID!) {\n  unreadChatCount(campaignId: $campaignId) {\n    count\n    capped\n    countedThrough\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UpdateCampaign($input: UpdateCampaignInput!) {\n  updateCampaign(input: $input) {\n    id\n    name\n    description\n    archivedAt\n    disabledWindows\n    combatMode\n    combatTurnSeconds\n    requireSheetApproval\n    systemId\n  }\n}",
): (typeof documents)["mutation UpdateCampaign($input: UpdateCampaignInput!) {\n  updateCampaign(input: $input) {\n    id\n    name\n    description\n    archivedAt\n    disabledWindows\n    combatMode\n    combatTurnSeconds\n    requireSheetApproval\n    systemId\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UpdateCampaignMemberRole($input: UpdateCampaignMemberRoleInput!) {\n  updateCampaignMemberRole(input: $input) {\n    userId\n    role\n  }\n}",
): (typeof documents)["mutation UpdateCampaignMemberRole($input: UpdateCampaignMemberRoleInput!) {\n  updateCampaignMemberRole(input: $input) {\n    userId\n    role\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UpdateCampaignTimer($input: UpdateCampaignTimerInput!) {\n  updateCampaignTimer(input: $input) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}",
): (typeof documents)["mutation UpdateCampaignTimer($input: UpdateCampaignTimerInput!) {\n  updateCampaignTimer(input: $input) {\n    id\n    campaignId\n    label\n    mode\n    state\n    durationSeconds\n    elapsedSeconds\n    startedAt\n    roundNumber\n    visibleToPlayers\n    autoAdvanceTurn\n    serverNow\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UpdateCounter($input: UpdateCounterInput!) {\n  updateCounter(input: $input) {\n    id\n    name\n    description\n    stepCount\n    filled\n    visibleToPlayers\n    steps {\n      index\n      description\n    }\n  }\n}",
): (typeof documents)["mutation UpdateCounter($input: UpdateCounterInput!) {\n  updateCounter(input: $input) {\n    id\n    name\n    description\n    stepCount\n    filled\n    visibleToPlayers\n    steps {\n      index\n      description\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UpdateEntity($input: UpdateEntityInput!) {\n  updateEntity(input: $input) {\n    id\n    name\n    type\n    category\n    description\n    image\n    color\n    extensionValues\n    canViewSheet\n    sheetPublic\n    visibility\n    isPlayerCharacter\n    ownerUserId\n    hiddenFromGraph\n    updatedAt\n  }\n}",
): (typeof documents)["mutation UpdateEntity($input: UpdateEntityInput!) {\n  updateEntity(input: $input) {\n    id\n    name\n    type\n    category\n    description\n    image\n    color\n    extensionValues\n    canViewSheet\n    sheetPublic\n    visibility\n    isPlayerCharacter\n    ownerUserId\n    hiddenFromGraph\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UpdateEvent($input: UpdateEventInput!) {\n  updateEvent(input: $input) {\n    id\n    campaignId\n    title\n    description\n    occurredAt\n    visibility\n    sortOrder\n    sessionId\n    session {\n      id\n      sessionNumber\n    }\n    participants {\n      id\n      name\n    }\n    createdAt\n    updatedAt\n  }\n}",
): (typeof documents)["mutation UpdateEvent($input: UpdateEventInput!) {\n  updateEvent(input: $input) {\n    id\n    campaignId\n    title\n    description\n    occurredAt\n    visibility\n    sortOrder\n    sessionId\n    session {\n      id\n      sessionNumber\n    }\n    participants {\n      id\n      name\n    }\n    createdAt\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UpdateMarker($input: UpdateMarkerInput!) {\n  updateMarker(input: $input) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      description\n      visibility\n    }\n    name\n    lat\n    lng\n    description\n    visibility\n  }\n}",
): (typeof documents)["mutation UpdateMarker($input: UpdateMarkerInput!) {\n  updateMarker(input: $input) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      description\n      visibility\n    }\n    name\n    lat\n    lng\n    description\n    visibility\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UpdateNote($input: UpdateNoteInput!) {\n  updateNote(input: $input) {\n    id\n    campaignId\n    authorId\n    title\n    content\n    visibility\n    recipientIds\n    createdAt\n    updatedAt\n  }\n}",
): (typeof documents)["mutation UpdateNote($input: UpdateNoteInput!) {\n  updateNote(input: $input) {\n    id\n    campaignId\n    authorId\n    title\n    content\n    visibility\n    recipientIds\n    createdAt\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UpdateProfile($input: UpdateProfileInput!) {\n  updateProfile(input: $input) {\n    id\n    displayName\n    avatarUrl\n  }\n}",
): (typeof documents)["mutation UpdateProfile($input: UpdateProfileInput!) {\n  updateProfile(input: $input) {\n    id\n    displayName\n    avatarUrl\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UpdateRelationship($input: UpdateRelationshipInput!) {\n  updateRelationship(input: $input) {\n    id\n    sourceEntityId\n    targetEntityId\n    type\n    description\n    visibility\n    recipientIds\n  }\n}",
): (typeof documents)["mutation UpdateRelationship($input: UpdateRelationshipInput!) {\n  updateRelationship(input: $input) {\n    id\n    sourceEntityId\n    targetEntityId\n    type\n    description\n    visibility\n    recipientIds\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UpdateSession($input: UpdateSessionInput!) {\n  updateSession(input: $input) {\n    id\n    sessionNumber\n    date\n    summary\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}",
): (typeof documents)["mutation UpdateSession($input: UpdateSessionInput!) {\n  updateSession(input: $input) {\n    id\n    sessionNumber\n    date\n    summary\n    attendees {\n      userId\n      user {\n        id\n        displayName\n      }\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UpdateSoundscapeChannel($input: UpdateSoundscapeChannelInput!) {\n  updateSoundscapeChannel(input: $input) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}",
): (typeof documents)["mutation UpdateSoundscapeChannel($input: UpdateSoundscapeChannelInput!) {\n  updateSoundscapeChannel(input: $input) {\n    campaignId\n    serverNow\n    maxChannels\n    channels {\n      id\n      source\n      trackId\n      videoId\n      label\n      trackUrl\n      mixVolume\n      loop\n      state\n      offsetSeconds\n      startedAt\n      durationSeconds\n    }\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UpdateTerritory($input: UpdateTerritoryInput!) {\n  updateTerritory(input: $input) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      description\n      visibility\n    }\n    name\n    type\n    geometry\n    description\n    visibility\n  }\n}",
): (typeof documents)["mutation UpdateTerritory($input: UpdateTerritoryInput!) {\n  updateTerritory(input: $input) {\n    id\n    entityId\n    entity {\n      id\n      name\n      type\n      description\n      visibility\n    }\n    name\n    type\n    geometry\n    description\n    visibility\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UploadAudioTrack($campaignId: ID!, $file: Upload!, $durationSeconds: Float!, $name: String) {\n  uploadAudioTrack(\n    campaignId: $campaignId\n    file: $file\n    durationSeconds: $durationSeconds\n    name: $name\n  ) {\n    id\n    name\n    durationSeconds\n  }\n}",
): (typeof documents)["mutation UploadAudioTrack($campaignId: ID!, $file: Upload!, $durationSeconds: Float!, $name: String) {\n  uploadAudioTrack(\n    campaignId: $campaignId\n    file: $file\n    durationSeconds: $durationSeconds\n    name: $name\n  ) {\n    id\n    name\n    durationSeconds\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UploadAvatar($file: Upload!) {\n  uploadAvatar(file: $file) {\n    id\n    avatarUrl\n  }\n}",
): (typeof documents)["mutation UploadAvatar($file: Upload!) {\n  uploadAvatar(file: $file) {\n    id\n    avatarUrl\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UploadCampaignBackgroundImage($campaignId: ID!, $file: Upload!) {\n  uploadCampaignBackgroundImage(campaignId: $campaignId, file: $file) {\n    campaignId\n    presetKey\n    timerSoundKey\n    backgroundImage {\n      url\n      fileName\n      width\n      height\n    }\n    updatedAt\n  }\n}",
): (typeof documents)["mutation UploadCampaignBackgroundImage($campaignId: ID!, $file: Upload!) {\n  uploadCampaignBackgroundImage(campaignId: $campaignId, file: $file) {\n    campaignId\n    presetKey\n    timerSoundKey\n    backgroundImage {\n      url\n      fileName\n      width\n      height\n    }\n    updatedAt\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UploadEntityImage($entityId: ID!, $file: Upload!) {\n  uploadEntityImage(entityId: $entityId, file: $file) {\n    id\n    image\n  }\n}",
): (typeof documents)["mutation UploadEntityImage($entityId: ID!, $file: Upload!) {\n  uploadEntityImage(entityId: $entityId, file: $file) {\n    id\n    image\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UploadEventImage($eventId: ID!, $file: Upload!) {\n  uploadEventImage(eventId: $eventId, file: $file) {\n    id\n    image\n  }\n}",
): (typeof documents)["mutation UploadEventImage($eventId: ID!, $file: Upload!) {\n  uploadEventImage(eventId: $eventId, file: $file) {\n    id\n    image\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UploadMapImage($mapId: ID!, $file: Upload!) {\n  uploadMapImage(mapId: $mapId, file: $file) {\n    id\n    imageUrl\n    imageFileName\n    imageWidth\n    imageHeight\n  }\n}",
): (typeof documents)["mutation UploadMapImage($mapId: ID!, $file: Upload!) {\n  uploadMapImage(mapId: $mapId, file: $file) {\n    id\n    imageUrl\n    imageFileName\n    imageWidth\n    imageHeight\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "mutation UploadNoteAttachment($noteId: ID!, $file: Upload!) {\n  uploadNoteAttachment(noteId: $noteId, file: $file) {\n    id\n    fileName\n    mimeType\n    sizeBytes\n    url\n  }\n}",
): (typeof documents)["mutation UploadNoteAttachment($noteId: ID!, $file: Upload!) {\n  uploadNoteAttachment(noteId: $noteId, file: $file) {\n    id\n    fileName\n    mimeType\n    sizeBytes\n    url\n  }\n}"];
/**
 * The graphql function is used to parse GraphQL queries into a document that can be used by GraphQL clients.
 */
export function graphql(
  source: "query UserByCampaignOsNumber($campaignId: ID!, $campaignOsNumber: String!) {\n  userByCampaignOsNumber(\n    campaignId: $campaignId\n    campaignOsNumber: $campaignOsNumber\n  ) {\n    id\n    displayName\n    avatarUrl\n  }\n}",
): (typeof documents)["query UserByCampaignOsNumber($campaignId: ID!, $campaignOsNumber: String!) {\n  userByCampaignOsNumber(\n    campaignId: $campaignId\n    campaignOsNumber: $campaignOsNumber\n  ) {\n    id\n    displayName\n    avatarUrl\n  }\n}"];

export function graphql(source: string) {
  return (documents as any)[source] ?? {};
}

export type DocumentType<TDocumentNode extends DocumentNode<any, any>> =
  TDocumentNode extends DocumentNode<infer TType, any> ? TType : never;
