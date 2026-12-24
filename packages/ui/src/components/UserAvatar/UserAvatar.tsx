import styles from "./UserAvatar.module.css";

export interface UserAvatarProps {
  displayName: string;
  avatarUrl?: string | null;
  size?: number;
}

/**
 * A user's picture, falling back to their initial. Decorative: the display
 * name is always rendered next to it by callers, so the image carries no
 * additional information and takes an empty alt rather than repeating it to
 * a screen reader.
 */
export function UserAvatar({
  displayName,
  avatarUrl,
  size = 24,
}: UserAvatarProps) {
  const style = { width: size, height: size, fontSize: Math.round(size / 2.2) };

  if (avatarUrl) {
    return (
      <img className={styles.avatar} style={style} src={avatarUrl} alt="" />
    );
  }

  return (
    <span className={styles.fallback} style={style} aria-hidden="true">
      {displayName.trim().charAt(0).toUpperCase() || "?"}
    </span>
  );
}
