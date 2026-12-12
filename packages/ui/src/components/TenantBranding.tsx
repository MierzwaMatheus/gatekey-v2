import type { CSSProperties } from "react";
import { cn } from "../lib/utils";
import { GateKeyLogo, TenantLogo } from "./BrandLogo";

export interface TenantBrandingConfig {
  name?: string;
  logoSrc?: string;
  color?: string;
  isCustomBrand?: boolean;
}

export interface TenantBrandSlotProps {
  tenant?: TenantBrandingConfig;
  gateKeyLogoSrc?: string;
  size?: "sm" | "lg";
  showBadge?: boolean;
  className?: string;
}

export function hasCustomBrand(tenant?: TenantBrandingConfig): boolean {
  if (!tenant) return false;
  return Boolean(tenant.isCustomBrand || tenant.name || tenant.logoSrc || tenant.color);
}

export function TenantBrandSlot({
  tenant,
  gateKeyLogoSrc,
  size = "lg",
  showBadge = true,
  className,
}: TenantBrandSlotProps) {
  const custom = hasCustomBrand(tenant);
  const brandName = tenant?.name?.trim() || "Tenant";

  const style = tenant?.color ? ({ "--gk-brand-color": tenant.color } as CSSProperties) : undefined;

  if (!custom) {
    return (
      <div
        data-tenant-brand="default"
        className={cn("inline-flex items-center justify-center", className)}
      >
        <GateKeyLogo
          src={gateKeyLogoSrc}
          variant={size === "lg" ? "lockup-stacked" : "lockup-horizontal"}
          tone="color"
          className={size === "lg" ? "h-24 w-auto" : "h-7 w-auto"}
        />
      </div>
    );
  }

  return (
    <div
      data-tenant-brand="custom"
      style={style}
      className={cn("flex flex-col items-center gap-2", className)}
    >
      <div className="inline-flex items-center gap-2.5">
        <TenantLogo
          src={tenant?.logoSrc}
          name={brandName}
          className={size === "lg" ? "h-9 w-9" : "h-7 w-7"}
        />
        <span
          className={cn(
            "font-mono font-bold tracking-wide text-gk-fg-strong",
            size === "lg" ? "text-xl" : "text-base",
          )}
        >
          {brandName}
        </span>
      </div>
      {showBadge ? (
        <div className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-gk-surface/90 px-2.5 py-0.5 text-[11px] font-mono text-gk-muted">
          <GateKeyLogo src={gateKeyLogoSrc} variant="symbol-small" className="h-3.5 w-3.5" />
          <span>protegido por GateKey</span>
        </div>
      ) : null}
    </div>
  );
}
