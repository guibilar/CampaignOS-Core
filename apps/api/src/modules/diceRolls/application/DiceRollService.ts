import {
  CampaignId,
  CampaignMemberRepository,
  CampaignRepository,
  DiceRoll,
  DiceRollCursor,
  DiceRollGroupInput,
  DiceRollId,
  DiceRollLinkedEntityAccess,
  DiceRollPage,
  DiceRollRepository,
  DiceRollVisibility,
  Entity,
  EntityCategory,
  EntityId,
  EntityRepository,
  NotFoundError,
  SessionId,
  SessionRepository,
  UserId,
  ValidationError,
  decodeDiceRollCursor,
  encodeDiceRollCursor,
  hasPermission,
} from "@campaignos/domain";
import {
  parseRollKindWriteMetadata,
  rollKindAcceptsWriteShape,
  rollKindSheetClaimsHold,
  rollKindShape,
  rollKindVerifiesSheetClaims,
} from "@campaignos/plugin-sdk";
import { findRollKind } from "@campaignos/plugin-runtime";
import type {
  PluginRegistry,
  RegisteredRollKind,
} from "@campaignos/plugin-runtime";

import {
  clampFeedLimit,
  type FeedResumeCursor,
  FEED_SCAN_PAGE_SIZE,
  MAX_FEED_PAGE_SIZE,
  scanVisiblePage,
} from "../../../shared/visibleFeedScan";
import { scriptedRng, type DiceScript } from "../infrastructure/scriptedDice";

// Page size when the caller names none.
const DEFAULT_PAGE_SIZE = 30;

export interface VisibleDiceRollFeedQuery {
  campaignId: string;
  /**
   * A plain encoded cursor (the legacy bare timestamp included), already
   * unsealed by the transport if it arrived sealed. None means "from the
   * newest".
   */
  before?: string | null;
  /** Caller-requested page size; defaulted and clamped here. */
  limit?: number | null;
  entityId?: string | null;
  /**
   * Whether the viewer may read a roll. A port rather than a rule of this
   * service's own: the rule (session visibility plus the linked entity's —
   * graphql/guards.ts' canViewDiceRollForMember) reads sessions and the entity
   * roster through per-request caches this layer does not hold, and the
   * subscription applies the very same function. Rows of one read are judged
   * concurrently.
   */
  canView: (roll: DiceRoll) => Promise<boolean>;
  /**
   * Told how many rows each internal read examined, so a caller with an
   * execution budget can charge for rows the returned page does not show.
   */
  onRowsExamined?: (rows: number) => void;
}

export interface VisibleDiceRollPage {
  rolls: DiceRoll[];
  /** Describes the *filtered* feed — see shared/visibleFeedScan.ts. */
  hasMore: boolean;
  /** Where the next page starts, or null when there is none. */
  resume: FeedResumeCursor | null;
}

export interface RollDiceDto {
  sessionId?: string | null;
  campaignId: string;
  rollerUserId: string;
  entityId?: string | null;
  label?: string | null;
  // The rolling plugin's roll kind, already qualified as "<pluginId>:<kind>"
  // by the client, plus that kind's opaque payload. Shape-validated in the
  // domain; checked against the campaign's own declared system below.
  kind?: string | null;
  metadataJson?: string | null;
  groups: DiceRollGroupInput[];
  modifier?: number;
  visibility?: DiceRollVisibility;
}

export class DiceRollService {
  constructor(
    private readonly repository: DiceRollRepository,
    private readonly sessionRepository: SessionRepository,
    private readonly entityRepository: EntityRepository,
    private readonly campaignMemberRepository: CampaignMemberRepository,
    private readonly pluginRegistry: PluginRegistry,
    // Read only by requireRollKindForCampaign, to answer which plugin this
    // campaign has actually declared.
    private readonly campaignRepository: CampaignRepository,
    // TEST-ONLY: the browser e2e suite's scripted dice (scriptedDice.ts).
    // Null in production — diceScriptFromEnv refuses outside
    // development/test — and every roll then comes from the CSPRNG.
    private readonly diceScript: DiceScript | null = null,
  ) {}

