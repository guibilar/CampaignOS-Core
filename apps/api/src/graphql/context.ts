import { PrismaPluginEntityCensus } from "../modules/campaigns/infrastructure/PrismaPluginEntityCensus";
import { YogaInitialContext } from "graphql-yoga";
import jwt from "jsonwebtoken";
import type { IncomingMessage, ServerResponse } from "node:http";

import {
  AUTH_COOKIE_MAX_AGE,
  authCookieName,
  clearedAuthCookies,
  readAuthCookie,
  serializeCookie,
} from "./cookies";
import { EntityService } from "../modules/entities/application/EntityService";
import { SheetChangeRequestService } from "../modules/sheetChangeRequests/application/SheetChangeRequestService";
import { PrismaSheetChangeRequestRepository } from "../modules/sheetChangeRequests/infrastructure/PrismaSheetChangeRequestRepository";
import {
  createDefaultRegistry,
  isKnownThemeKeyForSystem,
  isKnownTimerSoundKeyForSystem,
  PluginStateHandlerRegistry,
  registerPluginStateHandlers,
} from "@campaignos/plugin-runtime";
import { AuthenticationService } from "../modules/auth/application/AuthenticationService";
import { JWT_SECRET } from "../config/env";
import { CampaignService } from "../modules/campaigns/application/CampaignService";
import { ScenarioService } from "../modules/scenarios/application/ScenarioService";
import { PrismaCampaignCloner } from "../modules/scenarios/infrastructure/PrismaCampaignCloner";
import { CloneFileStore } from "../modules/scenarios/infrastructure/CloneFileStore";
import { User, UserId, UserRepository } from "@campaignos/domain";
import {
  campaignDiceRollLog,
  campaignEntityDirectory,
  createCampaignEntitySheets,
  createPluginStateStore,
  PrismaEntityRepository,
  PrismaUserRepository,
  PrismaCampaignRepository,
} from "@campaignos/database";
import { LocalImageStore } from "../modules/entities/infrastructure/LocalImageStore";
import { TagService } from "../modules/tags/application/TagService";
import { PrismaTagRepository } from "../modules/tags/infrastructure/PrismaTagRepository";
import { RelationshipService } from "../modules/relationships/application/RelationshipService";
import { PrismaRelationshipRepository } from "../modules/relationships/infrastructure/PrismaRelationshipRepository";
import { CampaignMemberService } from "../modules/campaignMembers/application/CampaignMemberService";
import { PrismaCampaignMemberRepository } from "../modules/campaignMembers/infrastructure/PrismaCampaignMemberRepository";
import { NoteService } from "../modules/notes/application/NoteService";
import { PrismaNoteRepository } from "../modules/notes/infrastructure/PrismaNoteRepository";
import { AttachmentService } from "../modules/attachments/application/AttachmentService";
import { PrismaAttachmentRepository } from "../modules/attachments/infrastructure/PrismaAttachmentRepository";
import { PrismaNoteLinkRepository } from "../modules/noteLinks/infrastructure/PrismaNoteLinkRepository";
import { SessionService } from "../modules/sessions/application/SessionService";
import { PrismaSessionRepository } from "../modules/sessions/infrastructure/PrismaSessionRepository";
import { CounterService } from "../modules/counters/application/CounterService";
import { PrismaCounterRepository } from "../modules/counters/infrastructure/PrismaCounterRepository";
import { AudioTrackService } from "../modules/soundscape/application/AudioTrackService";
import { PrismaAudioTrackRepository } from "../modules/soundscape/infrastructure/PrismaAudioTrackRepository";
import { LocalAudioStore } from "../modules/soundscape/infrastructure/LocalAudioStore";
import { SoundscapeService } from "../modules/soundscape/application/SoundscapeService";
import { PrismaSoundscapeChannelRepository } from "../modules/soundscape/infrastructure/PrismaSoundscapeChannelRepository";
import { CampaignTimerService } from "../modules/timers/application/CampaignTimerService";
import { PrismaCampaignTimerRepository } from "../modules/timers/infrastructure/PrismaCampaignTimerRepository";
import { EventService } from "../modules/events/application/EventService";
import { SharedImageService } from "../modules/sharedImages/application/SharedImageService";
import { PrismaUploadOwnerLookup } from "../modules/sharedImages/infrastructure/PrismaUploadOwnerLookup";
import { PrismaEventRepository } from "../modules/events/infrastructure/PrismaEventRepository";
import { WorkspaceService } from "../modules/workspace/application/WorkspaceService";
import { PrismaWorkspaceStateRepository } from "../modules/workspace/infrastructure/PrismaWorkspaceStateRepository";
import { MarkerService } from "../modules/map/application/MarkerService";
import { PrismaMarkerRepository } from "../modules/map/infrastructure/PrismaMarkerRepository";
import { TerritoryService } from "../modules/map/application/TerritoryService";
import { PrismaTerritoryRepository } from "../modules/map/infrastructure/PrismaTerritoryRepository";
import { MapService } from "../modules/map/application/MapService";
import { PrismaMapRepository } from "../modules/map/infrastructure/PrismaMapRepository";
import { CampaignThemeService } from "../modules/theme/application/CampaignThemeService";
import { PrismaCampaignThemeRepository } from "../modules/theme/infrastructure/PrismaCampaignThemeRepository";
import { ChatMessageService } from "../modules/chat/application/ChatMessageService";
import { SearchService } from "../modules/search/application/SearchService";
import { PrismaSearchRepository } from "../modules/search/infrastructure/PrismaSearchRepository";
import { PrismaChatMessageRepository } from "../modules/chat/infrastructure/PrismaChatMessageRepository";
import { PrismaChatReadRepository } from "../modules/chat/infrastructure/PrismaChatReadRepository";
import { DiceRollService } from "../modules/diceRolls/application/DiceRollService";
import {
  DICE_SCRIPT_FILE_ENV,
  diceScriptFromEnv,
} from "../modules/diceRolls/infrastructure/scriptedDice";
import { PrismaDiceRollRepository } from "../modules/diceRolls/infrastructure/PrismaDiceRollRepository";
import { CampaignInviteService } from "../modules/campaignInvite/application/CampaignInviteService";
import { PrismaCampaignInviteRepository } from "../modules/campaignInvite/infrastructure/PrismaCampaignInviteRepository";
import { ResendEmailService } from "../modules/campaignInvite/infrastructure/ResendEmailService";
import { AdminInviteService } from "../modules/adminInvite/application/AdminInviteService";
import { PrismaAdminInviteRepository } from "../modules/adminInvite/infrastructure/PrismaAdminInviteRepository";
import { AdminUserService } from "../modules/adminUser/application/AdminUserService";
import { AdminCampaignOwnershipService } from "../modules/adminUser/application/AdminCampaignOwnershipService";
import { PrismaAdminAuditRepository } from "../modules/adminUser/infrastructure/PrismaAdminAuditRepository";
import { PasswordResetService } from "../modules/passwordReset/application/PasswordResetService";
import { AccountService } from "../modules/account/application/AccountService";
import { PrismaEmailChangeRequestRepository } from "../modules/account/infrastructure/PrismaEmailChangeRequestRepository";
import { PrismaPasswordResetTokenRepository } from "../modules/passwordReset/infrastructure/PrismaPasswordResetTokenRepository";
import { pubSub, PubSub } from "./pubsub";
import { publishChangedRows } from "./changeBroadcast";
import { clientIpFrom } from "./clientIp";
import { RateLimiter } from "./rateLimit";
import { rateLimiter } from "./rateLimiterInstance";
import { RequestCache } from "./requestCache";
import { ExecutionBudget } from "./executionBudget";
import {
  resolveSessionUser,
  resolveUsableAccount,
  type TokenClaims,
} from "./session";
import {
  ApiTokenService,
  isApiTokenValue,
} from "../modules/apiToken/application/ApiTokenService";
import { PrismaApiTokenRepository } from "../modules/apiToken/infrastructure/PrismaApiTokenRepository";
import { SystemSchemaService } from "../modules/system/application/SystemSchemaService";
import { readPresentedCredential } from "./credential";
import type { ApiTokenScope } from "@campaignos/domain";

