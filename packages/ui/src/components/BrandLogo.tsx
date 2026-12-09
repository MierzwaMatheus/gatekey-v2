import { cn } from "../lib/utils";

export interface LogoProps {
  src?: string;
  alt?: string;
  className?: string;
}

export function GateKeyLogo({ src, alt = "GateKey", className }: LogoProps) {
  if (src) {
    return (
      <img
        src={src}
        alt={alt}
        className={cn("h-7 w-auto object-contain", className)}
      />
    );
  }

  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-label={alt}
      role="img"
      className={cn("h-7 w-7 shrink-0", className)}
    >
      <polygon
        points="16,2 28,9 28,23 16,30 4,23 4,9"
        stroke="var(--gk-brand-color, #b670f8)"
        strokeWidth="2"
        fill="color-mix(in srgb, var(--gk-brand-color, #b670f8) 12%, transparent)"
      />
      <circle
        cx="16"
        cy="13"
        r="3.2"
        stroke="var(--gk-accent, #bef264)"
        strokeWidth="2"
      />
      <path
        d="M16 16.5V23M16 20H19.5"
        stroke="var(--gk-accent, #bef264)"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function MmloLogo({ src, alt = "mmlo", className }: LogoProps) {
  if (src) {
    return (
      <img
        src={src}
        alt={alt}
        className={cn("h-4 w-auto object-contain", className)}
      />
    );
  }

  return (
    <svg
      viewBox="0 0 64 20"
      fill="none"
      aria-label={alt}
      role="img"
      className={cn("h-4 w-auto shrink-0", className)}
    >
      <rect
        x="1"
        y="3"
        width="14"
        height="14"
        rx="2"
        stroke="#b670f8"
        strokeWidth="1.5"
      />
      <path d="M5 13V7L8 10L11 7V13" stroke="#bef264" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      <text
        x="21"
        y="14"
        fill="currentColor"
        fontSize="11"
        fontWeight="700"
        fontFamily="var(--gk-font-mono, monospace)"
        letterSpacing="0.08em"
      >
        mmlo
      </text>
    </svg>
  );
}

export interface TenantLogoProps extends LogoProps {
  name: string;
}

export function TenantLogo({ src, alt, name, className }: TenantLogoProps) {
  if (src) {
    return (
      <img
        src={src}
        alt={alt ?? name}
        className={cn("h-8 w-8 rounded-md object-contain", className)}
      />
    );
  }

  const initial = name.trim().charAt(0).toUpperCase() || "T";
  return (
    <svg
      viewBox="0 0 32 32"
      fill="none"
      aria-label={alt ?? name}
      role="img"
      className={cn("h-8 w-8 shrink-0", className)}
    >
      <rect
        x="2"
        y="2"
        width="28"
        height="28"
        rx="6"
        stroke="var(--gk-brand-color, #b670f8)"
        strokeWidth="2"
        fill="color-mix(in srgb, var(--gk-brand-color, #b670f8) 14%, #0a0a0a)"
      />
      <text
        x="16"
        y="21"
        textAnchor="middle"
        fill="var(--gk-fg-strong, #ffffff)"
        fontSize="14"
        fontWeight="700"
        fontFamily="var(--gk-font-mono, monospace)"
      >
        {initial}
      </text>
    </svg>
  );
}
