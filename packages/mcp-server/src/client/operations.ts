/**
 * Every GraphQL document this server sends.
 *
 * Hand-authored rather than schema-derived at runtime: introspection is
 * disabled in production (NoSchemaIntrospectionCustomRule in
 * apps/api/src/graphql/server.ts), so there is nothing to discover from
 * against a real deployment.
 *
 * Two server-side limits shape what these may ask for — MAX_QUERY_DEPTH (12)
 * and MAX_QUERY_COST (500 selected fields, aliases counted). The composite
 * reads below are the ones that could plausibly approach either, and
 * operations.test.ts measures them rather than trusting a reading of the
 * schema.
 */

/**
 * `campaigns` returns live CAMPAIGN workspaces only; scenario workspaces
 * (Storyteller prep) come from `myScenarios`. Both are asked for in one round
 * trip and merged by the caller.
 */
export const LIST_CAMPAIGNS = /* GraphQL */ `
  query McpListCampaigns {
    campaigns {
      id
      name
      description
      systemId
      kind
      lastSessionAt
    }
    myScenarios {
      id
      name
      description
      systemId
      kind
      lastSessionAt
    }
  }
`;

export const GET_CAMPAIGN_OVERVIEW = /* GraphQL */ `
  query McpCampaignOverview($campaignId: ID!) {
    campaign(id: $campaignId) {
      id
      name
      description
      systemId
      kind
      combatMode
      lastSessionAt
      members {
        userId
        role
        user {
          displayName
        }
      }
    }
    sessions(campaignId: $campaignId) {
      id
      sessionNumber
      date
      status
      visibility
    }
    campaignTags(campaignId: $campaignId) {
      id
      name
    }
  }
`;

/**
 * One page of the campaign's entities, light fields only, for the overview
 * and the whats-changed-since digest. Kept out of those composite documents
 * because `entities` is keyset-paginated and has to be walked page by page
 * (requestAllPages) — something a document carrying other fields alongside
 * cannot do without re-sending them every page.
 */
export const LIST_ENTITY_DIGEST = /* GraphQL */ `
  query McpListEntityDigest($campaignId: ID!, $first: Int, $after: ID) {
    entities(campaignId: $campaignId, first: $first, after: $after) {
      id
      name
      type
      category
      isPlayerCharacter
      visibility
      updatedAt
      pageCursor
    }
  }
`;

export const CAMPAIGN_SYSTEM = /* GraphQL */ `
  query McpCampaignSystem($campaignId: ID!) {
    campaignSystem(campaignId: $campaignId) {
      systemId
      name
      version
      description
      entityTypes {
        entityType
        category
        fields {
          key
          label
          type
          required
          options
          min
          max
          maxLength
          createOnly
        }
      }
      relationshipTypes {
        type
        label
        description
        inverseOf
      }
    }
  }
`;

export const SEARCH_ENTITIES = /* GraphQL */ `
  query McpSearchEntities(
    $campaignId: ID!
    $filter: EntityFilter
    $first: Int
    $after: ID
  ) {
    entities(
      campaignId: $campaignId
      filter: $filter
      first: $first
      after: $after
    ) {
      id
      name
      type
      category
      description
      isPlayerCharacter
      visibility
      image
      tags {
        id
        name
      }
      pageCursor
    }
  }
`;

/**
 * Campaign-wide full text (KAN-280), across all five searchable content types
 * at once.
 *
 * Unlike SEARCH_ENTITIES and the note listing above, the filtering happens in
 * Postgres — so this is the one search here that reaches a note body, a
 * timeline event or something said in chat, and the one that cannot be
 * truncated before the query is applied.
 *
 * Snippets come back as {text, matched} segments; this surface flattens them
 * to a string, since a model reading the result has no use for the markup.
 */
export const SEARCH_CAMPAIGN = /* GraphQL */ `
  query McpSearchCampaign(
    $campaignId: ID!
    $query: String!
    $types: [SearchResultType!]
    $limit: Int
  ) {
    searchCampaign(
      campaignId: $campaignId
      query: $query
      types: $types
      limit: $limit
    ) {
      totalCount
      groups {
        type
        hasMore
        hits {
          id
          type
          title
          subtitle
          visibility
          updatedAt
          author {
            user {
              displayName
            }
          }
          snippet {
            text
          }
        }
      }
    }
  }
`;

