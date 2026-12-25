import { useEffect, useId, useMemo, useRef } from "react";
import type { KeyboardEvent, MouseEvent, ReactNode } from "react";
import { ChevronsUpDown, CornerDownLeft, Search, X } from "lucide-react";

import { cx } from "../../lib/cx";
import { Icon } from "../Icon/Icon";
import styles from "./CommandPalette.module.css";

export interface CommandPaletteItem {
  id: string;
  icon?: ReactNode;
  label: string;
  sublabel?: string;
}

export interface CommandPaletteSection {
  label: string;
  items: CommandPaletteItem[];
}

export interface CommandPaletteProps {
  open: boolean;
  query: string;
  onQueryChange: (value: string) => void;
  sections: CommandPaletteSection[];
  activeId: string | null;
  onActiveChange: (id: string) => void;
  onCommit: (id: string) => void;
  onClose: () => void;
  // Rows Enter should skip when nothing is highlighted, for an escape-hatch
  // row (e.g. "See all results") the caller ranks above the matches
  // themselves. Enter falls back to such a row only when nothing else is
  // listed.
  enterFallbackSkipIds?: readonly string[];
  // Accessible names: the dialog has no visible heading and the input only
  // a placeholder, which is not a name.
  ariaLabel?: string;
  inputAriaLabel?: string;
  placeholder?: string;
  // Something the reader has to know about the list itself, above it — a
  // search that failed, say. Replaces "No matches" when nothing is listed,
  // since that would claim the search ran.
  notice?: string;
  className?: string;
}

