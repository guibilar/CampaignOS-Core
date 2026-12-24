import { forwardRef } from "react";
import type { InputHTMLAttributes } from "react";
import { Search } from "lucide-react";

import { cx } from "../../lib/cx";
import { Icon } from "../Icon/Icon";
import styles from "./SearchInput.module.css";

export type SearchInputSize = "sm" | "md" | "lg";

export interface SearchInputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  "type" | "size"
> {
  // Required: a search field is otherwise labelled only by its placeholder,
  // which assistive tech doesn't treat as a name.
  "aria-label": string;
  size?: SearchInputSize;
  // Applied to the positioning wrapper, not the input — the wrapper is what a
  // caller needs to size (flex: 1 in a toolbar row, width: 100% in a panel).
  className?: string;
}

// A search/filter field with its magnifier inset. Deliberately not built on
// Input: that's a form field at 15px with a 10px/12px box, and every search
// field in the app is denser than that. Three fixed steps rather than a free
// height — the hand-rolled copies this replaces had settled on exactly these
// three and disagreed only by accident.
export const SearchInput = forwardRef<HTMLInputElement, SearchInputProps>(
  function SearchInput({ size = "md", className, ...rest }, ref) {
    return (
      <div className={cx(styles.wrap, styles[size], className)}>
        <Icon
          icon={Search}
          size={14}
          className={styles.icon}
          aria-hidden="true"
        />
        <input ref={ref} type="search" className={styles.input} {...rest} />
      </div>
    );
  },
);
