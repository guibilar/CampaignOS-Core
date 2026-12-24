import { Event, EventId, EventVisibility } from "@campaignos/domain";
import { PersistedSnapshots } from "@campaignos/database";
import type { Event as PrismaEvent } from "@campaignos/database";

export class EventMapper {
  /** See PersistedSnapshots: lets an update write only what it changed. */
  static readonly snapshots = new PersistedSnapshots<Event>();

  static toDomain(record: PrismaEvent): Event {
    const event = Event.rehydrate({
      id: EventId.fromString(record.id),
      campaignId: record.campaignId,
      sessionId: record.sessionId,
      title: record.title,
      description: record.description,
      occurredAt: record.occurredAt,
      visibility: record.visibility as EventVisibility,
      sortOrder: record.sortOrder,
      image: record.image,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
    });
    return EventMapper.snapshots.remember(
      event,
      EventMapper.toUpdatableColumns(event),
    );
  }

  /**
   * What an update may write. Not sortOrder: only appendToTimeline and
   * reorder write it, under the timeline lock (see PrismaEventRepository).
   */
  static toUpdatableColumns(event: Event) {
    return {
      sessionId: event.SessionId,
      title: event.Title,
      description: event.Description,
      occurredAt: event.OccurredAt,
      visibility: event.Visibility,
      image: event.Image,
    };
  }

  static toPersistence(event: Event) {
    return {
      id: event.Id.toString(),
      campaignId: event.CampaignId,
      sessionId: event.SessionId,
      title: event.Title,
      description: event.Description,
      occurredAt: event.OccurredAt,
      visibility: event.Visibility,
      sortOrder: event.SortOrder,
      image: event.Image,
      createdAt: event.CreatedAt,
      updatedAt: event.UpdatedAt,
    };
  }
}
