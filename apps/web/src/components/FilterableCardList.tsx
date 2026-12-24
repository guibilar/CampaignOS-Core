import { Fragment, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { EmptyState, SearchInput, Select } from "@campaignos/ui";

import entityCardStyles from "./EntityCard.module.css";
import { scoreMatch } from "../lib/commandScore";
import styles from "./ListSection.module.css";

export interface CardListSortOption<T> {
  key: string;
  label: string;
  compare: (a: T, b: T) => number;
}

export interface FilterableCardListProps<T> {
  items: readonly T[];
  fetching: boolean;
  loadingText: string;
  searchPlaceholder: string;
  searchAriaLabel: string;
  sortAriaLabel: string;
  // Must be referentially stable (module-level constant) — it feeds the
  // filtered/sorted memo. The first option is the initial sort.
  sortOptions: readonly CardListSortOption<T>[];
  // Same stability requirement as sortOptions.
  searchTextOf: (item: T) => string;
  keyOf: (item: T) => string;
  renderCard: (item: T) => ReactNode;
  emptyTitle: ReactNode;
  emptyBody?: ReactNode;
  emptyAction?: ReactNode;
}

/**
 * The dashboard tabs' shared toolbar/empty-state/card-list shape. Campaign
 * and scenario tabs used to each carry their own copy with a header comment
 * admitting the lockstep was enforced by hand; now they're thin configs over
 * this (CampaignListSection, ScenarioListSection).
 */
export function FilterableCardList<T>({
  items,
  fetching,
  loadingText,
  searchPlaceholder,
  searchAriaLabel,
  sortAriaLabel,
  sortOptions,
  searchTextOf,
  keyOf,
  renderCard,
  emptyTitle,
  emptyBody,
  emptyAction,
}: FilterableCardListProps<T>) {
  const [query, setQuery] = useState("");
  const [sortKey, setSortKey] = useState(sortOptions[0].key);

  const trimmedQuery = query.trim();
  const visibleItems = useMemo(() => {
    const filtered = trimmedQuery
      ? items.filter(
          (item) => scoreMatch(trimmedQuery, searchTextOf(item)) >= 0,
        )
      : items;
    const activeSort =
      sortOptions.find((option) => option.key === sortKey) ?? sortOptions[0];

    return [...filtered].sort(activeSort.compare);
  }, [items, searchTextOf, sortKey, sortOptions, trimmedQuery]);

  return (
    <>
      {fetching ? <p className={styles.status}>{loadingText}</p> : null}

      {!fetching && items.length === 0 ? (
        <EmptyState
          variant="panel"
          className={styles.emptyState}
          title={emptyTitle}
          action={emptyAction}
        >
          {emptyBody}
        </EmptyState>
      ) : null}

      {!fetching && items.length > 0 ? (
        <div className={styles.toolbar}>
          <SearchInput
            placeholder={searchPlaceholder}
            aria-label={searchAriaLabel}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className={styles.search}
          />
          <Select
            aria-label={sortAriaLabel}
            value={sortKey}
            onChange={(event) => setSortKey(event.target.value)}
          >
            {sortOptions.map((option) => (
              <option key={option.key} value={option.key}>
                Sort: {option.label}
              </option>
            ))}
          </Select>
        </div>
      ) : null}

      <ul className={entityCardStyles.list}>
        {visibleItems.map((item) => (
          <Fragment key={keyOf(item)}>{renderCard(item)}</Fragment>
        ))}
      </ul>
    </>
  );
}
