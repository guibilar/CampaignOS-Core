import { normalizeDisplayText } from "../shared/displayName";
import { ValidationError } from "../shared";
import { territoryShapeProblem } from "./TerritoryGeometry";
import { TerritoryId } from "./TerritoryId";
import { MapVisibility, normalizeMapVisibility } from "./MapVisibility";
import {
  assertDisplayName,
  assertOptionalText,
  assertTypeLabel,
} from "../shared/textRules";

export type TerritoryGeometry = Record<string, unknown>;

export interface CreateTerritoryProps {
  campaignId: string;
  mapId: string;
  name: string;
  type: string;
  geometry: TerritoryGeometry;
  description?: string | null;
  entityId?: string | null;
  visibility?: MapVisibility;
}

export interface RehydrateTerritoryProps {
  id: TerritoryId;
  campaignId: string;
  mapId: string;
  name: string;
  type: string;
  geometry: TerritoryGeometry;
  description: string | null;
  entityId: string | null;
  visibility: MapVisibility | string;
  createdAt: Date;
  updatedAt: Date;
}

// The GraphQL boundary (map Mutation.parseGeometry) mirrors this cap to reject
// an oversize *raw* geometry string before it spends the CPU/heap to
// JSON.parse a multi-megabyte blob it will only throw away. This class keeps
// its own re-stringified check below as defense in depth, since a Territory
// can also be constructed directly from an already-parsed object — the two
// caps must stay in step.
const MAX_GEOMETRY_JSON_LENGTH = 50_000;

function assertDrawableGeometry(geometry: TerritoryGeometry): void {
  const problem = territoryShapeProblem(geometry);
  if (problem) {
    throw new ValidationError(`Territory geometry can't be drawn: ${problem}.`);
  }
}

// A shaped area on a campaign's map (KAN-51) — territories, regions, and
// districts are all this one entity, distinguished only by a free-string
// `type` (e.g. "territory", "region", "district", or any campaign-specific
// label), matching the Entity/Relationship pattern used elsewhere in the
// domain rather than a bespoke Region/District class hierarchy.
//
// The link to an Entity is optional (KAN-116); TerritoryService checks that
// the entity belongs to the same campaign.
export class Territory {
  private constructor(
    private readonly idValue: TerritoryId,
    private readonly campaignIdValue: string,
    private readonly mapIdValue: string,
    private nameValue: string,
    private typeValue: string,
    private geometryValue: TerritoryGeometry,
    private descriptionValue: string | null,
    private entityIdValue: string | null,
    private visibilityValue: MapVisibility,
    private readonly createdAtValue: Date,
    private updatedAtValue: Date,
  ) {
    this.validateName(nameValue);
    this.validateType(typeValue);
    this.validateGeometry(geometryValue);
    this.validateDescription(descriptionValue);
  }

  static create(props: CreateTerritoryProps): Territory {
    const territory = new Territory(
      TerritoryId.create(),
      props.campaignId,
      props.mapId,
      normalizeDisplayText(props.name),
      props.type,
      props.geometry,
      props.description ?? null,
      props.entityId ?? null,
      normalizeMapVisibility(props.visibility ?? MapVisibility.PUBLIC),
      new Date(),
      new Date(),
    );
    assertDrawableGeometry(props.geometry);
    return territory;
  }

  static rehydrate(props: RehydrateTerritoryProps): Territory {
    return new Territory(
      props.id,
      props.campaignId,
      props.mapId,
      props.name,
      props.type,
      props.geometry,
      props.description,
      props.entityId,
      normalizeMapVisibility(props.visibility),
      props.createdAt,
      props.updatedAt,
    );
  }

  get Id(): TerritoryId {
    return this.idValue;
  }

  get CampaignId(): string {
    return this.campaignIdValue;
  }

  get MapId(): string {
    return this.mapIdValue;
  }

  get Name(): string {
    return this.nameValue;
  }

  get Type(): string {
    return this.typeValue;
  }

  get Geometry(): TerritoryGeometry {
    return this.geometryValue;
  }

  get Description(): string | null {
    return this.descriptionValue;
  }

  get EntityId(): string | null {
    return this.entityIdValue;
  }

  get Visibility(): MapVisibility {
    return this.visibilityValue;
  }

  changeVisibility(visibility: MapVisibility): void {
    this.visibilityValue = normalizeMapVisibility(visibility);
    this.updatedAtValue = new Date();
  }

  get CreatedAt(): Date {
    return this.createdAtValue;
  }

  get UpdatedAt(): Date {
    return this.updatedAtValue;
  }

  rename(name: string): void {
    this.validateName(name);

    this.nameValue = normalizeDisplayText(name);
    this.updatedAtValue = new Date();
  }

  changeType(type: string): void {
    this.validateType(type);

    this.typeValue = type;
    this.updatedAtValue = new Date();
  }

  changeGeometry(geometry: TerritoryGeometry): void {
    this.validateGeometry(geometry);
    assertDrawableGeometry(geometry);

    this.geometryValue = geometry;
    this.updatedAtValue = new Date();
  }

  changeDescription(description: string | null): void {
    this.validateDescription(description);

    this.descriptionValue = description;
    this.updatedAtValue = new Date();
  }

  // Cross-aggregate validation lives in TerritoryService — see Marker.linkEntity.
  linkEntity(entityId: string | null): void {
    this.entityIdValue = entityId;
    this.updatedAtValue = new Date();
  }

  private validateName(name: string): void {
    assertDisplayName(name, "Territory name");
  }

  private validateType(type: string): void {
    assertTypeLabel(type, "Territory type");
  }

  // The loose check every territory passes, rehydrated ones included. The
  // strict "can the map draw this" rule (assertDrawableGeometry) runs only on
  // create/changeGeometry: a row saved before it existed has to keep loading,
  // or the one territory that needs fixing could not be read to fix it.
  private validateGeometry(geometry: TerritoryGeometry): void {
    if (
      typeof geometry !== "object" ||
      geometry === null ||
      Array.isArray(geometry)
    ) {
      throw new ValidationError("Territory geometry must be a JSON object.");
    }

    if (typeof geometry.type !== "string" || !geometry.type.trim()) {
      throw new ValidationError(
        'Territory geometry must have a GeoJSON "type" field.',
      );
    }

    if (!("coordinates" in geometry)) {
      throw new ValidationError(
        'Territory geometry must have a "coordinates" field.',
      );
    }

    if (JSON.stringify(geometry).length > MAX_GEOMETRY_JSON_LENGTH) {
      throw new ValidationError("Territory geometry is too large to save.");
    }
  }

  private validateDescription(description: string | null): void {
    assertOptionalText(description, "Territory description");
  }
}
