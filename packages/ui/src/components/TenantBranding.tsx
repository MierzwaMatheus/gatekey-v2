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
  className,
}: TenantBrandSlotProps) {
  const custom = hasCustomBrand(tenant);
  const brandName = tenant?.name?.trim() || "Tenant";

  const style = tenant?.color
    ? ({ "--gk-brand-color": tenant.color } as CSSProperties)
    : undefined;

  if (!custom) {
    return (
      <div
        data-tenant-brand="default"
        className={cn("inline-flex items-center gap-2.5", className)}
      >
        <GateKeyLogo
          src={gateKeyLogoSrc}
          className={size === "lg" ? "h-9 w-9" : "h-7 w-7"}
        />
        <span
          className={cn(
            "font-mono font-bold tracking-wider text-gk-fg-strong",
            size === "lg" ? "text-xl" : "text-base",
          )}
        >
          GateKey
        </span>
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
      <div className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-gk-surface/90 px-2.5 py-0.5 text-[11px] font-mono text-gk-muted">
        <GateKeyLogo src={gateKeyLogoSrc} className="h-3.5 w-3.5" />
        <span>protegido por GateKey</span>
      </div>
    </div>
  );
}