// Re-exported so the many existing importers of these two don't all have to
// change when they moved to ./session (which exists so the /uploads/ handler
// can reach resolveSessionUser without pulling in the singletons below).
export { resolveSessionUser, type TokenClaims };

/** Which kind of credential authenticated this request, if any. */
export type TokenKind = "JWT" | "API_TOKEN" | null;

/**
 * The limits the presented API token carries. Null for a password-backed JWT
 * session, which is unrestricted by definition — it *is* the account.
 */
export interface ApiTokenScopeContext {
  scope: ApiTokenScope;
  /** Empty means unrestricted: every campaign the owner belongs to. */
  campaignIds: string[];
}

export interface GraphQLContext extends YogaInitialContext {
  req: IncomingMessage;
  res: ServerResponse;
  requestId: string;
  entityService: EntityService;
  sheetChangeRequestService: SheetChangeRequestService;
  authenticationService: AuthenticationService;
  campaignService: CampaignService;
  scenarioService: ScenarioService;
  currentUserId: string | null;
  /**
   * The verified claims this context was built from.
   *
   * Retained because currentUser is a snapshot taken when the context was
   * created, and a subscription's context is created once and then lives
   * for the whole SSE connection. Re-deriving the session from the user row
   * mid-stream needs the original `iat` to compare against
   * sessionsValidFrom — see subscriptionAuth.ts.
   */
  tokenClaims: TokenClaims | null;
  /**
   * Which credential authenticated this request. Read by the API-token
   * guards (a token may not mint another token) and by the scope-enforcement
   * plugin.
   */
  tokenKind: TokenKind;
  /**
   * The presented API token's limits, or null for a JWT session. Enforced in
   * exactly two places — the read-only plugin in server.ts and
   * requireCampaignMember — rather than at each of the resolvers.
   */
  tokenScope: ApiTokenScopeContext | null;
  /**
   * The presented API token's id, or null for a JWT session.
   *
   * Kept because a subscription's context is built once and then lives for
   * the whole SSE connection — re-deriving whether the credential is still
   * good mid-stream needs to name the row to re-read. See subscriptionAuth.
   */
  apiTokenId: string | null;
  currentUser: User | null;
  apiTokenService: ApiTokenService;
  systemSchemaService: SystemSchemaService;
  userRepository: UserRepository;
  setAuthCookie: (token: string) => void;
  clearAuthCookie: () => void;
  imageStorage: LocalImageStore;
  tagService: TagService;
  relationshipService: RelationshipService;
  campaignMemberService: CampaignMemberService;
  noteService: NoteService;
  attachmentService: AttachmentService;
  sessionService: SessionService;
  counterService: CounterService;
  audioTrackService: AudioTrackService;
  soundscapeService: SoundscapeService;
  campaignTimerService: CampaignTimerService;
  eventService: EventService;
  sharedImageService: SharedImageService;
  workspaceService: WorkspaceService;
  markerService: MarkerService;
  territoryService: TerritoryService;
  mapService: MapService;
  campaignThemeService: CampaignThemeService;
  diceRollService: DiceRollService;
  chatMessageService: ChatMessageService;
  searchService: SearchService;
  pluginStateHandlerRegistry: PluginStateHandlerRegistry;
  campaignInviteService: CampaignInviteService;
  adminInviteService: AdminInviteService;
  adminUserService: AdminUserService;
  adminCampaignOwnershipService: AdminCampaignOwnershipService;
  passwordResetService: PasswordResetService;
  accountService: AccountService;
  clientIp: string;
  rateLimiter: RateLimiter;
  pubSub: PubSub;
  /**
   * Teardowns the transport runs when it ends this operation.
   *
   * One set per operation, which on the subscription path means one per
   * subscription: `onSubscribe` builds a context per operation, so what is
   * registered here can only belong to this stream. See
   * graphql/subscriptionLimit.ts for why the generator cannot be trusted to
   * clean up after itself, and graphql/websocket.ts for who runs these.
   *
   * Present on every context, not just subscriptions — an ordinary query
   * simply never registers anything, and a field that is sometimes absent is
   * a field every caller has to guard.
   */
  subscriptionCleanups: Set<() => void>;
  requestCache: RequestCache;
  /**
   * Mints a replacement for `requestCache`.
   *
   * Exists because "per request" is not the right scope on the subscription
   * path: a subscription is one request for the whole life of its SSE
   * connection, so its cache would hold entity/note/membership snapshots from
   * whenever the first event arrived and keep serving them for hours — an
   * authorization change (an NPC hidden, a note tightened, a member demoted)
   * would not be seen. graphql/executionBudget.ts calls this at the start of
   * every published event, which is where a new execution actually begins.
   * Nothing else should: within one ordinary request the memoization is the
   * whole point.
   */
  createRequestCache: () => RequestCache;
  /**
   * Work ceiling for this request. Charged by the wrappers schema.ts installs
   * around every field resolver, so nothing in a module has to remember it —
   * see graphql/executionBudget.ts for what a unit is and why the document
   * caps in queryDepth/queryCost cannot take its place.
   */
  executionBudget: ExecutionBudget;
}