  async rollDice(input: RollDiceDto): Promise<DiceRoll> {
    // A blank id means "none". It skipped the checks below as a falsy string
    // and then reached the foreign key as "", an opaque 500.
    const dto = {
      ...input,
      sessionId: input.sessionId?.trim() || null,
      entityId: input.entityId?.trim() || null,
    };
    let campaignId = dto.campaignId;

    if (dto.sessionId) {
      const session = await this.sessionRepository.findById(
        SessionId.fromString(dto.sessionId),
      );

      // The resolver authorizes the roll against dto.campaignId, so a session
      // from any other campaign would land the roll somewhere the caller's
      // role (and API token scope) was never checked.
      if (!session || session.CampaignId !== dto.campaignId) {
        throw new NotFoundError("Session not found.");
      }

      campaignId = session.CampaignId;
    }

    const membership =
      await this.campaignMemberRepository.findByCampaignAndUser(
        campaignId,
        UserId.fromString(dto.rollerUserId),
      );

    if (!membership) {
      throw new ValidationError("Roller is not a member of this campaign.");
    }

    let claims: {
      registered: RegisteredRollKind;
      metadata: Record<string, unknown>;
    } | null = null;
    if (dto.kind) {
      const registered = await this.requireRollKindForCampaign(
        dto.kind,
        campaignId,
      );
      const metadata = requireWritableMetadata(
        registered,
        dto.metadataJson ?? null,
        dto.groups,
        dto.modifier ?? 0,
      );
      // A writer rolls against whatever the scene calls for; anyone else's
      // payload must name the numbers their own character's sheet holds.
      if (
        metadata !== null &&
        !hasPermission(membership.Role, "EDIT_ENTITY") &&
        rollKindVerifiesSheetClaims(registered.definition)
      ) {
        claims = { registered, metadata };
      }
    }

    let entity: Entity | null = null;
    if (dto.entityId) {
      entity = await this.requireRollableEntity(
        dto.entityId,
        campaignId,
        dto.rollerUserId,
        membership.Role,
      );
    }

    if (claims) {
      requireSheetClaims(claims.registered, claims.metadata, entity);
    }

    const scriptedFaces = this.diceScript?.next() ?? null;
    const diceRoll = DiceRoll.roll({
      campaignId,
      sessionId: dto.sessionId ?? null,
      rollerUserId: dto.rollerUserId,
      entityId: dto.entityId,
      label: dto.label,
      kind: dto.kind,
      metadataJson: dto.metadataJson,
      groups: dto.groups,
      modifier: dto.modifier,
      visibility: dto.visibility,
      ...(scriptedFaces ? { rng: scriptedRng(dto.groups, scriptedFaces) } : {}),
    });

    await this.repository.create(diceRoll);

    return diceRoll;
  }

  async listCampaignRolls(
    campaignId: string,
    before: DiceRollCursor | null | undefined,
    limit: number,
    entityId?: string | null,
  ): Promise<DiceRollPage> {
    // Defensive upper bound on a single read, authoritative regardless of
    // caller, so the repository can never receive an unbounded (or negative)
    // `take` even if a future caller forgets to clamp. Acts as a DoS backstop.
    const safeLimit = Math.min(Math.max(limit, 1), MAX_FEED_PAGE_SIZE);
    return this.repository.findByCampaignPage(
      campaignId,
      before ?? null,
      safeLimit,
      entityId ?? null,
    );
  }

  /**
   * One page of the campaign dice log as the viewer may read it, newest
   * first, walking backwards from `before`.
   *
   * The refill, its bound and what `hasMore` means are scanVisiblePage's
   * (shared/visibleFeedScan.ts) — read that before changing anything here.
   * The bound matters twice over for this feed: each roll's visibility check
   * can cost a session lookup, so an unbounded refill over a campaign whose
   * rolls are nearly all hidden would be its own DoS.
   *
   * The position is a (createdAt, id) tuple, so rolls sharing the boundary
   * instant are neither skipped nor repeated. `before` is decoded up front: an
   * unparseable client string would otherwise surface as a masked Prisma
   * error.
   *
   * `resume.mustSeal` marks a position inside a run of rolls the viewer may
   * not read: it moves them past the run, and must not tell them where the run
   * ends. Sealing is the transport's job.
   */
  async listVisibleCampaignRolls(
    query: VisibleDiceRollFeedQuery,
  ): Promise<VisibleDiceRollPage> {
    const scan = await scanVisiblePage<DiceRoll, DiceRollCursor | null>({
      start: query.before != null ? decodeDiceRollCursor(query.before) : null,
      readPage: async (cursor, pageSize) => {
        const page = await this.listCampaignRolls(
          query.campaignId,
          cursor,
          pageSize,
          query.entityId,
        );
        return { rows: page.rolls, hasMore: page.hasMore };
      },
      isVisible: query.canView,
      positionAfter: positionOf,
      limit: clampFeedLimit(query.limit, DEFAULT_PAGE_SIZE),
      pageSize: FEED_SCAN_PAGE_SIZE,
      onRowsExamined: query.onRowsExamined,
    });

    return {
      rolls: scan.rows,
      hasMore: scan.hasMore,
      resume: scan.resume && {
        cursor: encodeDiceRollCursor(positionOf(scan.resume.row)),
        mustSeal: scan.resume.kind === "lastExamined",
      },
    };
  }

