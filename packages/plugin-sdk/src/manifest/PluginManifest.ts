import { ValidationError } from "@campaignos/domain";

export interface PluginManifest {
  id: string;
  name: string;
  version: string;
  description?: string | null;
}

// Single hyphens between alphanumeric runs, no leading/trailing or doubled
// hyphen — the same shape DiceRoll's ROLL_KIND_PATTERN requires of the id
// half of a qualified "<pluginId>:<kind>". The looser pattern this replaced
// let "foo-" or "a--b" register, after which every roll kind the plugin
// declared was rejected at roll time.
const ID_PATTERN = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+$/;

export function validatePluginManifest(manifest: PluginManifest): void {
  if (!ID_PATTERN.test(manifest.id)) {
    throw new ValidationError(
      "Plugin id must be lowercase kebab-case (e.g. 'lanternfall').",
    );
  }

  if (!manifest.name.trim()) {
    throw new ValidationError("Plugin name is required.");
  }

  if (!SEMVER_PATTERN.test(manifest.version)) {
    throw new ValidationError(
      "Plugin version must be a semver string (e.g. '1.0.0').",
    );
  }
}
