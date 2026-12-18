/**
 * The Agents Lounge "Typing Sofa" mark (source: assets/brand/mark.svg). This is the
 * only place the logo is drawn in the app; public/favicon.svg is the tab icon.
 */
import { useId } from "react";
import { cn } from "../lib/utils";

export function LogoMark({ size = 28, className }: { size?: number; className?: string }) {
  const maskId = `al-mark-${useId().replace(/:/g, "")}`;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      role="img"
      aria-label="Agents Lounge"
      className={cn("shrink-0", className)}
    >
      <defs>
        <mask id={maskId} maskUnits="userSpaceOnUse" x="0" y="0" width="48" height="48">
          <rect width="48" height="48" fill="#fff" />
          <g fill="none" stroke="#000" strokeWidth="2.6">
            <rect x="2.5" y="19.5" width="11.5" height="20.5" rx="5.75" />
            <rect x="34" y="19.5" width="11.5" height="20.5" rx="5.75" />
          </g>
          <path d="M9 30.5H39" stroke="#000" strokeWidth="2.6" />
          <g fill="#000">
            <circle cx="16.25" cy="18.5" r="3.2" />
            <circle cx="24" cy="18.5" r="3.2" />
            <circle cx="31.75" cy="18.5" r="3.2" />
          </g>
        </mask>
      </defs>
      <g mask={`url(#${maskId})`}>
        <rect x="8.5" y="6.5" width="31" height="25" rx="8.5" fill="var(--color-teal)" />
        <g fill="currentColor">
          <rect x="9" y="30.5" width="30" height="9.5" rx="1" />
          <rect x="6.5" y="38" width="5" height="5.5" rx="1.5" />
          <rect x="36.5" y="38" width="5" height="5.5" rx="1.5" />
        </g>
      </g>
      <g fill="currentColor">
        <rect x="2.5" y="19.5" width="11.5" height="20.5" rx="5.75" />
        <rect x="34" y="19.5" width="11.5" height="20.5" rx="5.75" />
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
