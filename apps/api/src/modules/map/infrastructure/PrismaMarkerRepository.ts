import {
  Marker,
  MarkerId,
  MarkerRepository,
  NotFoundError,
  PageQuery,
  type MapVisibility,
} from "@campaignos/domain";

import { prisma } from "@campaignos/database";
import type { Prisma } from "@campaignos/database";
import { MarkerMapper } from "./MarkerMapper";
import { MAX_LIST_RESULTS } from "@campaignos/database";
import { withMissingParentMapped } from "../../../shared/missingParent";

function visibilityWhere(
  visibilities: readonly MapVisibility[] | null | undefined,
): Prisma.MarkerWhereInput {
  return visibilities ? { visibility: { in: [...visibilities] } } : {};
}

export class PrismaMarkerRepository implements MarkerRepository {
  async findById(id: MarkerId): Promise<Marker | null> {
    const record = await prisma.marker.findUnique({
      where: { id: id.toString() },
    });

    if (!record) {
      return null;
    }

    return MarkerMapper.toDomain(record);
  }

  async findPageByMap(mapId: string, page: PageQuery): Promise<Marker[]> {
    let after: Prisma.MarkerWhereInput = {};
    if (page.afterId !== undefined) {
      const cursor = await prisma.marker.findFirst({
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

    const records = await prisma.marker.findMany({
      where: { mapId, ...visibilityWhere(page.visibilities), ...after },
      // id breaks createdAt ties so the keyset cursor never skips or repeats.
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: page.limit,
    });

    return records.map(MarkerMapper.toDomain);
  }

  async findByEntity(
    entityId: string,
    visibilities?: readonly MapVisibility[] | null,
  ): Promise<Marker[]> {
    const records = await prisma.marker.findMany({
      where: {
        entityId,
        ...visibilityWhere(visibilities),
        // A pin is only as visible as its map (MapAccess.canViewMapFeature).
        ...(visibilities
          ? { map: { visibility: { in: [...visibilities] } } }
          : {}),
      },
      orderBy: { createdAt: "asc" },
      // DoS backstop: cap markers materialized for a single entity.
      take: MAX_LIST_RESULTS,
    });

    return records.map(MarkerMapper.toDomain);
  }

  async create(marker: Marker): Promise<void> {
    await withMissingParentMapped(
      () =>
        prisma.marker.create({
          data: MarkerMapper.toPersistence(marker),
        }),
      "Map not found.",
    );
  }

  // Only the columns this request changed, and only while the row exists:
  // a drag that read the marker before a description edit used to write the
  // old description back, and an edit landing after a delete surfaced
  // Prisma's P2025 as an opaque 500.
  async update(marker: Marker): Promise<void> {
    const columns = MarkerMapper.toUpdatableColumns(marker);
    const { count } = await prisma.marker.updateMany({
      where: { id: marker.Id.toString() },
      data: {
        ...MarkerMapper.snapshots.changed(marker, columns, [["lat", "lng"]]),
        updatedAt: marker.UpdatedAt,
      },
    });
    if (count === 0) {
      throw new NotFoundError("Marker not found.");
    }
    MarkerMapper.snapshots.remember(marker, columns);
  }

  async delete(id: MarkerId): Promise<void> {
    const { count } = await prisma.marker.deleteMany({
      where: { id: id.toString() },
    });
    if (count === 0) {
      throw new NotFoundError("Marker not found.");
    }
  }
}