export const GET_ENTITY = /* GraphQL */ `
  query McpGetEntity($id: ID!) {
    entity(id: $id) {
      id
      campaignId
      name
      type
      category
      description
      visibility
      isPlayerCharacter
      ownerUserId
      image
      # canViewSheet false means extensionValues came back redacted as {} —
      # hidden, not empty. sheetPublic says whether a non-character sheet is
      # shown to the whole campaign.
      canViewSheet
      sheetPublic
      extensionValues
      tags {
        id
        name
      }
      # Notes that point at this entity through a [[wiki link]]. Filtered by
      # the same visibility rules a note query gets (noteLinks/graphql/
      # resolvers/Entity.ts calls filterViewableNotes), so this cannot widen
      # what the token already sees — it only saves the model a search.
      backlinks {
        id
        title
        visibility
      }
    }
  }
`;

export const LIST_RELATIONSHIPS = /* GraphQL */ `
  query McpListRelationships(
    $campaignId: ID!
    $entityId: ID
    $first: Int
    $after: ID
  ) {
    relationships(
      campaignId: $campaignId
      entityId: $entityId
      first: $first
      after: $after
    ) {
      id
      # Lookup-free paging cursor (see requestAllPages); stripped from output.
      pageCursor
      type
      description
      visibility
      sourceEntityId
      targetEntityId
      # Storyteller-side context: which end non-Storyteller readers see
      # blanked (sourceEntityId/targetEntityId come back null for them), and
      # who a TARGETED edge reaches.
      concealedEndpoint
      recipientIds
    }
  }
`;

/**
 * Note bodies, for the one job that genuinely needs them: search_notes has to
 * substring-match against `content` because the API has no note search, so the
 * whole campaign's prose comes over the wire to answer one question.
 *
 * Used *only* when a query was actually given. An unfiltered listing goes
 * through LIST_NOTE_SUMMARIES below instead, and even a filtered one returns a
 * snippet rather than the body it matched — twenty-five complete notes was the
 * largest single payload in this surface, and nothing downstream wanted more
 * than enough text to pick one.
 */
export const LIST_NOTES = /* GraphQL */ `
  query McpListNotes($campaignId: ID!, $first: Int, $after: ID) {
    notes(campaignId: $campaignId, first: $first, after: $after) {
      id
      # Lookup-free paging cursor (see requestAllPages); stripped from output.
      pageCursor
      title
      content
      visibility
      parentNoteId
      createdAt
      updatedAt
    }
  }
`;

/** The same listing without the bodies, for a search with no query to match. */
export const LIST_NOTE_SUMMARIES = /* GraphQL */ `
  query McpListNoteSummaries($campaignId: ID!, $first: Int, $after: ID) {
    notes(campaignId: $campaignId, first: $first, after: $after) {
      id
      # Lookup-free paging cursor (see requestAllPages); stripped from output.
      pageCursor
      title
      visibility
      parentNoteId
      createdAt
      updatedAt
    }
  }
`;

export const GET_NOTE = /* GraphQL */ `
  query McpGetNote($id: ID!) {
    note(id: $id) {
      id
      campaignId
      title
      content
      visibility
      parentNoteId
      createdAt
      updatedAt
      attachments {
        id
        url
        fileName
        mimeType
        sizeBytes
      }
      # The resolved [[wiki links]] in this note's body, and the notes
      # pointing back at it. Resolution happens on write, so these are what
      # the links actually landed on — a label that matched nothing is simply
      # absent here, which is the only way to tell it was dropped.
      linkedEntities {
        id
        name
        visibility
      }
      linkedNotes {
        id
        title
        visibility
      }
      backlinks {
        id
        title
        visibility
      }
    }
  }
`;

export const LIST_SESSIONS = /* GraphQL */ `
  query McpListSessions($campaignId: ID!) {
    sessions(campaignId: $campaignId) {
      id
      sessionNumber
      date
      summary
      status
      visibility
    }
  }
`;

export const GET_SESSION = /* GraphQL */ `
  query McpGetSession($id: ID!) {
    session(id: $id) {
      id
      campaignId
      sessionNumber
      date
      summary
      status
      visibility
      attendees {
        userId
        role
        user {
          displayName
        }
      }
    }
    eventsBySession(sessionId: $id) {
      id
      title
      description
      occurredAt
      visibility
      sortOrder
      participants {
        id
        name
        visibility
      }
    }
  }
`;

