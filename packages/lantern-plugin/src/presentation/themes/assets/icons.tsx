import type { ChromeIconOverrideProps } from "@campaignos/ui";

/** A small lantern with a cross in its glass, for the window close button. */
export function LanternClose({
  size = 18,
  strokeWidth = 1.5,
  className,
  ...rest
}: ChromeIconOverrideProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      className={className}
      {...rest}
    >
      <path d="M9 5a3 3 0 0 1 6 0" />
      <rect x="6" y="6" width="12" height="14" rx="2" />
      <path d="M9.5 10.5l5 5M14.5 10.5l-5 5" />
    </svg>
  );
}
