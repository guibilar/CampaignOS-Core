import { Counter } from "./Counter";
import { CounterId } from "./CounterId";

export interface CounterRepository {
  findById(id: CounterId): Promise<Counter | null>;

  // Oldest first — counters are a short, stable list a Storyteller reads top
  // to bottom, so creation order is the ordering. `visibleToPlayersOnly`
  // narrows to the revealed ones inside the query, so the row limit counts
  // only counters the viewer may read — filtering after it let a
  // Storyteller's hidden prep crowd the table's clocks out of the list.
  findByCampaign(
    campaignId: string,
    options?: { visibleToPlayersOnly?: boolean },
  ): Promise<Counter[]>;

  create(counter: Counter): Promise<void>;

  update(counter: Counter): Promise<void>;

  /**
   * Load, mutate and save as one serialized step. Concurrent callers for the
   * same counter queue up, so each sees the previous one's result — a plain
   * findById + update lets two quick "+" clicks both read the same fill level
   * and one tick vanishes. Returns null when the counter does not exist.
   * If `mutate` throws, nothing is saved.
   */
  modify(
    id: CounterId,
    mutate: (counter: Counter) => void,
  ): Promise<Counter | null>;

  delete(id: CounterId): Promise<void>;
}