  // Access fields of a roll's linked entity even after it was soft-deleted —
  // the feed's read gate needs them once the entity drops out of every live
  // read. See guards.ts' canViewDiceRollEntityForMember.
  findLinkedEntityAccess(
    entityId: string,
  ): Promise<DiceRollLinkedEntityAccess | null> {
    return this.repository.findLinkedEntityAccess(entityId);
  }

  async getDiceRoll(id: string): Promise<DiceRoll> {
    const diceRoll = await this.repository.findById(DiceRollId.fromString(id));

    if (!diceRoll) {
      throw new NotFoundError("Dice roll not found.");
    }

    return diceRoll;
  }

  /**
   * The roll's metadata as a viewer should receive it.
   *
   * `canViewSheet` is whether that viewer may read the linked entity's sheet
   * (canViewEntitySheet, or false when the entity itself is hidden from
   * them). When they may not, the roll's kind gets to redact its payload —
   * a skill check carries the skill's percentage, which the shared dice log
   * would otherwise hand to every player for every Storyteller roll. A kind
   * without a redactor, a roll without a kind, and unparseable metadata are
   * served as stored: a payload this host cannot read is one the client
   * cannot read either.
   */
  readableMetadataJson(roll: DiceRoll, canViewSheet: boolean): string | null {
    const stored = roll.MetadataJson;
    if (canViewSheet || stored === null || !roll.Kind) {
      return stored;
    }
    const registered = findRollKind(this.pluginRegistry.list(), roll.Kind);
    const redact = registered?.definition.redactMetadata;
    if (!redact) {
      return stored;
    }
    let raw: unknown;
    try {
      raw = JSON.parse(stored);
    } catch {
      return null;
    }
    const parsed = registered.definition.parseMetadata(raw);
    // A payload its own kind can't parse can't be redacted either — serve
    // nothing rather than an unknown shape that may carry the value.
    return parsed === null
      ? null
      : JSON.stringify(
          redact({
            label: roll.Label,
            groups: roll.Groups,
            modifier: roll.Modifier,
            total: roll.Total,
            metadata: parsed,
          }),
        );
  }

  // A roll naming a kind no registered plugin declares can never be read
  // back — every surface would fall through to the roll's label, which for a
  // kinded roll is usually empty. Rejected on write rather than persisted as
  // an undecodable row.
  //
  // Scoped to the campaign's own system for the same reason EntityService
  // scopes an entity type (the plugin-leak gate) and pluginState's
  // assertPluginMatchesCampaignSystem scopes a state slot: `kind` is a raw
  // client-supplied string, and "some registered plugin declares it" let a
  // Lanternfall campaign persist a roll of another system's kind. apps/web could not
  // produce one (qualifyRollKind is systemId-gated) and would not render one
  // (describeRoll is too), so it was a row nothing could ever read — but MCP
  // and any other API client write through here as well, and this was the
  // last plugin-owned surface on the server that took a caller's word for
  // which system it belonged to.
  //
  // A campaign with `systemId: null` ("core only") therefore accepts no
  // kinded roll at all, matching what the entity-type gate does with the
  // same value.
  private async requireRollKindForCampaign(
    kind: string,
    campaignId: string,
  ): Promise<RegisteredRollKind> {
    const registered = findRollKind(this.pluginRegistry.list(), kind);
    if (!registered) {
      throw new ValidationError(`Unknown dice roll kind '${kind}'.`);
    }

    const campaign = await this.campaignRepository.findById(
      CampaignId.fromString(campaignId),
    );

    if (registered.pluginId !== (campaign?.SystemId ?? null)) {
      throw new ValidationError(
        `Dice roll kind '${kind}' belongs to a different campaign system and isn't available here.`,
      );
    }

    return registered;
  }