export const LIST_EVENTS = /* GraphQL */ `
  query McpListEvents($campaignId: ID!) {
    events(campaignId: $campaignId) {
      id
      title
      description
      occurredAt
      visibility
      sortOrder
      sessionId
    }
  }
`;

/**
 * One event by id, for the `campaign://…/event/{id}` resource.
 *
 * Selects `participants` where LIST_EVENTS does not: a list is scanned and a
 * single record is read, so the detail worth spending tokens on differs.
 */
export const GET_EVENT = /* GraphQL */ `
  query McpGetEvent($id: ID!) {
    event(id: $id) {
      id
      campaignId
      title
      description
      occurredAt
      visibility
      sortOrder
      sessionId
      image
      participants {
        id
        name
        visibility
      }
    }
  }
`;

export const LIST_TAGS = /* GraphQL */ `
  query McpListTags($campaignId: ID!) {
    campaignTags(campaignId: $campaignId) {
      id
      name
    }
  }
`;

/**
 * The Counter fields every counter operation returns.
 *
 * Shared as a fragment-shaped constant rather than a real GraphQL fragment so
 * that each document stays independently valid — operations.test.ts validates
 * them one at a time against the API schema, and a document referencing a
 * fragment defined elsewhere would fail that check for the wrong reason.
 */
const COUNTER_FIELDS = /* GraphQL */ `
  id
  campaignId
  name
  description
  stepCount
  filled
  isComplete
  visibleToPlayers
  currentStepDescription
  steps {
    index
    description
  }
  updatedAt
`;

export const LIST_COUNTERS = /* GraphQL */ `
  query McpListCounters($campaignId: ID!) {
    counters(campaignId: $campaignId) {
      ${COUNTER_FIELDS}
    }
  }
`;

/**
 * One counter by id. Not exposed as a tool of its own — list_counters already
 * returns every field — but advance_counter needs the current `filled` to
 * resolve a multi-step move into an absolute one.
 */
export const GET_COUNTER = /* GraphQL */ `
  query McpGetCounter($id: ID!) {
    counter(id: $id) {
      ${COUNTER_FIELDS}
    }
  }
`;

export const CREATE_COUNTER = /* GraphQL */ `
  mutation McpCreateCounter($input: CreateCounterInput!) {
    createCounter(input: $input) {
      ${COUNTER_FIELDS}
    }
  }
`;

export const UPDATE_COUNTER = /* GraphQL */ `
  mutation McpUpdateCounter($input: UpdateCounterInput!) {
    updateCounter(input: $input) {
      ${COUNTER_FIELDS}
    }
  }
`;

export const ADVANCE_COUNTER = /* GraphQL */ `
  mutation McpAdvanceCounter($id: ID!) {
    advanceCounter(id: $id) {
      ${COUNTER_FIELDS}
    }
  }
`;

export const REGRESS_COUNTER = /* GraphQL */ `
  mutation McpRegressCounter($id: ID!) {
    regressCounter(id: $id) {
      ${COUNTER_FIELDS}
    }
  }
`;

export const SET_COUNTER_PROGRESS = /* GraphQL */ `
  mutation McpSetCounterProgress($id: ID!, $filled: Int!) {
    setCounterProgress(id: $id, filled: $filled) {
      ${COUNTER_FIELDS}
    }
  }
`;

/**
 * Timestamps and titles only, for the whats-changed-since prompt.
 *
 * Deliberately not the bodies. A digest of forty note titles is something a
 * model can scan and then fetch two of; forty note bodies is the context
 * window gone before the question is asked — and every one of those bodies is
 * text somebody else wrote, so not pulling them in by default is the cheaper
 * and the safer choice at once.
 */
export const CAMPAIGN_CHANGES = /* GraphQL */ `
  query McpCampaignChanges($campaignId: ID!) {
    sessions(campaignId: $campaignId) {
      id
      sessionNumber
      date
      status
      updatedAt
    }
    events(campaignId: $campaignId) {
      id
      title
      occurredAt
      sessionId
      updatedAt
    }
  }
`;

export const CREATE_ENTITY = /* GraphQL */ `
  mutation McpCreateEntity($input: CreateEntityInput!) {
    createEntity(input: $input) {
      id
      name
      type
      category
      visibility
      extensionValues
    }
  }
`;

