/**
 * The Agents Lounge "Handoff" mark (source: assets/brand/mark.svg). This is the
 * only place the logo is drawn in the app; public/favicon.svg is the tab icon.
 */
import { cn } from "../lib/utils";

export function LogoMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      role="img"
      aria-label="Agents Lounge"
      className={cn("shrink-0", className)}
    >
      <g transform="rotate(-35 24 24)">
        <path
          d="M11.58 33.4 A10 10 0 0 1 6.81 18.26"
          fill="none"
          stroke="currentColor"
          strokeWidth="4.5"
          strokeLinecap="round"
        />
        <path
          d="M36.42 14.6 A10 10 0 0 1 41.19 29.74"
          fill="none"
          stroke="currentColor"
          strokeWidth="4.5"
          strokeLinecap="round"
        />
        <rect x="11.5" y="19.5" width="25" height="9" rx="4.5" fill="var(--color-teal)" />
      </g>
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 text-ink", className)}>
      <LogoMark size={30} />
      <span className="font-display text-[19px] font-bold tracking-[-0.02em]">Agents Lounge</span>
    </span>
  );
}
