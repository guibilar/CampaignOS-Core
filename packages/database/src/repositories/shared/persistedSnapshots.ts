/**
 * Column-level change tracking for aggregates that are read at the start of a
 * request and written back at the end.
 *
 * Writing every column of that copy is a lost update waiting to happen: a
 * description save that read an entity just before a Storyteller hid it wrote
 * the old visibility back, and one that read it just before a delete wrote
 * `deletedAt: null`. The mapper remembers the persisted form of every
 * aggregate it hydrates; at write time only the columns that differ from it
 * are sent, so a save touches exactly what this request changed and a
 * concurrent change to any other column survives.
 *
 * An aggregate that was never hydrated through the mapper (built in memory)
 * has no snapshot, and every column is written — the old behaviour.
 */
export class PersistedSnapshots<T extends object> {
  private readonly snapshots = new WeakMap<
    T,
    Map<string, { key: string; value: unknown }>
  >();

  /** Records `columns` as what the database currently holds for `entity`. */
  remember(entity: T, columns: Record<string, unknown>): T {
    const snapshot = new Map<string, { key: string; value: unknown }>();
    for (const [column, value] of Object.entries(columns)) {
      snapshot.set(column, { key: comparable(value), value });
    }
    this.snapshots.set(entity, snapshot);
    return entity;
  }

  /**
   * The remembered value of one column, for a write that must only apply if
   * the column still holds it (a state-machine column such as a session's
   * status). `undefined` when nothing was remembered.
   */
  previous(entity: T, column: string): unknown {
    return this.snapshots.get(entity)?.get(column)?.value;
  }

  /**
   * The subset of `columns` that differs from the remembered snapshot.
   *
   * `groups` lists columns one domain rule spans (a note's visibility and its
   * recipients, an entity's category and its player-character flag). When
   * any member of a group changed, the whole group is written. Writing only
   * the changed half let two concurrent requests each write a valid half of
   * a pair that is invalid together — a SHARED note with recipients, a
   * LOCATION flagged as a player character — and the aggregate's
   * constructor then refused the row, failing every list it appears in.
   * Written whole, the last writer's pair wins, and that pair was validated
   * as one by the domain.
   */
  changed<C extends Record<string, unknown>>(
    entity: T,
    columns: C,
    groups: ReadonlyArray<ReadonlyArray<keyof C & string>> = [],
  ): Partial<C> {
    const snapshot = this.snapshots.get(entity);
    if (!snapshot) {
      return columns;
    }

    const changed: Partial<C> = {};
    for (const [column, value] of Object.entries(columns)) {
      if (snapshot.get(column)?.key !== comparable(value)) {
        (changed as Record<string, unknown>)[column] = value;
      }
    }
    for (const group of groups) {
      if (group.some((column) => column in changed)) {
        for (const column of group) {
          (changed as Record<string, unknown>)[column] = columns[column];
        }
      }
    }
    return changed;
  }
}

function comparable(value: unknown): string {
  if (value instanceof Date) {
    return `date:${value.getTime()}`;
  }
  return JSON.stringify(value ?? null);
}