export const UPDATE_ENTITY = /* GraphQL */ `
  mutation McpUpdateEntity($input: UpdateEntityInput!) {
    updateEntity(input: $input) {
      id
      name
      type
      category
      description
      visibility
      extensionValues
    }
  }
`;

export const CREATE_NOTE = /* GraphQL */ `
  mutation McpCreateNote($input: CreateNoteInput!) {
    createNote(input: $input) {
      id
      title
      visibility
      parentNoteId
    }
  }
`;

export const UPDATE_NOTE = /* GraphQL */ `
  mutation McpUpdateNote($input: UpdateNoteInput!) {
    updateNote(input: $input) {
      id
      title
      content
      visibility
      updatedAt
    }
  }
`;

export const CREATE_RELATIONSHIP = /* GraphQL */ `
  mutation McpCreateRelationship($input: CreateRelationshipInput!) {
    createRelationship(input: $input) {
      id
      type
      description
      sourceEntityId
      targetEntityId
      visibility
      recipientIds
    }
  }
`;

export const CREATE_EVENT = /* GraphQL */ `
  mutation McpCreateEvent($input: CreateEventInput!) {
    createEvent(input: $input) {
      id
      title
      description
      occurredAt
      visibility
      sessionId
    }
  }
`;

/**
 * Returns the moved event's new sortOrder so the caller can see where it
 * actually landed, rather than assuming the anchor it named was still where it
 * thought. The rest of the timeline renumbers too — call list_events again for
 * the full picture.
 */
export const MOVE_EVENT = /* GraphQL */ `
  mutation McpMoveEvent($eventId: ID!, $afterEventId: ID) {
    moveEvent(eventId: $eventId, afterEventId: $afterEventId) {
      id
      title
      occurredAt
      sortOrder
    }
  }
`;

/**
 * Selects `participants` and `sortOrder` where CREATE_EVENT does not. An edit
 * is made against an event the caller only half remembers, so the response is
 * the whole current record rather than an echo of the fields that were sent —
 * including the cast, which update_event can change, and the position, which
 * it deliberately cannot (that is move_event's).
 */
export const UPDATE_EVENT = /* GraphQL */ `
  mutation McpUpdateEvent($input: UpdateEventInput!) {
    updateEvent(input: $input) {
      id
      title
      description
      occurredAt
      visibility
      sessionId
      sortOrder
      participants {
        id
        name
        visibility
      }
    }
  }
`;

/**
 * Selects `participants` where CREATE_EVENT does not: this runs once per
 * participant, and the response is how the tool reports who actually ended up
 * on the event rather than who it was asked to attach.
 */
export const ATTACH_EVENT_PARTICIPANT = /* GraphQL */ `
  mutation McpAttachParticipant($eventId: ID!, $entityId: ID!) {
    attachParticipant(eventId: $eventId, entityId: $entityId) {
      id
      title
      description
      occurredAt
      visibility
      sessionId
      participants {
        id
        name
        visibility
      }
    }
  }
`;

/**
 * The same selection as the attach above, so a tool that does both in one call
 * can treat either response as the event's current state without caring which
 * mutation produced it.
 */
export const DETACH_EVENT_PARTICIPANT = /* GraphQL */ `
  mutation McpDetachParticipant($eventId: ID!, $entityId: ID!) {
    detachParticipant(eventId: $eventId, entityId: $entityId) {
      id
      title
      description
      occurredAt
      visibility
      sessionId
      participants {
        id
        name
        visibility
      }
    }
  }
`;

export const UPLOAD_EVENT_IMAGE = /* GraphQL */ `
  mutation McpUploadEventImage($eventId: ID!, $file: Upload!) {
    uploadEventImage(eventId: $eventId, file: $file) {
      id
      title
      image
    }
  }
`;

export const UPLOAD_ENTITY_IMAGE = /* GraphQL */ `
  mutation McpUploadEntityImage($entityId: ID!, $file: Upload!) {
    uploadEntityImage(entityId: $entityId, file: $file) {
      id
      name
      image
    }
  }
`;

export const UPLOAD_NOTE_ATTACHMENT = /* GraphQL */ `
  mutation McpUploadNoteAttachment($noteId: ID!, $file: Upload!) {
    uploadNoteAttachment(noteId: $noteId, file: $file) {
      id
      url
      fileName
      mimeType
      sizeBytes
    }
  }
`;
