import { useMemo, type CSSProperties, type ReactNode } from "react";
import { DEFAULT_BUTTON_COLOR, contrastRatio, readableTextOn } from "../lib/contrast";
import { sanitizeCustomCss, sanitizeCustomHtml } from "../lib/sanitizeAuthCustom";
import { cn } from "../lib/utils";
import { GateKeyLogo, MmloLogo } from "./BrandLogo";
import { TenantBrandSlot, hasCustomBrand, type TenantBrandingConfig } from "./TenantBranding";

export interface AuthLoginPageConfig {
  layout?: "centered" | "split";
  theme?: "gatekey" | "light" | "dark" | "system";
  pageBg?: string;
  cardBg?: string;
  accentColor?: string;
  /** Texto do botão principal. Vazio: branco ou preto, o que mais se lê sobre a cor do botão. */
  buttonFg?: string;
  secondaryButtonFg?: string;
  secondaryButtonBorder?: string;
  panelBg?: string;
  panelFg?: string;
  panelAccent?: string;
  logoDarkUrl?: string;
  panelLogoUrl?: string;
  compactLogoUrl?: string;
  compactLogoDarkUrl?: string;
  title?: string;
  subtitle?: string;
  tagline?: string;
  noticeTitle?: string;
  noticeBody?: string;
  showPasskey?: boolean;
  showResetPassword?: boolean;
  showSignupLink?: boolean;
  showGateKeyBadge?: boolean;
  showMmloFooter?: boolean;
  customCss?: string;
  customPanelHtml?: string;
  customHeaderHtml?: string;
  customFooterHtml?: string;
}

export interface AuthShellProps {
  children: ReactNode;
  tenant?: TenantBrandingConfig;
  loginPage?: AuthLoginPageConfig;
  gateKeyLogoSrc?: string;
  mmloLogoSrc?: string;
  title?: string;
  subtitle?: string;
  /** Mostra título e subtítulo também no celular (duas colunas), onde o login mostra só a marca. */
  titleOnMobile?: boolean;
  className?: string;
}

/** Borda dos botões secundários que aparece no fundo claro e no escuro. */
const NEUTRAL_BORDER = "color-mix(in srgb, var(--gk-fg) 55%, transparent)";

