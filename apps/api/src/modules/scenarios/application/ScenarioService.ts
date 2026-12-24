import {
  Campaign,
  NotFoundError,
  ValidationError,
  type CombatMode,
} from "@campaignos/domain";
import type { CampaignService } from "../../campaigns/application/CampaignService";
import type { CampaignCloner } from "./CampaignCloner";

export interface CreateScenarioDTO {
  name: string;
  description?: string | null;
  disabledWindows?: string[];
  combatMode?: CombatMode;
  systemId?: string | null;
}

export interface CopyCampaignAsScenarioDTO {
  campaignId: string;
  name: string;
}

export interface CreateCampaignFromScenarioDTO {
  scenarioId: string;
  name: string;
  description?: string | null;
}

/**
 * Scenario lifecycle on top of the plain campaign machinery: a scenario IS
 * a Campaign row (kind SCENARIO), so creation delegates to CampaignService
 * and the two clone directions delegate to a CampaignCloner. What lives
 * here is the scenario-specific policy: kind assertions on both ends of a
 * clone, and the ownership rule that a foreign scenario is indistinguishable
 * from a missing one (NotFoundError, never ForbiddenError — scenarios are
 * private, so their existence shouldn't leak either).
 */
export class ScenarioService {
  constructor(
    private readonly campaignService: CampaignService,
    private readonly cloneService: CampaignCloner,
  ) {}

  async createScenario(
    dto: CreateScenarioDTO,
    ownerId: string,
  ): Promise<Campaign> {
    return this.campaignService.createCampaign({
      input: {
        name: dto.name,
        description: dto.description ?? "",
        disabledWindows: dto.disabledWindows,
        combatMode: dto.combatMode,
        systemId: dto.systemId ?? null,
        kind: "SCENARIO",
      },
      ownerId,
    });
  }

  async copyCampaignAsScenario(
    dto: CopyCampaignAsScenarioDTO,
    userId: string,
  ): Promise<Campaign> {
    const source = await this.campaignService.getCampaignById(dto.campaignId);
    if (!source) {
      throw new NotFoundError(
        `Campaign with ID "${dto.campaignId}" not found.`,
      );
    }
    if (source.IsScenario) {
      throw new ValidationError(
        "This is already a scenario — open it and keep editing instead.",
      );
    }
    const target = validatedCloneTarget(dto.name, null);

    const newCampaignId = await this.cloneService.cloneCampaign({
      sourceCampaignId: dto.campaignId,
      targetName: target.name,
      targetKind: "SCENARIO",
      cloningUserId: userId,
    });

    return this.requireCloned(newCampaignId);
  }

  async createCampaignFromScenario(
    dto: CreateCampaignFromScenarioDTO,
    userId: string,
  ): Promise<Campaign> {
    const scenario = await this.campaignService.getCampaignById(dto.scenarioId);
    const ownsIt =
      scenario !== null &&
      scenario.IsScenario &&
      // An archived scenario is gone from the owner's list and read-only
      // everywhere else; starting a campaign from it would resurrect its
      // content through a back door. Refused the same way a missing one is.
      scenario.ArchivedAt === null &&
      scenario.Members.some(
        (member) =>
          member.Role === "OWNER" && member.UserId.toString() === userId,
      );
    if (!ownsIt) {
      throw new NotFoundError(
        `Scenario with ID "${dto.scenarioId}" not found.`,
      );
    }

    // An omitted (or null) description inherits the scenario's; an empty
    // one is respected. The dialog prefills the scenario's text, so an owner
    // who cleared the box meant "no description" — it used to come back as
    // the scenario's anyway.
    const description = dto.description ?? undefined;
    const target = validatedCloneTarget(dto.name, description?.trim() || null);

    const newCampaignId = await this.cloneService.cloneCampaign({
      sourceCampaignId: dto.scenarioId,
      targetName: target.name,
      targetDescription:
        description === undefined ? undefined : target.description,
      targetKind: "CAMPAIGN",
      cloningUserId: userId,
    });

    return this.requireCloned(newCampaignId);
  }

  private async requireCloned(campaignId: string): Promise<Campaign> {
    const campaign = await this.campaignService.getCampaignById(campaignId);
    if (!campaign) {
      throw new NotFoundError(
        `Cloned campaign with ID "${campaignId}" not found.`,
      );
    }
    return campaign;
  }
}

/**
 * The clone inserts its campaign row directly, without going through
 * Campaign.create, so the name and description it is handed must be
 * validated here first. Rehydrate re-checks both on every read, and a row
 * that fails it can never be loaded again: it breaks the owner's whole
 * campaign/scenario list and cannot be renamed or archived through the API.
 * Building a throwaway Campaign applies exactly the rules (and the
 * normalization) a normal create would.
 */
function validatedCloneTarget(
  name: string,
  description: string | null,
): { name: string; description: string | null } {
  const draft = Campaign.create({ name, description });
  return {
    name: draft.Name,
    description: description === null ? null : draft.Description,
  };
}