export function CommandPalette({
  open,
  query,
  onQueryChange,
  sections,
  activeId: requestedActiveId,
  onActiveChange,
  onCommit,
  onClose,
  enterFallbackSkipIds,
  ariaLabel = "Command palette",
  inputAriaLabel = "Search commands and campaign content",
  placeholder = "Type a command or search…",
  notice,
  className,
}: CommandPaletteProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const baseId = useId();
  const listId = `${baseId}-list`;
  // See handleBackdropClick.
  const pressStartedOnBackdropRef = useRef(false);

  const flatIds = useMemo(
    () => sections.flatMap((section) => section.items.map((item) => item.id)),
    [sections],
  );
  // The caller's active id only counts while that row is still on screen.
  // Typing swaps the sections out from under it, and a stale id left no row
  // highlighted while Enter still committed it — opening something the
  // reader could no longer see.
  const activeId =
    requestedActiveId !== null && flatIds.includes(requestedActiveId)
      ? requestedActiveId
      : null;

  const isEmpty = sections.every((section) => section.items.length === 0);

  // Whatever had focus when the palette opened gets it back when the palette
  // closes without committing (Escape, the scrim, the shortcut again) —
  // otherwise closing dropped focus to <body>, outside every window. A commit
  // usually opens something that takes focus itself, so it is left alone,
  // and focus the user has already put somewhere else is never moved.
  const openerRef = useRef<HTMLElement | null>(null);
  const committedRef = useRef(false);

  useEffect(() => {
    if (open) {
      const active = document.activeElement;
      openerRef.current =
        active instanceof HTMLElement && active !== document.body
          ? active
          : null;
      committedRef.current = false;
      inputRef.current?.focus();
      return;
    }
    const opener = openerRef.current;
    openerRef.current = null;
    if (committedRef.current || !opener?.isConnected) {
      return;
    }
    const active = document.activeElement;
    if (active === null || active === document.body) {
      opener.focus();
    }
  }, [open]);

  function commit(id: string) {
    committedRef.current = true;
    onCommit(id);
  }

  useEffect(() => {
    if (!activeId) {
      return;
    }
    document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  if (!open) {
    return null;
  }

  function moveActive(direction: 1 | -1) {
    if (flatIds.length === 0) {
      return;
    }

    const currentIndex = activeId ? flatIds.indexOf(activeId) : -1;
    const nextIndex = Math.min(
      Math.max(currentIndex + direction, 0),
      flatIds.length - 1,
    );

    onActiveChange(flatIds[nextIndex]!);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        moveActive(1);
        break;
      case "ArrowUp":
        event.preventDefault();
        moveActive(-1);
        break;
      case "Enter": {
        // An Enter that finishes an IME composition confirms the composed
        // text; it isn't a command.
        if (event.nativeEvent.isComposing || event.keyCode === 229) {
          break;
        }
        event.preventDefault();
        // With nothing highlighted, a typed query commits its best match —
        // what a palette is expected to do — rather than nothing at all.
        const bestMatch =
          flatIds.find((id) => !enterFallbackSkipIds?.includes(id)) ??
          flatIds[0] ??
          null;
        const target = activeId ?? (query.trim() !== "" ? bestMatch : null);
        if (target !== null) {
          commit(target);
        }
        break;
      }
      case "Escape":
        // Escape that only cancels an IME composition belongs to the field.
        if (event.nativeEvent.isComposing || event.keyCode === 229) {
          event.stopPropagation();
          break;
        }
        event.preventDefault();
        onClose();
        break;
      default:
        break;
    }
  }

  // The panel claims aria-modal, so keyboard focus has to stay in it: Tab
  // used to walk off the input to whatever sat behind the scrim while the
  // palette stayed open. The input is the panel's only focus stop (rows are
  // aria-activedescendant targets), so Tab just keeps focus there. Escape is
  // handled here too, for focus that isn't on the input.
  function handlePanelKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Tab") {
      event.preventDefault();
      inputRef.current?.focus();
      return;
    }
    if (event.key === "Escape") {
      event.stopPropagation();
      if (event.nativeEvent.isComposing || event.keyCode === 229) {
        return;
      }
      if (!event.defaultPrevented) {
        event.preventDefault();
        onClose();
      }
    }
  }

  // Only a press that also STARTED on the scrim closes: a drag (selecting
  // the query text) released over it is dispatched to the scrim as a click
  // too, and used to dismiss the palette. Same rule as Modal.
  function handleBackdropMouseDown(event: MouseEvent<HTMLDivElement>) {
    pressStartedOnBackdropRef.current = event.target === event.currentTarget;
  }

  function handleBackdropClick(event: MouseEvent<HTMLDivElement>) {
    const startedOnBackdrop = pressStartedOnBackdropRef.current;
    pressStartedOnBackdropRef.current = false;
    if (event.target === event.currentTarget && startedOnBackdrop) {
      onClose();
    }
  }

  return (
    // Scrim click-to-close: the backdrop is a pointer-only affordance a
    // keyboard user never reaches — Escape on the input closes the palette.
    // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions
    <div
      className={cx(styles.backdrop, className)}
      onMouseDown={handleBackdropMouseDown}
      onClick={handleBackdropClick}
    >
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        className={styles.panel}
        role="dialog"
        aria-modal="true"
        aria-label={ariaLabel}
        onKeyDown={handlePanelKeyDown}
      >
        <div className={styles.inputRow}>
          <Icon
            icon={Search}
            size={16}
            className={styles.searchIcon}
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            className={styles.input}
            placeholder={placeholder}
            aria-label={inputAriaLabel}
            value={query}
            onChange={(event) => onQueryChange(event.target.value)}
            onKeyDown={handleKeyDown}
            aria-activedescendant={activeId ?? undefined}
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={!isEmpty}
            // Only while the list exists: the empty state renders none, and
            // a reference to a missing id is announced as nothing.
            aria-controls={isEmpty ? undefined : listId}
          />
        </div>

        {notice ? (
          <p className={styles.notice} role="alert">
            {notice}
          </p>
        ) : null}

        {isEmpty ? (
          notice ? null : (
            <p className={styles.empty}>No matches</p>
          )
        ) : (
          <div className={styles.list} id={listId} role="listbox">
            {sections.map((section, sectionIndex) => (
              <div
                key={section.label}
                className={styles.section}
                role="group"
                aria-labelledby={`${baseId}-section-${sectionIndex}`}
              >
                <div
                  id={`${baseId}-section-${sectionIndex}`}
                  className={styles.sectionLabel}
                  role="presentation"
                >
                  {section.label}
                </div>
                {section.items.map((item) => (
                  // aria-activedescendant pattern: DOM focus stays on the
                  // search input, which owns all keyboard handling; options
                  // are deliberately unfocusable and mouse-only.
                  // eslint-disable-next-line jsx-a11y/interactive-supports-focus, jsx-a11y/click-events-have-key-events
                  <div
                    key={item.id}
                    id={item.id}
                    role="option"
                    aria-selected={item.id === activeId}
                    className={cx(
                      styles.item,
                      item.id === activeId && styles.active,
                    )}
                    // Move, not enter: arrowing through the list scrolls rows
                    // under a resting cursor, and the browser fires a
                    // synthetic mouseenter for each, snapping the highlight
                    // back to whatever the pointer happens to sit over.
                    onMouseMove={() => {
                      if (item.id !== activeId) {
                        onActiveChange(item.id);
                      }
                    }}
                    onClick={() => {
                      onActiveChange(item.id);
                      commit(item.id);
                    }}
                  >
                    {item.icon ? (
                      <span className={styles.icon}>{item.icon}</span>
                    ) : null}
                    <span className={styles.itemText}>
                      <span className={styles.itemLabel}>{item.label}</span>
                      {item.sublabel ? (
                        <span className={styles.itemSublabel}>
                          {item.sublabel}
                        </span>
                      ) : null}
                    </span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}

        <div className={styles.footer}>
          <span className={styles.hint}>
            <Icon icon={ChevronsUpDown} size={13} aria-hidden="true" />
            Navigate
          </span>
          <span className={styles.hint}>
            <Icon icon={CornerDownLeft} size={13} aria-hidden="true" />
            Select
          </span>
          <span className={styles.hint}>
            <Icon icon={X} size={13} aria-hidden="true" />
            Close
          </span>
        </div>
      </div>
    </div>
  );
}
