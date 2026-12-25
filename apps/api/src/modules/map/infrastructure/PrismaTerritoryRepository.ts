import {
  NotFoundError,
  PageQuery,
  Territory,
  TerritoryId,
  TerritoryRepository,
  type MapVisibility,
} from "@campaignos/domain";

import { prisma } from "@campaignos/database";
import type { Prisma } from "@campaignos/database";
import { TerritoryMapper } from "./TerritoryMapper";
import { MAX_LIST_RESULTS } from "@campaignos/database";
import { withMissingParentMapped } from "../../../shared/missingParent";

function visibilityWhere(
  visibilities: readonly MapVisibility[] | null | undefined,
): Prisma.TerritoryWhereInput {
  return visibilities ? { visibility: { in: [...visibilities] } } : {};
}

export class PrismaTerritoryRepository implements TerritoryRepository {
  async findById(id: TerritoryId): Promise<Territory | null> {
    const record = await prisma.territory.findUnique({
      where: { id: id.toString() },
    });

    if (!record) {
      return null;
    }

    return TerritoryMapper.toDomain(record);
  }

  async findPageByMap(mapId: string, page: PageQuery): Promise<Territory[]> {
    let after: Prisma.TerritoryWhereInput = {};
    if (page.afterId !== undefined) {
      const cursor = await prisma.territory.findFirst({
        where: {
          id: page.afterId,
          mapId,
          ...visibilityWhere(page.visibilities),
        },
        select: { createdAt: true },
      });
      // The cursor names the last row of the previous page. If that row has
      // since been deleted or hidden from this viewer, the page it anchored
      // no longer exists: answer NOT_FOUND — which the Maps window already
      // treats as "re-read from the top" — rather than a validation error
      // that surfaces as "Couldn't load the map". Deleted and hidden answer
      // alike, so the cursor can't be used to tell which happened.
      if (!cursor) {
        throw new NotFoundError("That page of the map is no longer available.");
      }
      after = {
        OR: [
          { createdAt: { gt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { gt: page.afterId } },
        ],
      };
    }

    const records = await prisma.territory.findMany({
      where: { mapId, ...visibilityWhere(page.visibilities), ...after },
      // id breaks createdAt ties so the keyset cursor never skips or repeats.
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: page.limit,
    });

    return records.map(TerritoryMapper.toDomain);
  }

  async findByEntity(
    entityId: string,
    visibilities?: readonly MapVisibility[] | null,
  ): Promise<Territory[]> {
    const records = await prisma.territory.findMany({
      where: {
        entityId,
        ...visibilityWhere(visibilities),
        // A pin is only as visible as its map (MapAccess.canViewMapFeature).
        ...(visibilities
          ? { map: { visibility: { in: [...visibilities] } } }
          : {}),
      },
      orderBy: { createdAt: "asc" },
      // DoS backstop: cap territories materialized for a single entity.
      take: MAX_LIST_RESULTS,
    });

    return records.map(TerritoryMapper.toDomain);
  }

  async create(territory: Territory): Promise<void> {
    await withMissingParentMapped(
      () =>
        prisma.territory.create({
          data: TerritoryMapper.toPersistence(territory),
        }),
      "Map not found.",
    );
  }

  // Only the columns this request changed, and only while the row exists:
  // a drag that read the territory before a description edit used to write the
  // old description back, and an edit landing after a delete surfaced
  // Prisma's P2025 as an opaque 500.
  async update(territory: Territory): Promise<void> {
    const columns = TerritoryMapper.toUpdatableColumns(territory);
    const { count } = await prisma.territory.updateMany({
      where: { id: territory.Id.toString() },
      data: {
        ...TerritoryMapper.snapshots.changed(territory, columns),
        updatedAt: territory.UpdatedAt,
      },
    });
    if (count === 0) {
      throw new NotFoundError("Territory not found.");
    }
    TerritoryMapper.snapshots.remember(territory, columns);
  }

  async delete(id: TerritoryId): Promise<void> {
    const { count } = await prisma.territory.deleteMany({
      where: { id: id.toString() },
    });
    if (count === 0) {
      throw new NotFoundError("Territory not found.");
    }
  }
}
