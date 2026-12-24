import { ChevronRight } from "lucide-react";
import { EmptyState, Icon, RowButton } from "@campaignos/ui";

import type { EntitySummary } from "./EntityWindow";
import { SectionLabel } from "./SectionLabel";
import styles from "./EntityBrowserSections.module.css";

export interface EntityBrowserSectionsProps {
  isSearching: boolean;
  fetching: boolean;
  error: string | null;
  recentEntities: EntitySummary[];
  entityMatches: EntitySummary[];
  groupedEntities: [string, EntitySummary[]][];
  collapsedTypes: Set<string>;
  toggleTypeCollapsed: (type: string) => void;
  openEntity: (entity: EntitySummary) => void;
  // MobileHome wants the larger touch target; the desktop start menu doesn't.
  density?: "compact" | "comfortable";
}

// The Recent + Entities half of the start menu, shared by StartMenu (the
// desktop popover) and MobileHome (the full-screen mobile equivalent).
// useStartMenuContent already gave the two a single source of data; the
// markup below was still copy-pasted between them and had begun to drift —
// the row padding and font size disagreed by a couple of pixels each, which
// nobody chose. The surrounding chrome genuinely differs, so only these two
// sections moved.
export function EntityBrowserSections({
  isSearching,
  fetching,
  error,
  recentEntities,
  entityMatches,
  groupedEntities,
  collapsedTypes,
  toggleTypeCollapsed,
  openEntity,
  density = "compact",
}: EntityBrowserSectionsProps) {
  function entityRow(entity: EntitySummary, withType: boolean) {
    return (
      <li key={entity.id}>
        <RowButton density={density} onClick={() => openEntity(entity)}>
          {entity.name}
          {withType ? (
            <span className={styles.rowMeta}>{entity.type}</span>
          ) : null}
        </RowButton>
      </li>
    );
  }

  return (
    <>
      {!isSearching && recentEntities.length > 0 ? (
        <>
          <SectionLabel>Recent</SectionLabel>
          <ul className={styles.rows}>
            {recentEntities.map((entity) => entityRow(entity, true))}
          </ul>
        </>
      ) : null}

      <SectionLabel>Entities</SectionLabel>
      {fetching ? <EmptyState>Loading entities…</EmptyState> : null}
      {error ? <EmptyState>{error}</EmptyState> : null}
      {!fetching && !error && entityMatches.length === 0 ? (
        <EmptyState>
          {isSearching ? "No matching entities." : "No entities yet."}
        </EmptyState>
      ) : null}

      {isSearching ? (
        <ul className={styles.rows}>
          {entityMatches.map((entity) => entityRow(entity, true))}
        </ul>
      ) : (
        groupedEntities.map(([type, rows]) => {
          const isCollapsed = collapsedTypes.has(type);
          return (
            <div key={type} className={styles.typeGroup}>
              <button
                type="button"
                className={styles.typeLabel}
                aria-expanded={!isCollapsed}
                onClick={() => toggleTypeCollapsed(type)}
              >
                <Icon
                  icon={ChevronRight}
                  size={12}
                  className={
                    isCollapsed
                      ? styles.chevron
                      : `${styles.chevron} ${styles.chevronOpen}`
                  }
                  aria-hidden="true"
                />
                {type} · {rows.length}
              </button>
              {isCollapsed ? null : (
                <ul className={styles.rows}>
                  {rows.map((entity) => entityRow(entity, false))}
                </ul>
              )}
            </div>
          );
        })
      )}
    </>
  );
}