const noteLinkRepository = new PrismaNoteLinkRepository();
const campaignMemberRepository = new PrismaCampaignMemberRepository();
const pluginRegistry = createDefaultRegistry();
const relationshipRepository = new PrismaRelationshipRepository();
const tagRepository = new PrismaTagRepository();
const eventRepository = new PrismaEventRepository();
const campaignRepository = new PrismaCampaignRepository();
const sheetChangeRequestRepository = new PrismaSheetChangeRequestRepository();
const entityService = new EntityService(
  new PrismaEntityRepository(),
  noteLinkRepository,
  campaignMemberRepository,
  pluginRegistry,
  // Deleting an entity soft-deletes it, so these three have to be cleaned
  // up explicitly — see EntityService.deleteEntity.
  relationshipRepository,
  tagRepository,
  eventRepository,
  campaignRepository,
  sheetChangeRequestRepository,
  {
    markers: new PrismaMarkerRepository(),
    territories: new PrismaTerritoryRepository(),
  },
);
const knownSystemIds: ReadonlySet<string> = new Set(
  pluginRegistry.list().map((plugin) => plugin.manifest.id),
);
const campaignService = new CampaignService(
  campaignRepository,
  campaignMemberRepository,
  knownSystemIds,
  new PrismaPluginEntityCensus(
    new Map(
      pluginRegistry
        .list()
        .map((plugin) => [
          plugin.manifest.id,
          (plugin.entityExtensions ?? []).map(
            (extension) => extension.entityType,
          ),
        ]),
    ),
  ),
  {
    offersThemePresetKey: (key, systemId) =>
      isKnownThemeKeyForSystem(key, pluginRegistry, systemId),
    offersTimerSoundKey: (key, systemId) =>
      isKnownTimerSoundKeyForSystem(key, pluginRegistry, systemId),
  },
);
const scenarioService = new ScenarioService(
  campaignService,
  new PrismaCampaignCloner(new CloneFileStore()),
);
const userRepository = new PrismaUserRepository();
const adminInviteRepository = new PrismaAdminInviteRepository();
const tagService = new TagService(tagRepository, new PrismaEntityRepository());
const relationshipService = new RelationshipService(
  relationshipRepository,
  new PrismaEntityRepository(),
  campaignMemberRepository,
);
const campaignMemberService = new CampaignMemberService(
  campaignMemberRepository,
  userRepository,
);
const sheetChangeRequestService = new SheetChangeRequestService(
  sheetChangeRequestRepository,
  new PrismaEntityRepository(),
  campaignRepository,
  entityService,
);
const authenticationService = new AuthenticationService(
  userRepository,
  adminInviteRepository,
);
const imageStorage = new LocalImageStore();
const noteService = new NoteService(
  new PrismaNoteRepository(),
  new PrismaEntityRepository(),
  noteLinkRepository,
  campaignMemberRepository,
  (campaignId, notes) =>
    publishChangedRows(pubSub, campaignId, "NOTE", "UPDATED", notes),
);
const attachmentService = new AttachmentService(
  new PrismaAttachmentRepository(),
  imageStorage,
);
const sessionService = new SessionService(
  new PrismaSessionRepository(),
  campaignMemberRepository,
);
const counterService = new CounterService(new PrismaCounterRepository());
const audioTrackService = new AudioTrackService(
  new PrismaAudioTrackRepository(),
  new LocalAudioStore(),
);
const soundscapeService = new SoundscapeService(
  new PrismaSoundscapeChannelRepository(),
  new PrismaAudioTrackRepository(),
);
const campaignTimerService = new CampaignTimerService(
  new PrismaCampaignTimerRepository(),
);
const eventService = new EventService(
  eventRepository,
  new PrismaEntityRepository(),
  new PrismaSessionRepository(),
  imageStorage,
  eventRepository,
);
const sharedImageService = new SharedImageService(
  new PrismaUploadOwnerLookup(),
);
const workspaceService = new WorkspaceService(
  new PrismaWorkspaceStateRepository(),
);
const mapRepository = new PrismaMapRepository();
const markerService = new MarkerService(
  new PrismaMarkerRepository(),
  new PrismaEntityRepository(),
  mapRepository,
);
const territoryService = new TerritoryService(
  new PrismaTerritoryRepository(),
  new PrismaEntityRepository(),
  mapRepository,
);
const mapService = new MapService(mapRepository, imageStorage);
const campaignThemeService = new CampaignThemeService(
  new PrismaCampaignThemeRepository(),
  imageStorage,
  pluginRegistry,
  campaignRepository,
);
const diceScript = diceScriptFromEnv();
if (diceScript) {
  console.warn(
    `[e2e] Scripted dice are ON (${DICE_SCRIPT_FILE_ENV}). Test environments only.`,
  );
}
const diceRollService = new DiceRollService(
  new PrismaDiceRollRepository(),
  new PrismaSessionRepository(),
  new PrismaEntityRepository(),
  campaignMemberRepository,
  // Reads the same plugin registry the rest of the app shares, to reject a
  // roll kind nothing can decode — and the campaign, to reject one belonging
  // to a system this campaign hasn't declared. See requireRollKindForCampaign.
  pluginRegistry,
  campaignRepository,
  // Null unless NODE_ENV is development/test AND the e2e harness named a
  // queue file — see modules/diceRolls/infrastructure/scriptedDice.ts.
  diceScript,
);
const chatMessageService = new ChatMessageService(
  new PrismaChatMessageRepository(),
  campaignMemberRepository,
  new PrismaChatReadRepository(),
);
// Stateless like every service here, and holding only the search repository:
// authorization is decided per hit from the membership the resolver resolves,
// never from anything cached on this instance.
const searchService = new SearchService(new PrismaSearchRepository());
// Every registered plugin's own state handlers, each handed a store scoped to
// its plugin id. Nothing here names a plugin: adding one with shared campaign
// state is a change in that plugin package alone.
const pluginStateHandlerRegistry = registerPluginStateHandlers(
  pluginRegistry.list(),
  createPluginStateStore,
  campaignEntityDirectory,
  campaignDiceRollLog,
  createCampaignEntitySheets,
);
const emailService = new ResendEmailService();
const campaignInviteService = new CampaignInviteService(
  new PrismaCampaignInviteRepository(),
  campaignMemberRepository,
  campaignRepository,
  userRepository,
  emailService,
);
const adminAuditRepository = new PrismaAdminAuditRepository();
const adminInviteService = new AdminInviteService(
  adminInviteRepository,
  userRepository,
  emailService,
  adminAuditRepository,
);
const adminUserService = new AdminUserService(
  userRepository,
  adminAuditRepository,
);
const adminCampaignOwnershipService = new AdminCampaignOwnershipService(
  campaignMemberRepository,
  campaignRepository,
  userRepository,
  campaignMemberService,
  adminAuditRepository,
);
const accountService = new AccountService(
  userRepository,
  campaignMemberRepository,
  new PrismaEmailChangeRequestRepository(),
  emailService,
  adminAuditRepository,
  imageStorage,
);
// Re-exported so the many existing importers do not have to move; the
// instance itself lives in its own module so a route can reach the limiter
// without pulling in every service constructed below.
export { rateLimiter };
// Shared rather than constructed per consumer: password reset needs the same
// repository to revoke an account's tokens on recovery.
const apiTokenRepository = new PrismaApiTokenRepository();
const apiTokenService = new ApiTokenService(apiTokenRepository);
// Reads the plugin registry the rest of the app already shares — never a
// concrete plugin, so apps/api still names no game system.
const systemSchemaService = new SystemSchemaService(pluginRegistry);
const passwordResetService = new PasswordResetService(
  new PrismaPasswordResetTokenRepository(),
  userRepository,
  emailService,
  apiTokenRepository,
);

