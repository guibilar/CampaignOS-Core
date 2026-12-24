import type { PluginRegistry } from "@campaignos/plugin-runtime";
import type { EntityCategory } from "@campaignos/domain";
import type { EntityFieldType } from "@campaignos/plugin-sdk";

/**
 * A read-only description of what a campaign's RPG system adds to entities.
 *
 * This exists because `Entity.extensionValues` is an opaque JSON scalar over
 * the wire, and the EntityFieldSchema that gives it meaning has until now
 * only been reachable by importing the plugin package directly — which
 * apps/web can do from its bundle and no other client can. A non-browser
 * client had no way to learn that a Lanternfall wayfarer has Might,
 * Wits and a Light track, so writing one was guesswork.
 *
 * Note what this is not: it is not validation. EntityService already
 * validates extensionValues against the same registry on every create and
 * update, and will keep rejecting a bad payload whether or not the caller
 * bothered to read this first. This is discoverability.
 */
export interface SystemFieldSchemaDto {
  key: string;
  label: string;
  type: EntityFieldType;
  required: boolean;
  options: string[] | null;
  min: number | null;
  max: number | null;
  maxLength: number | null;
  createOnly: boolean;
}

export interface SystemEntityTypeDto {
  entityType: string;
  category: EntityCategory;
  fields: SystemFieldSchemaDto[];
}

/**
 * A relationship type the system contributes to the vocabulary.
 *
 * Documentation, not validation: `Relationship.type` is deliberately a free
 * string in core (KAN-41) so a plugin can add its own values with no
 * migration. Declaring one here is what puts it in the web app's suggestion
 * list and, via `inverseOf`, lets an entity's page word an incoming edge from
 * the other end ("Commanded by Silas" rather than a bare "COMMANDS").
 */
export interface SystemRelationshipTypeDto {
  type: string;
  label: string;
  description: string | null;
  inverseOf: string | null;
}

export interface SystemSchemaDto {
  systemId: string;
  name: string;
  version: string;
  description: string | null;
  entityTypes: SystemEntityTypeDto[];
  relationshipTypes: SystemRelationshipTypeDto[];
}

export class SystemSchemaService {
  constructor(private readonly pluginRegistry: PluginRegistry) {}

  /**
   * Null for a campaign with no system set, or one whose systemId names a
   * plugin this deployment does not have registered. Both are ordinary
   * states — a generic campaign has no sheet schema to describe — so neither
   * is an error.
   *
   * Reads the registry, never a concrete plugin: adding a system is a change
   * in that plugin package alone, and apps/api still names none (see
   * pluginBoundary.test.ts).
   */
  describe(systemId: string | null): SystemSchemaDto | null {
    if (!systemId) {
      return null;
    }

    const plugin = this.pluginRegistry.get(systemId);

    if (!plugin) {
      return null;
    }

    return {
      systemId: plugin.manifest.id,
      name: plugin.manifest.name,
      version: plugin.manifest.version,
      description: plugin.manifest.description ?? null,
      entityTypes: (plugin.entityExtensions ?? []).map((extension) => ({
        entityType: extension.entityType,
        category: extension.category,
        fields: extension.fields.map((field) => ({
          key: field.key,
          label: field.label,
          type: field.type,
          // Normalized rather than passed through: the SDK leaves these
          // optional, and a client filling a sheet needs "not required" and
          // "no constraint" spelled out rather than inferred from absence.
          required: field.required ?? false,
          options: field.options ?? null,
          min: field.min ?? null,
          max: field.max ?? null,
          maxLength: field.maxLength ?? null,
          // Answered at creation and locked from then on (EntityService
          // refuses a later change). Without it a client could only learn
          // that from the error its update came back with.
          createOnly: field.createOnly ?? false,
        })),
      })),
      relationshipTypes: (plugin.relationshipTypes ?? []).map((definition) => ({
        type: definition.type,
        label: definition.label,
        description: definition.description ?? null,
        inverseOf: definition.inverseOf ?? null,
      })),
    };
  }
}
