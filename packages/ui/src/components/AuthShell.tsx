import type { ReactNode } from "react";
import { cn } from "../lib/utils";
import { MmloLogo } from "./BrandLogo";
import { TenantBrandSlot, type TenantBrandingConfig } from "./TenantBranding";

export interface AuthShellProps {
  children: ReactNode;
  tenant?: TenantBrandingConfig;
  gateKeyLogoSrc?: string;
  mmloLogoSrc?: string;
  title?: string;
  subtitle?: string;
  className?: string;
}

export function AuthShell({
  children,
  tenant,
  gateKeyLogoSrc,
  mmloLogoSrc,
  title,
  subtitle,
  className,
}: AuthShellProps) {
  return (
    <div
      className={cn(
        "relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-gk-bg px-4 py-10 text-gk-fg",
        className,
      )}
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_15%,color-mix(in_srgb,var(--gk-brand-color,#b670f8)_16%,transparent),transparent_55%),radial-gradient(circle_at_85%_80%,color-mix(in_srgb,var(--gk-cyan,#22d3ee)_10%,transparent),transparent_45%)]"
      />

      <div className="relative z-10 flex w-full max-w-md flex-col items-center gap-6">
        <TenantBrandSlot
          tenant={tenant}
          gateKeyLogoSrc={gateKeyLogoSrc}
          size="lg"
        />

        <div className="gk-hud w-full rounded-xl border border-white/12 bg-gk-surface/95 p-6 shadow-[0_0_32px_color-mix(in_srgb,var(--gk-brand-color,#b670f8)_12%,transparent)] backdrop-blur-md sm:p-8">
          {title ? (
            <div className="mb-6">
              <h1 className="gk-title-comment font-mono text-xl font-bold text-gk-fg-strong">
                {title}
              </h1>
              {subtitle ? (
                <p className="mt-1.5 text-sm text-gk-muted">{subtitle}</p>
              ) : null}
            </div>
          ) : null}
          {children}
        </div>

        <footer className="flex items-center gap-2 text-xs text-gk-muted/80">
          <span className="font-mono tracking-wide">desenvolvido por</span>
          <MmloLogo src={mmloLogoSrc} className="h-3.5 text-gk-fg-strong/80" />
        </footer>
      </div>
    </div>
  );
}