/**
 * The raw credential this request presented, whichever kind it is.
 *
 * Bearer header first, auth cookie second — unchanged from before API tokens
 * existed. Which *kind* of credential the value is gets decided by its
 * prefix, one level up, so this stays a pure "what did they send" read.
 */
function readCredential(request: Request): string | null {
  return (
    readPresentedCredential({
      authorization: request.headers.get("authorization"),
      cookie: request.headers.get("cookie"),
      parseCookie: readAuthCookie,
    })?.value ?? null
  );
}

function verifyJwt(token: string): TokenClaims | null {
  try {
    const payload = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });

    if (
      typeof payload === "string" ||
      typeof payload.sub !== "string" ||
      typeof payload.iat !== "number"
    ) {
      return null;
    }

    // iatMs is the millisecond-resolution issued-at (see session.ts). Extract
    // it only when it's a valid number; tolerate its absence so legacy tokens
    // minted before the claim existed still authenticate and fall back to the
    // floored-second comparison in resolveSessionUser.
    const issuedAtMs =
      typeof payload.iatMs === "number" ? payload.iatMs : undefined;

    return {
      sub: payload.sub,
      issuedAt: payload.iat,
      issuedAtMs,
      expiresAt: typeof payload.exp === "number" ? payload.exp : undefined,
    };
  } catch {
    return null;
  }
}

