import type { ReactNode } from "react";
import { Badge, Button } from "@campaignos/ui";
import type { ButtonVariant } from "@campaignos/ui";

import { cssUrl } from "../hooks/useCampaignTheme";
import { resolveUploadUrl } from "../lib/apiOrigin";
import { themeSwatch } from "../lib/themePresets";
import styles from "./EntityCard.module.css";

export interface EntityCardAction {
  label: string;
  onClick: () => void;
  variant?: ButtonVariant;
  disabled?: boolean;
}

export interface EntityCardBadge {
  label: string;
  title?: string;
}

export interface EntityCardProps {
  title: string;
  description?: string | null;
  badges?: EntityCardBadge[];
  meta: ReactNode;
  theme?: {
    presetKey?: string | null;
    backgroundImageUrl?: string | null;
  } | null;
  actions: EntityCardAction[];
}

/**
 * Shared card chrome for the dashboard's campaign and scenario lists — same
 * theme accent, hover-lift, and actions-row layout for both, so the two
 * lists read as one visual family instead of drifting independently.
 */
export function EntityCard({
  title,
  description,
  badges = [],
  meta,
  theme,
  actions,
}: EntityCardProps) {
  const accent = themeSwatch(theme?.presetKey ?? undefined);
  const backgroundImageUrl = theme?.backgroundImageUrl
    ? resolveUploadUrl(theme.backgroundImageUrl)
    : null;

  return (
    <li
      className={styles.card}
      style={
        {
          "--card-accent": accent,
          "--card-bg-image": backgroundImageUrl
            ? cssUrl(backgroundImageUrl)
            : undefined,
        } as React.CSSProperties
      }
    >
      {backgroundImageUrl ? (
        <div className={styles.cardBackground} aria-hidden="true" />
      ) : null}
      <div className={styles.cardContent}>
        <div className={styles.cardBody}>
          <div className={styles.cardTitleRow}>
            <h2 className={styles.cardTitle} title={title}>
              {title}
            </h2>
            {badges.length > 0 ? (
              <div className={styles.badgeRow}>
                {badges.map((badge) => (
                  <Badge
                    key={badge.label}
                    variant="accent"
                    caps
                    className={styles.roleChip}
                    title={badge.title}
                  >
                    {badge.label}
                  </Badge>
                ))}
              </div>
            ) : null}
          </div>
          {description ? (
            <p className={styles.description} title={description}>
              {description}
            </p>
          ) : null}
          <p className={styles.meta}>{meta}</p>
        </div>
        <div className={styles.actions}>
          {actions.map((action) => (
            <Button
              key={action.label}
              variant={action.variant}
              onClick={action.onClick}
              disabled={action.disabled}
            >
              {action.label}
            </Button>
          ))}
        </div>
      </div>
    </li>
  );
}
