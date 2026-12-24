import { useEffect, useMemo, useState } from "react";
import type { ChangeEvent, FocusEvent, KeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { ChevronDown } from "lucide-react";

import { cx } from "../../lib/cx";
import { isInvalidField } from "../../lib/invalidState";
import {
  anchoredPanelProps,
  useAnchoredPanel,
} from "../../lib/useAnchoredPanel";
import { Icon } from "../Icon/Icon";
import styles from "./Combobox.module.css";

export interface ComboboxOption {
  id: string;
  label: string;
  group?: string;
  // A muted second line under the label, for a list where the name alone
  // isn't enough to choose by (a gear picker, where the cost and
  // the weight are the whole decision). Also matched by the filter below,
  // so a search term that only appears here still finds its option.
  description?: string;
}

export interface ComboboxProps {
  id: string;
  name?: string;
  value: string;
  onChange: (value: string) => void;
  options: ComboboxOption[];
  required?: boolean;
  placeholder?: string;
  disabled?: boolean;
  className?: string;
  // Only needed by a caller that isn't wrapping this in a FormField (e.g.
  // NoteFormWindow's link-insert pickers, which sit in a toolbar-like row
  // rather than a labelled field) — everywhere else, htmlFor/id is enough.
  "aria-label"?: string;
  // Forwarded to the input. FormField clones these onto its child to tie the
  // field to its error message; a Combobox that dropped them was the one
  // field whose error a screen reader never connected back to it.
  "aria-describedby"?: string;
  "aria-invalid"?: boolean | "true" | "false";
  invalid?: boolean;
  /**
   * Whether receiving focus opens the list. Off by default, matching the
   * ARIA combobox pattern (the list opens on click, typing or ArrowDown).
   * It used to default on, and that misfired wherever focus arrives
   * *programmatically*: a Window focuses its first control when it opens and
   * an OverflowMenu focuses its first item, so opening Chat, Dice Rolls or a
   * "Show to players" panel popped a list open over the composer or the
   * panel's Send button, with the input blanked to an empty query so the
   * current choice ("Party", "All players") was hidden behind it.
   */
  openOnFocus?: boolean;
}

// A controlled, searchable dropdown — text input + anchored listbox, for
// picking one of a (potentially long) set of options grouped by category.
// Ported from CommandPalette's keyboard-nav (handleKeyDown/moveActive), but
// retargeted from a fullscreen modal to a field-anchored listbox, and with
// no reusable click-outside hook in the codebase yet, so that's hand-rolled
// here via a ref + mousedown listener.
export function Combobox({
  id,
  name,
  value,
  onChange,
  options,
  required,
  placeholder,
  disabled,
  className,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
  "aria-invalid": ariaInvalid,
  invalid,
  openOnFocus = false,
}: ComboboxProps) {
  const isInvalid = isInvalidField(invalid, ariaInvalid);
  const [isOpen, setIsOpen] = useState(false);
  // The listbox is portaled to document.body and placed from this field's own
  // rect. It used to be an absolutely-positioned child, which meant a Window's
  // scrolling body clipped it: a picker near the bottom of a window — the chat
  // composer's channel picker is the clearest case — opened into the window's
  // edge and showed one option out of three.
  const {
    anchorRef: containerRef,
    panelRef: listboxRef,
    style: listboxStyle,
  } = useAnchoredPanel<HTMLDivElement, HTMLDivElement>({
    open: isOpen,
    matchAnchorWidth: true,
  });
  // null = not editing, display the selected option's label. A string
  // (including "") means the user is actively typing/filtering.
  const [query, setQuery] = useState<string | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  // Whether the user has moved the highlight since the list opened. Enter
  // only commits a highlight the user put there (or one a typed query
  // narrowed to): a list that opens on focus used to sit on its first
  // option, so tabbing into a field and pressing Enter to submit the form
  // silently swapped its value for that first option instead.
  const [navigated, setNavigated] = useState(false);

  const selectedOption = options.find((option) => option.id === value);
  const displayValue = query ?? selectedOption?.label ?? "";

  const filteredOptions = useMemo(() => {
    if (!query) {
      return options;
    }
    const needle = query.trim().toLowerCase();
    if (!needle) {
      return options;
    }
    return options.filter(
      (option) =>
        option.label.toLowerCase().includes(needle) ||
        (option.description?.toLowerCase().includes(needle) ?? false),
    );
  }, [options, query]);

  const groups = useMemo(() => {
    const buckets = new Map<string | undefined, ComboboxOption[]>();
    for (const option of filteredOptions) {
      const list = buckets.get(option.group) ?? [];
      list.push(option);
      buckets.set(option.group, list);
    }
    return [...buckets.entries()];
  }, [filteredOptions]);

  // In rendered order — bucketed by group — not input order, so ArrowDown
  // walks the list as drawn even when a caller interleaves groups.
  const flatIds = useMemo(
    () =>
      groups.flatMap(([, groupOptions]) =>
        groupOptions.map((option) => option.id),
      ),
    [groups],
  );

  // Derived rather than synced via effect: activeId only records an
  // explicit user move (arrow keys, hover). Once the filtered list changes
  // out from under it — most often because a keystroke narrowed the
  // results — falling back to the first filtered option here (instead of
  // effect-syncing state, which would cascade an extra render) keeps
  // keyboard nav always pointed at something visible.
  const effectiveActiveId =
    activeId && flatIds.includes(activeId) ? activeId : (flatIds[0] ?? null);

  // A long list caps its height and scrolls; without this, ArrowDown walked
  // the highlight out of sight while the list stood still.
  useEffect(() => {
    if (!isOpen || !effectiveActiveId) {
      return;
    }
    document
      .getElementById(optionDomId(effectiveActiveId))
      ?.scrollIntoView?.({ block: "nearest" });
    // optionDomId only depends on `id`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, effectiveActiveId, id]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    function handleMouseDown(event: MouseEvent) {
      const target = event.target as Node;
      // The listbox is portaled, so it is NOT a descendant of the field —
      // testing the container alone would count a click on an option as
      // "outside", close the list, and unmount the option before its own
      // click could fire. Both nodes have to count as inside.
      if (
        containerRef.current?.contains(target) ||
        listboxRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
      setQuery(null);
    }
    document.addEventListener("mousedown", handleMouseDown);
    return () => document.removeEventListener("mousedown", handleMouseDown);
  }, [isOpen, containerRef, listboxRef]);

  function optionDomId(optionId: string): string {
    return `${id}-option-${optionId}`;
  }

  function moveActive(direction: 1 | -1) {
    if (flatIds.length === 0) {
      return;
    }
    const currentIndex = effectiveActiveId
      ? flatIds.indexOf(effectiveActiveId)
      : -1;
    const nextIndex = Math.min(
      Math.max(currentIndex + direction, 0),
      flatIds.length - 1,
    );
    setActiveId(flatIds[nextIndex]!);
    setNavigated(true);
  }

  function selectOption(optionId: string) {
    onChange(optionId);
    setQuery(null);
    setIsOpen(false);
  }

  // Opens on the current choice rather than the first option, so the list
  // starts where the user is and the highlight a screen reader announces is
  // the value they already have.
  function openList() {
    setIsOpen(true);
    setQuery("");
    setActiveId(options.some((option) => option.id === value) ? value : null);
    setNavigated(false);
  }

  function handleFocus() {
    if (openOnFocus) {
      openList();
    }
  }

  // Focus alone can't reopen the list: after a click-pick the input keeps
  // focus (the option's mousedown is prevented), so a second click on the
  // field fired no focus event and did nothing.
  function handleClick() {
    if (!isOpen && !disabled) {
      openList();
    }
  }

  // Tabbing away is a dismissal too. The document mousedown listener above
  // only catches pointers, so a keyboard user left the portaled list open
  // and the field blank (`query` is "" while open, and the label only shows
  // once it is reset). Focus moving into the list itself does not count.
  function handleBlur(event: FocusEvent<HTMLInputElement>) {
    const next = event.relatedTarget as Node | null;
    if (next && listboxRef.current?.contains(next)) {
      return;
    }
    setIsOpen(false);
    setQuery(null);
  }

  function handleChange(event: ChangeEvent<HTMLInputElement>) {
    setQuery(event.target.value);
    setIsOpen(true);
    // Typing re-ranks the list, so the highlight follows the first match
    // rather than a choice made against the unfiltered list.
    setActiveId(null);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    switch (event.key) {
      case "ArrowDown":
        event.preventDefault();
        if (!isOpen) {
          openList();
        } else {
          moveActive(1);
        }
        break;
      case "ArrowUp":
        event.preventDefault();
        if (isOpen) {
          moveActive(-1);
        }
        break;
      case "Enter": {
        // An Enter that finishes an IME composition (Japanese, Chinese…)
        // confirms the composed text; it isn't a pick.
        if (event.nativeEvent.isComposing || event.keyCode === 229) {
          break;
        }
        const typed = (query ?? "").trim() !== "";
        if (isOpen && effectiveActiveId !== null && (navigated || typed)) {
          event.preventDefault();
          selectOption(effectiveActiveId);
        } else if (isOpen) {
          // Untouched: let Enter do what it does in the form (submit), and
          // just close the list without changing the value.
          setIsOpen(false);
          setQuery(null);
        }
        break;
      }
      case "Escape":
        if (isOpen) {
          event.preventDefault();
          setIsOpen(false);
          setQuery(null);
        }
        break;
      default:
        break;
    }
  }

  const listboxId = `${id}-listbox`;

  return (
    <div className={cx(styles.combobox, className)} ref={containerRef}>
      {/* The visible input's value is the human-readable label, not the id
          — a plain-text <input name={name}> would hand FormData the wrong
          thing for a caller that reads the form natively (e.g.
          MarkerFormWindow's `data.get("entityId")`), instead of going
          through onChange/state like RelationshipFormWindow does. This
          hidden input is what actually carries the id under `name`. */}
      {name ? <input type="hidden" name={name} value={value} /> : null}
      <input
        id={id}
        role="combobox"
        type="text"
        aria-invalid={isInvalid || undefined}
        aria-describedby={ariaDescribedBy}
        className={cx(styles.input, isInvalid && styles.invalid)}
        autoComplete="off"
        value={displayValue}
        placeholder={placeholder}
        required={required}
        disabled={disabled}
        aria-label={ariaLabel}
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-activedescendant={
          isOpen && effectiveActiveId
            ? optionDomId(effectiveActiveId)
            : undefined
        }
        onFocus={handleFocus}
        onClick={handleClick}
        onBlur={handleBlur}
        onChange={handleChange}
        onKeyDown={handleKeyDown}
      />
      <Icon
        icon={ChevronDown}
        size={14}
        className={styles.chevron}
        aria-hidden="true"
      />
      {/* Portaled to document.body. Not usable inside a Modal: showModal()
          puts the dialog in the top layer and makes everything outside it
          inert, so the panel would render behind the dialog and take no
          clicks. Nothing nests one today; portal into the closest open
          <dialog> instead before anything does. */}
      {isOpen
        ? createPortal(
            <div
              className={styles.listbox}
              id={listboxId}
              role="listbox"
              ref={listboxRef}
              {...anchoredPanelProps}
              // Rendered as soon as it is open so the layout effect can
              // measure it before the first paint; until that lands, park it
              // off-screen rather than flashing it at an unmeasured spot.
              style={
                listboxStyle ?? {
                  position: "fixed",
                  top: -9999,
                  left: -9999,
                  visibility: "hidden",
                }
              }
            >
              {filteredOptions.length === 0 ? (
                <p className={styles.empty}>No matches</p>
              ) : (
                groups.map(([group, groupOptions], groupIndex) => (
                  <div
                    key={group ?? ""}
                    className={styles.group}
                    role={group ? "group" : undefined}
                    aria-labelledby={
                      group ? `${id}-group-${groupIndex}` : undefined
                    }
                  >
                    {group ? (
                      <div
                        id={`${id}-group-${groupIndex}`}
                        className={styles.groupLabel}
                        role="presentation"
                      >
                        {group}
                      </div>
                    ) : null}
                    {groupOptions.map((option) => (
                      // aria-activedescendant pattern: DOM focus stays on the
                      // input, which owns all keyboard handling; options are
                      // deliberately unfocusable and mouse-only. See the
                      // combobox's aria-activedescendant wiring above.
                      // eslint-disable-next-line jsx-a11y/interactive-supports-focus, jsx-a11y/click-events-have-key-events
                      <div
                        key={option.id}
                        id={optionDomId(option.id)}
                        role="option"
                        // The chosen value, not the moving highlight — the
                        // highlight is aria-activedescendant's job, and
                        // marking it "selected" told a screen-reader user
                        // the first option was already chosen.
                        aria-selected={option.id === value}
                        className={cx(
                          styles.option,
                          option.id === effectiveActiveId && styles.active,
                          option.id === value && styles.checked,
                        )}
                        // Move, not enter: arrowing scrolls options under a
                        // resting cursor, and a synthetic mouseenter would
                        // take the highlight (and the Enter commit) back to
                        // whatever row the pointer happens to sit over.
                        onMouseMove={() => {
                          if (option.id !== effectiveActiveId) {
                            setActiveId(option.id);
                          }
                          setNavigated(true);
                        }}
                        // Keeps focus on the input through the click instead of
                        // letting the browser's default mousedown blur fire first.
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => selectOption(option.id)}
                      >
                        <span className={styles.optionLabel}>
                          {option.label}
                        </span>
                        {option.description ? (
                          <span className={styles.optionDescription}>
                            {option.description}
                          </span>
                        ) : null}
                      </div>
                    ))}
                  </div>
                ))
              )}
            </div>,
            document.body,
          )
        : null}
    </div>
  );
}