function appendSetCookie(res: ServerResponse, cookie: string): void {
  const existing = res.getHeader("Set-Cookie");
  const cookies = existing
    ? (Array.isArray(existing) ? existing : [existing]).map(String)
    : [];

  cookies.push(cookie);
  res.setHeader("Set-Cookie", cookies);
}

/**
 * Turns whatever credential arrived into the caller's identity and the
 * limits that credential carries.
 *
 * Two kinds, and the split matters: a JWT session is revoked by comparing
 * its issue time against User.sessionsValidFrom, while an API token carries
 * its own revokedAt/expiresAt and deliberately survives a password change.
 * What they share — a banned or soft-deleted account disowns every
 * credential it ever issued — is resolveUsableAccount, which both paths run.
 * Skipping it on either path means serving a user the platform has already
 * disowned.
 */
async function authenticate(request: Request): Promise<{
  tokenKind: TokenKind;
  tokenClaims: TokenClaims | null;
  tokenScope: ApiTokenScopeContext | null;
  apiTokenId: string | null;
  currentUserId: string | null;
  currentUser: User | null;
}> {
  const credential = readCredential(request);

  if (!credential) {
    return {
      tokenKind: null,
      tokenClaims: null,
      tokenScope: null,
      apiTokenId: null,
      currentUserId: null,
      currentUser: null,
    };
  }

  if (isApiTokenValue(credential)) {
    const apiToken = await apiTokenService.verifyToken(credential);

    if (!apiToken) {
      // A malformed or revoked API token is not retried as a JWT: the prefix
      // already said which kind it is, and falling through would only ever
      // produce the same rejection by a slower route.
      return {
        tokenKind: "API_TOKEN",
        tokenClaims: null,
        tokenScope: null,
        apiTokenId: null,
        currentUserId: null,
        currentUser: null,
      };
    }

    const currentUser = resolveUsableAccount(
      await userRepository.findById(apiToken.UserId),
    );

    if (currentUser) {
      apiTokenService.recordUsage(apiToken);
    }

    return {
      tokenKind: "API_TOKEN",
      tokenClaims: null,
      // Set even when the account turns out to be unusable, so the
      // scope-enforcement plugin never has to reason about whether a null
      // scope means "unrestricted" or "no token at all".
      tokenScope: {
        scope: apiToken.Scope,
        campaignIds: [...apiToken.CampaignIds],
      },
      apiTokenId: apiToken.Id.toString(),
      currentUserId: apiToken.UserId.toString(),
      currentUser,
    };
  }

  const tokenClaims = verifyJwt(credential);
  const currentUserId = tokenClaims?.sub ?? null;
  const fetchedUser = currentUserId
    ? await userRepository.findById(UserId.fromString(currentUserId))
    : null;

  return {
    tokenKind: "JWT",
    tokenClaims,
    tokenScope: null,
    apiTokenId: null,
    // currentUserId itself stays non-null even when the session is rejected:
    // every real authorization decision goes through currentUser/the guards,
    // not currentUserId.
    currentUserId,
    currentUser: resolveSessionUser(fetchedUser, tokenClaims),
  };
}

