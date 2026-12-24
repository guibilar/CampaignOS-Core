import {
  GameMap,
  GameMapRepository,
  NotFoundError,
  PageQuery,
  ValidationError,
  type MapVisibility,
} from "@campaignos/domain";

import { prisma } from "@campaignos/database";
import type { Prisma } from "@campaignos/database";
import { MAP_IMAGE_COLUMNS, MapMapper } from "./MapMapper";

function visibilityWhere(
  visibilities: readonly MapVisibility[] | null | undefined,
): Prisma.MapWhereInput {
  return visibilities ? { visibility: { in: [...visibilities] } } : {};
}

export class PrismaMapRepository implements GameMapRepository {
  async findById(id: string): Promise<GameMap | null> {
    const record = await prisma.map.findUnique({ where: { id } });

    if (!record) {
      return null;
    }

    return MapMapper.toDomain(record);
  }

  async listPageByCampaign(
    campaignId: string,
    page: PageQuery,
  ): Promise<GameMap[]> {
    let after: Prisma.MapWhereInput = {};
    if (page.afterId !== undefined) {
      const cursor = await prisma.map.findFirst({
        where: {
          id: page.afterId,
          campaignId,
          ...visibilityWhere(page.visibilities),
        },
        select: { createdAt: true },
      });
      if (!cursor) {
        throw new ValidationError("Invalid pagination cursor");
      }
      after = {
        OR: [
          { createdAt: { gt: cursor.createdAt } },
          { createdAt: cursor.createdAt, id: { gt: page.afterId } },
        ],
      };
    }

    const records = await prisma.map.findMany({
      where: { campaignId, ...visibilityWhere(page.visibilities), ...after },
      // id breaks createdAt ties so the keyset cursor never skips or repeats.
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: page.limit,
    });

    return records.map(MapMapper.toDomain);
  }

  async create(map: GameMap): Promise<void> {
    await prisma.map.create({ data: MapMapper.toPersistence(map) });
  }

  // Not the upsert this used to be: a rename or upload that read the map
  // just before a delete took the upsert's create branch and brought the map
  // back — without its markers and territories (gone in the cascade) and
  // pointing at an image the delete had already unlinked. And not a
  // whole-row write either: a rename that read image X wrote X back over a
  // concurrent upload's Y, leaving the map on a deleted file and Y orphaned.
  async update(map: GameMap): Promise<void> {
    const id = map.Id.toString();
    const columns = MapMapper.toUpdatableColumns(map);
    const changed = MapMapper.snapshots.changed(map, columns, [
      MAP_IMAGE_COLUMNS,
    ]);
    const where: Prisma.MapWhereInput = { id };
    const imageChanged = "imageUrl" in changed;
    if (imageChanged) {
      // Replace only the image this request saw: the previous file is about
      // to be unlinked on the strength of it.
      where.imageUrl = MapMapper.snapshots.previous(map, "imageUrl") as
        string | null;
    }

    const { count } = await prisma.map.updateMany({
      where,
      data: { ...changed, updatedAt: map.UpdatedAt },
    });
    if (count === 0) {
      const exists = await prisma.map.count({ where: { id } });
      if (exists === 0) {
        throw new NotFoundError("Map not found.");
      }
      throw new ValidationError(
        "This map's image was changed by someone else while you were saving. Reload the map and try again.",
      );
    }
    MapMapper.snapshots.remember(map, columns);
  }

  async delete(id: string): Promise<void> {
    // deleteMany: a concurrent delete that got there first is a
    // NotFoundError, not Prisma's P2025 surfacing as an opaque 500.
    const { count } = await prisma.map.deleteMany({ where: { id } });
    if (count === 0) {
      throw new NotFoundError("Map not found.");
    }
  }

  async isImageUrlReferenced(url: string): Promise<boolean> {
    const [maps, themes] = await Promise.all([
      prisma.map.count({ where: { imageUrl: url } }),
      prisma.campaignTheme.count({ where: { backgroundImageUrl: url } }),
    ]);

    return maps > 0 || themes > 0;
  }
}