export function AuthShell({
  children,
  tenant,
  loginPage,
  gateKeyLogoSrc,
  mmloLogoSrc,
  title,
  subtitle,
  titleOnMobile = false,
  className,
}: AuthShellProps) {
  const layout = loginPage?.layout ?? "centered";
  const theme = loginPage?.theme ?? "gatekey";
  const isGateKeyTheme = theme === "gatekey";
  const showGateKeyBadge = loginPage?.showGateKeyBadge ?? true;
  const showMmloFooter = loginPage?.showMmloFooter ?? true;

  const customCss = loginPage?.customCss;
  const customPanelHtml = loginPage?.customPanelHtml;
  const customHeaderHtml = loginPage?.customHeaderHtml;
  const customFooterHtml = loginPage?.customFooterHtml;

  const safeCss = useMemo(() => (customCss ? sanitizeCustomCss(customCss) : ""), [customCss]);
  const safePanelHtml = useMemo(
    () => (customPanelHtml ? sanitizeCustomHtml(customPanelHtml) : ""),
    [customPanelHtml],
  );
  const safeHeaderHtml = useMemo(
    () => (customHeaderHtml ? sanitizeCustomHtml(customHeaderHtml) : ""),
    [customHeaderHtml],
  );
  const safeFooterHtml = useMemo(
    () => (customFooterHtml ? sanitizeCustomHtml(customFooterHtml) : ""),
    [customFooterHtml],
  );

  const buttonColor = loginPage?.accentColor || tenant?.color || DEFAULT_BUTTON_COLOR;
  const buttonFg = loginPage?.buttonFg || readableTextOn(buttonColor);
  // No tema do GateKey a borda leva a cor da marca, desde que ela apareça no fundo escuro.
  const brandBorderShows = isGateKeyTheme && (contrastRatio(buttonColor, "#0a0a0a") ?? 21) >= 3;
  const secondaryBorder =
    loginPage?.secondaryButtonBorder || (brandBorderShows ? undefined : NEUTRAL_BORDER);

  const rootStyle: CSSProperties = {
    ...(buttonFg ? { "--gk-auth-btn-fg": buttonFg } : {}),
    ...(loginPage?.secondaryButtonFg ? { "--gk-auth-btn2-fg": loginPage.secondaryButtonFg } : {}),
    ...(secondaryBorder ? { "--gk-auth-btn2-border": secondaryBorder } : {}),
    ...(loginPage?.pageBg ? { "--gk-auth-page-bg": loginPage.pageBg } : {}),
    ...(loginPage?.cardBg ? { "--gk-auth-card-bg": loginPage.cardBg } : {}),
    ...(loginPage?.accentColor
      ? {
          "--gk-auth-accent": loginPage.accentColor,
          "--gk-brand-color": loginPage.accentColor,
        }
      : tenant?.color
        ? { "--gk-brand-color": tenant.color }
        : {}),
    ...(loginPage?.panelBg ? { "--gk-auth-panel-bg": loginPage.panelBg } : {}),
    ...(loginPage?.panelFg ? { "--gk-auth-panel-fg": loginPage.panelFg } : {}),
    ...(loginPage?.panelAccent ? { "--gk-auth-panel-accent": loginPage.panelAccent } : {}),
  } as CSSProperties;

  const brandName = tenant?.name?.trim() || "GateKey";
  const panelLogoSrc = loginPage?.panelLogoUrl || tenant?.logoSrc;
  const mobileLogoSrc = tenant?.logoSrc || loginPage?.panelLogoUrl;
  const isCustomBrand = hasCustomBrand(tenant);

  if (layout === "split") {
    return (
      <div
        data-gk-auth="root"
        data-gk-auth-layout="split"
        data-gk-auth-theme={theme}
        style={rootStyle}
        className={cn(
          "gk-auth-root min-h-screen bg-[var(--gk-auth-page-bg,var(--gk-bg))] text-[var(--gk-fg)] lg:grid lg:grid-cols-2",
          className,
        )}
      >
        {safeCss ? <style data-gk-auth-custom-css="">{safeCss}</style> : null}

        <aside
          data-gk-auth="panel"
          style={{
            background: "var(--gk-auth-panel-bg, var(--gk-brand-color, #141414))",
            color: "var(--gk-auth-panel-fg, #ffffff)",
          }}
          className="hidden lg:flex flex-col items-center justify-center gap-8 p-12"
        >
          {safePanelHtml ? (
            <div
              data-gk-auth="custom-panel"
              className="w-full"
              dangerouslySetInnerHTML={{ __html: safePanelHtml }}
            />
          ) : (
            <>
              {panelLogoSrc ? (
                <img
                  src={panelLogoSrc}
                  alt={brandName}
                  className="h-auto w-full max-w-[420px] object-contain"
                  draggable={false}
                />
              ) : (
                <span className="text-3xl font-bold tracking-tight">{brandName}</span>
              )}
              {loginPage?.tagline ? (
                <>
                  <div
                    className="h-0.5 w-12"
                    style={{
                      background: "var(--gk-auth-panel-accent, currentColor)",
                      opacity: loginPage.panelAccent ? 1 : 0.4,
                    }}
                  />
                  <p className="max-w-xs text-center text-xl leading-snug">{loginPage.tagline}</p>
                </>
              ) : null}
            </>
          )}
        </aside>

        <main
          data-gk-auth="main"
          className="flex min-h-screen flex-col items-center justify-center px-4 py-10 sm:px-8"
        >
          <div className="flex w-full max-w-sm flex-col gap-6">
            {safeHeaderHtml ? (
              <div
                data-gk-auth="custom-header"
                dangerouslySetInnerHTML={{ __html: safeHeaderHtml }}
              />
            ) : (
              <div data-gk-auth="header" className="text-center lg:hidden">
                {mobileLogoSrc ? (
                  <img
                    src={mobileLogoSrc}
                    alt={brandName}
                    className="mx-auto h-auto max-h-20 w-auto max-w-[300px] object-contain"
                    draggable={false}
                  />
                ) : (
                  <TenantBrandSlot
                    tenant={tenant}
                    gateKeyLogoSrc={gateKeyLogoSrc}
                    size="lg"
                    showBadge={false}
                  />
                )}
                {subtitle && !titleOnMobile ? (
                  <p className="mt-3 text-sm text-[var(--gk-muted)]">{subtitle}</p>
                ) : null}
              </div>
            )}

            <div
              data-gk-auth="card"
              className={cn(
                "w-full rounded-xl p-6 sm:p-8 lg:border-0 lg:bg-transparent lg:p-0 lg:shadow-none",
                isGateKeyTheme
                  ? "gk-hud border border-white/12 bg-gk-surface/95 backdrop-blur-md"
                  : "border border-[var(--gk-line)] bg-[var(--gk-auth-card-bg,var(--gk-surface))] shadow-sm",
              )}
            >
              {title ? (
                <div className={cn("mb-6", titleOnMobile ? "" : "hidden lg:block")}>
                  <h1
                    className={cn(
                      "text-3xl font-bold tracking-tight text-[var(--gk-fg-strong)]",
                      isGateKeyTheme ? "gk-title-comment font-mono text-xl" : "",
                    )}
                  >
                    {title}
                  </h1>
                  {subtitle ? (
                    <p className="mt-1.5 text-sm text-[var(--gk-muted)]">{subtitle}</p>
                  ) : null}
                </div>
              ) : null}
              {children}
            </div>

            {safeFooterHtml ? (
              <div
                data-gk-auth="custom-footer"
                className="text-center text-xs text-[var(--gk-muted)]"
                dangerouslySetInnerHTML={{ __html: safeFooterHtml }}
              />
            ) : null}

            {(showGateKeyBadge && isCustomBrand) || showMmloFooter ? (
              <footer
                data-gk-auth="footer"
                className="flex flex-col items-center gap-2 pt-2 text-xs text-[var(--gk-muted)]"
              >
                {showGateKeyBadge && isCustomBrand ? (
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-[var(--gk-line)] bg-[var(--gk-surface)] px-2.5 py-0.5 text-[11px] font-mono text-[var(--gk-muted)]">
                    <GateKeyLogo
                      src={gateKeyLogoSrc}
                      variant="symbol-small"
                      className="h-3.5 w-3.5"
                    />
                    <span>protegido por GateKey</span>
                  </div>
                ) : null}
                {showMmloFooter ? (
                  <div className="flex items-center gap-2 opacity-80">
                    <span className="font-mono tracking-wide">desenvolvido por</span>
                    <MmloLogo src={mmloLogoSrc} className="h-3.5" />
                  </div>
                ) : null}
              </footer>
            ) : null}
          </div>
        </main>
      </div>
    );
  }

  return (
    <div
      data-gk-auth="root"
      data-gk-auth-layout="centered"
      data-gk-auth-theme={theme}
      style={rootStyle}
      className={cn(
        "gk-auth-root relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-[var(--gk-auth-page-bg,var(--gk-bg))] px-4 py-10 text-[var(--gk-fg)]",
        className,
      )}
    >
      {safeCss ? <style data-gk-auth-custom-css="">{safeCss}</style> : null}

      {isGateKeyTheme ? (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_50%_15%,color-mix(in_srgb,var(--gk-brand-color,#b670f8)_16%,transparent),transparent_55%),radial-gradient(circle_at_85%_80%,color-mix(in_srgb,var(--gk-cyan,#22d3ee)_10%,transparent),transparent_45%)]"
        />
      ) : null}

      <div className="relative z-10 flex w-full max-w-md flex-col items-center gap-6">
        {safeHeaderHtml ? (
          <div
            data-gk-auth="custom-header"
            className="w-full"
            dangerouslySetInnerHTML={{ __html: safeHeaderHtml }}
          />
        ) : (
          <div data-gk-auth="header">
            <TenantBrandSlot
              tenant={tenant}
              gateKeyLogoSrc={gateKeyLogoSrc}
              size="lg"
              showBadge={showGateKeyBadge}
            />
          </div>
        )}

        <div
          data-gk-auth="card"
          className={cn(
            "w-full rounded-xl p-6 sm:p-8",
            isGateKeyTheme
              ? "gk-hud border border-white/12 bg-gk-surface/95 shadow-[0_0_32px_color-mix(in_srgb,var(--gk-brand-color,#b670f8)_12%,transparent)] backdrop-blur-md"
              : "border border-[var(--gk-line)] bg-[var(--gk-auth-card-bg,var(--gk-surface))] shadow-sm",
          )}
        >
          {title ? (
            <div className="mb-6">
              <h1
                className={cn(
                  "text-xl font-bold text-[var(--gk-fg-strong)]",
                  isGateKeyTheme ? "gk-title-comment font-mono" : "text-2xl tracking-tight",
                )}
              >
                {title}
              </h1>
              {subtitle ? (
                <p className="mt-1.5 text-sm text-[var(--gk-muted)]">{subtitle}</p>
              ) : null}
            </div>
          ) : null}
          {children}
        </div>

        {safeFooterHtml ? (
          <div
            data-gk-auth="custom-footer"
            className="w-full text-center text-xs text-[var(--gk-muted)]"
            dangerouslySetInnerHTML={{ __html: safeFooterHtml }}
          />
        ) : null}

        {showMmloFooter ? (
          <footer
            data-gk-auth="footer"
            className="flex items-center gap-2 text-xs text-[var(--gk-muted)]/80"
          >
            <span className="font-mono tracking-wide">desenvolvido por</span>
            <MmloLogo src={mmloLogoSrc} className="h-3.5 text-[var(--gk-fg-strong)]/80" />
          </footer>
        ) : null}
      </div>
    </div>
  );
}