export async function createContext(
  initialContext: YogaInitialContext & {
    req: IncomingMessage;
    res: ServerResponse;
  },
): Promise<GraphQLContext> {
  const {
    tokenKind,
    tokenClaims,
    tokenScope,
    apiTokenId,
    currentUserId,
    currentUser,
  } = await authenticate(initialContext.request);
  // One factory, used both for this request's cache and for the per-event
  // replacements the subscription path asks for, so the two can never be
  // constructed from different collaborators.
  const createRequestCache = () =>
    new RequestCache(entityService, campaignMemberService);

  return {
    ...initialContext,
    requestId: crypto.randomUUID(),
    tokenClaims,
    tokenKind,
    tokenScope,
    apiTokenId,
    apiTokenService,
    systemSchemaService,
    requestCache: createRequestCache(),
    createRequestCache,
    subscriptionCleanups: new Set<() => void>(),
    executionBudget: new ExecutionBudget(),
    entityService,
    sheetChangeRequestService,
    authenticationService,
    campaignService,
    scenarioService,
    currentUserId,
    currentUser,
    userRepository,
    setAuthCookie: (token: string) =>
      appendSetCookie(
        initialContext.res,
        serializeCookie(authCookieName(), token, {
          maxAge: AUTH_COOKIE_MAX_AGE,
        }),
      ),
    clearAuthCookie: () => {
      for (const cookie of clearedAuthCookies()) {
        appendSetCookie(initialContext.res, cookie);
      }
    },
    imageStorage,
    tagService,
    relationshipService,
    campaignMemberService,
    noteService,
    attachmentService,
    sessionService,
    counterService,
    audioTrackService,
    soundscapeService,
    campaignTimerService,
    eventService,
    sharedImageService,
    workspaceService,
    markerService,
    territoryService,
    mapService,
    campaignThemeService,
    diceRollService,
    chatMessageService,
    searchService,
    pluginStateHandlerRegistry,
    campaignInviteService,
    adminInviteService,
    adminUserService,
    adminCampaignOwnershipService,
    passwordResetService,
    accountService,
    clientIp: clientIpFrom(initialContext.req),
    rateLimiter,
    pubSub,
  };
}
