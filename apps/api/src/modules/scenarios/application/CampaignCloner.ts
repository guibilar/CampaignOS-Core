export interface CloneCampaignInput {
  sourceCampaignId: string;
  targetName: string;
  // Same contract as CloneOptions.targetDescription: omitted keeps the
  // source's, null clears it.
  targetDescription?: string | null;
  targetKind: "CAMPAIGN" | "SCENARIO";
  cloningUserId: string;
}

/**
 * The port ScenarioService clones through: copies one campaign's non-player
 * content into a brand-new campaign row and resolves to the new campaign's
 * id. Throws NotFoundError when the source campaign does not exist. The
 * implementation lives in infrastructure (PrismaCampaignCloner), since the
 * copy is two database transactions and a file copy.
 */
export interface CampaignCloner {
  cloneCampaign(input: CloneCampaignInput): Promise<string>;
}