  // A PLAYER may only roll for a CHARACTER they own — Storytellers/the Owner
  // can roll for any entity (e.g. an NPC that isn't a Player Character), the
  // same OWNER/STORYTELLER/CO_STORYTELLER-vs-PLAYER split Entity.OwnerUserId
  // itself enforces for who may be linked as an owner in the first place.
  private async requireRollableEntity(
    entityId: string,
    campaignId: string,
    rollerUserId: string,
    role: string,
  ): Promise<Entity> {
    const entity = await this.entityRepository.findById(
      EntityId.fromString(entityId),
    );

    if (!entity) {
      throw new NotFoundError("Entity not found.");
    }

    if (entity.CampaignId !== campaignId) {
      throw new ValidationError("Entity does not belong to this campaign.");
    }

    if (entity.Category !== EntityCategory.CHARACTER) {
      throw new ValidationError(
        "A dice roll can only be linked to a CHARACTER-category entity.",
      );
    }

    if (role === "PLAYER" && entity.OwnerUserId !== rollerUserId) {
      throw new ValidationError("You can only roll for a character you own.");
    }

    return entity;
  }
}

function positionOf(roll: DiceRoll): { createdAt: Date; id: string } {
  return { createdAt: roll.CreatedAt, id: roll.Id.toString() };
}

// The payload's numbers are what describe() measures the dice against, so a
// non-writer's claim that they rolled Keen Eyes at 99 is checked against the
// sheet of the character they rolled for (requireRollableEntity has already
// made sure they own it). Only the kind can read its plugin's sheet; the host
// hands it the saved extensionValues and asks. A roll with no entity has no
// sheet to check, so a kind that checks claims needs one.
function requireSheetClaims(
  registered: RegisteredRollKind,
  metadata: Record<string, unknown>,
  entity: Entity | null,
): void {
  if (!entity) {
    throw new ValidationError(
      "This roll must be made for a character you own.",
    );
  }
  if (
    !rollKindSheetClaimsHold(
      registered.definition,
      metadata,
      entity.ExtensionValues,
    )
  ) {
    throw new ValidationError(
      "This roll doesn't match your character's saved sheet. Save the sheet and roll again.",
    );
  }
}

// A kind's payload is what every surface describes the roll from, so it is
// checked on write by the kind's own write-time parser (plugin-sdk's
// parseRollKindWriteMetadata) rather than stored on trust. That is what keeps
// a redacted payload — the outcome recorded in place of the value it was
// computed from, which describe() reports without consulting the dice — a
// read-path artefact: a client writing one could otherwise make a 97 read as
// a Critical for the whole table. Absent metadata has nothing to describe and
// stays allowed, as the domain allows it; malformed JSON is left to the
// domain's own check, with the same message.
//
// The payload is half of what describe() reads; the dice are the other half.
// A payload that is itself honest still forges an outcome over dice of the
// wrong shape — "skillValue 40" checked against a single d2 is a Critical
// every time — so the kind also gets to refuse dice that are not the ones its
// payload describes (plugin-sdk's validateWriteShape). The host knows nothing
// about which shapes those are; it only asks.
function requireWritableMetadata(
  registered: RegisteredRollKind,
  metadataJson: string | null,
  groups: DiceRollGroupInput[],
  modifier: number,
): Record<string, unknown> | null {
  if (metadataJson === null) {
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(metadataJson);
  } catch {
    throw new ValidationError("Dice roll metadata must be valid JSON.");
  }
  const qualified = `${registered.pluginId}:${registered.definition.kind}`;
  const metadata = parseRollKindWriteMetadata(registered.definition, raw);
  if (metadata === null) {
    throw new ValidationError(
      `Dice roll metadata isn't a valid '${qualified}' payload.`,
    );
  }
  if (
    !rollKindAcceptsWriteShape(
      registered.definition,
      metadata,
      rollKindShape(groups, modifier),
    )
  ) {
    throw new ValidationError(
      `These dice aren't the roll a '${qualified}' payload describes.`,
    );
  }
  return metadata;
}
