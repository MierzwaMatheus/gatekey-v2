import { Input, Label, loginPageColorWarnings, type AuthLoginPageConfig } from "@gatekey/ui";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";

export interface ClientBrandingInput {
  displayName?: string;
  logoUrl?: string;
  primaryColor?: string;
  senderName?: string;
  senderEmail?: string;
}

export interface ClientLoginPageDraft {
  // Branding do client
  displayName: string;
  logoUrl: string;
  primaryColor: string;
  // Layout & tema
  layout: "" | "centered" | "split";
  theme: "" | "gatekey" | "light" | "dark" | "system";
  pageBg: string;
  cardBg: string;
  accentColor: string;
  buttonFg: string;
  secondaryButtonFg: string;
  secondaryButtonBorder: string;
  panelBg: string;
  panelFg: string;
  panelAccent: string;
  panelLogoUrl: string;
  logoDarkUrl: string;
  // Textos
  title: string;
  subtitle: string;
  tagline: string;
  noticeTitle: string;
  noticeBody: string;
  // Controles (default true, exceto showSignupLink que segue signupMode quando "")
  showPasskey: boolean;
  showResetPassword: boolean;
  showSignupLink: "" | "true" | "false";
  showGateKeyBadge: boolean;
  showMmloFooter: boolean;
  // Modo livre
  customCss: string;
  customPanelHtml: string;
  customHeaderHtml: string;
  customFooterHtml: string;
}

export function emptyLoginPageDraft(): ClientLoginPageDraft {
  return {
    displayName: "",
    logoUrl: "",
    primaryColor: "",
    layout: "",
    theme: "",
    pageBg: "",
    cardBg: "",
    accentColor: "",
    buttonFg: "",
    secondaryButtonFg: "",
    secondaryButtonBorder: "",
    panelBg: "",
    panelFg: "",
    panelAccent: "",
    panelLogoUrl: "",
    logoDarkUrl: "",
    title: "",
    subtitle: "",
    tagline: "",
    noticeTitle: "",
    noticeBody: "",
    showPasskey: true,
    showResetPassword: true,
    showSignupLink: "",
    showGateKeyBadge: true,
    showMmloFooter: true,
    customCss: "",
    customPanelHtml: "",
    customHeaderHtml: "",
    customFooterHtml: "",
  };
}

export function toLoginPageDraft(
  branding?: ClientBrandingInput,
  loginPage?: AuthLoginPageConfig,
): ClientLoginPageDraft {
  return {
    displayName: branding?.displayName ?? "",
    logoUrl: branding?.logoUrl ?? "",
    primaryColor: branding?.primaryColor ?? "",
    layout: loginPage?.layout ?? "",
    theme: loginPage?.theme ?? "",
    pageBg: loginPage?.pageBg ?? "",
    cardBg: loginPage?.cardBg ?? "",
    accentColor: loginPage?.accentColor ?? "",
    buttonFg: loginPage?.buttonFg ?? "",
    secondaryButtonFg: loginPage?.secondaryButtonFg ?? "",
    secondaryButtonBorder: loginPage?.secondaryButtonBorder ?? "",
    panelBg: loginPage?.panelBg ?? "",
    panelFg: loginPage?.panelFg ?? "",
    panelAccent: loginPage?.panelAccent ?? "",
    panelLogoUrl: loginPage?.panelLogoUrl ?? "",
    logoDarkUrl: loginPage?.logoDarkUrl ?? "",
    title: loginPage?.title ?? "",
    subtitle: loginPage?.subtitle ?? "",
    tagline: loginPage?.tagline ?? "",
    noticeTitle: loginPage?.noticeTitle ?? "",
    noticeBody: loginPage?.noticeBody ?? "",
    showPasskey: loginPage?.showPasskey ?? true,
    showResetPassword: loginPage?.showResetPassword ?? true,
    showSignupLink:
      loginPage?.showSignupLink === undefined ? "" : loginPage.showSignupLink ? "true" : "false",
    showGateKeyBadge: loginPage?.showGateKeyBadge ?? true,
    showMmloFooter: loginPage?.showMmloFooter ?? true,
    customCss: loginPage?.customCss ?? "",
    customPanelHtml: loginPage?.customPanelHtml ?? "",
    customHeaderHtml: loginPage?.customHeaderHtml ?? "",
    customFooterHtml: loginPage?.customFooterHtml ?? "",
  };
}

export function buildBrandingPayload(draft: ClientLoginPageDraft): ClientBrandingInput | undefined {
  const out: ClientBrandingInput = {};
  if (draft.displayName.trim()) out.displayName = draft.displayName.trim();
  if (draft.logoUrl.trim()) out.logoUrl = draft.logoUrl.trim();
  if (draft.primaryColor.trim()) out.primaryColor = draft.primaryColor.trim();
  return Object.keys(out).length > 0 ? out : undefined;
}

export function buildLoginPagePayload(
  draft: ClientLoginPageDraft,
  isEditing: boolean,
): AuthLoginPageConfig | null | undefined {
  const out: AuthLoginPageConfig = {};
  if (draft.layout) out.layout = draft.layout;
  if (draft.theme) out.theme = draft.theme;
  if (draft.pageBg.trim()) out.pageBg = draft.pageBg.trim();
  if (draft.cardBg.trim()) out.cardBg = draft.cardBg.trim();
  if (draft.accentColor.trim()) out.accentColor = draft.accentColor.trim();
  if (draft.buttonFg.trim()) out.buttonFg = draft.buttonFg.trim();
  if (draft.secondaryButtonFg.trim()) out.secondaryButtonFg = draft.secondaryButtonFg.trim();
  if (draft.secondaryButtonBorder.trim())
    out.secondaryButtonBorder = draft.secondaryButtonBorder.trim();
  if (draft.panelBg.trim()) out.panelBg = draft.panelBg.trim();
  if (draft.panelFg.trim()) out.panelFg = draft.panelFg.trim();
  if (draft.panelAccent.trim()) out.panelAccent = draft.panelAccent.trim();
  if (draft.panelLogoUrl.trim()) out.panelLogoUrl = draft.panelLogoUrl.trim();
  if (draft.logoDarkUrl.trim()) out.logoDarkUrl = draft.logoDarkUrl.trim();
  if (draft.title.trim()) out.title = draft.title.trim();
  if (draft.subtitle.trim()) out.subtitle = draft.subtitle.trim();
  if (draft.tagline.trim()) out.tagline = draft.tagline.trim();
  if (draft.noticeTitle.trim()) out.noticeTitle = draft.noticeTitle.trim();
  if (draft.noticeBody.trim()) out.noticeBody = draft.noticeBody.trim();
  if (!draft.showPasskey) out.showPasskey = false;
  if (!draft.showResetPassword) out.showResetPassword = false;
  if (draft.showSignupLink === "true") out.showSignupLink = true;
  if (draft.showSignupLink === "false") out.showSignupLink = false;
  if (!draft.showGateKeyBadge) out.showGateKeyBadge = false;
  if (!draft.showMmloFooter) out.showMmloFooter = false;
  if (draft.customCss.trim()) out.customCss = draft.customCss.trim();
  if (draft.customPanelHtml.trim()) out.customPanelHtml = draft.customPanelHtml.trim();
  if (draft.customHeaderHtml.trim()) out.customHeaderHtml = draft.customHeaderHtml.trim();
  if (draft.customFooterHtml.trim()) out.customFooterHtml = draft.customFooterHtml.trim();

  if (Object.keys(out).length === 0) {
    return isEditing ? null : undefined;
  }
  return out;
}

interface ClientLoginPageFieldsProps {
  value: ClientLoginPageDraft;
  onChange: (next: ClientLoginPageDraft) => void;
  defaultOpen?: boolean;
}

export function ClientLoginPageFields({
  value,
  onChange,
  defaultOpen = false,
}: ClientLoginPageFieldsProps) {
  const [open, setOpen] = useState(defaultOpen);
  const warnings = loginPageColorWarnings(
    buildLoginPagePayload(value, false) ?? {},
    value.primaryColor,
  );

  function set<K extends keyof ClientLoginPageDraft>(key: K, nextVal: ClientLoginPageDraft[K]) {
    onChange({ ...value, [key]: nextVal });
  }

  return (
    <div className="rounded-lg border border-white/10 bg-white/[0.02] p-3">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="flex w-full items-center justify-between text-left text-sm font-medium text-gk-fg-strong"
      >
        <span>Branding e página de login personalizada</span>
        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
      </button>

      {open ? (
        <div className="mt-4 grid gap-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1">
              <Label htmlFor="client-brand-name">Nome exibido (marca)</Label>
              <Input
                id="client-brand-name"
                placeholder="Ramirez Oficina"
                value={value.displayName}
                onChange={(e) => set("displayName", e.target.value)}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="client-brand-color">Cor primária</Label>
              <Input
                id="client-brand-color"
                placeholder="#550910"
                value={value.primaryColor}
                onChange={(e) => set("primaryColor", e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1">
              <Label htmlFor="client-brand-logo">URL da logo principal</Label>
              <Input
                id="client-brand-logo"
                placeholder="https://app.com/logo.svg"
                value={value.logoUrl}
                onChange={(e) => set("logoUrl", e.target.value)}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="client-panel-logo">URL da logo do painel lateral</Label>
              <Input
                id="client-panel-logo"
                placeholder="https://app.com/logo-marfim.svg"
                value={value.panelLogoUrl}
                onChange={(e) => set("panelLogoUrl", e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1">
              <Label htmlFor="client-login-layout">Layout</Label>
              <select
                id="client-login-layout"
                value={value.layout}
                onChange={(e) => set("layout", e.target.value as ClientLoginPageDraft["layout"])}
                className="h-10 rounded-md border border-white/15 bg-gk-surface px-3 text-sm text-gk-fg-strong"
              >
                <option value="">Padrão (centralizado)</option>
                <option value="centered">Centralizado (centered)</option>
                <option value="split">Duas colunas (split)</option>
              </select>
            </div>
            <div className="grid gap-1">
              <Label htmlFor="client-login-theme">Tema</Label>
              <select
                id="client-login-theme"
                value={value.theme}
                onChange={(e) => set("theme", e.target.value as ClientLoginPageDraft["theme"])}
                className="h-10 rounded-md border border-white/15 bg-gk-surface px-3 text-sm text-gk-fg-strong"
              >
                <option value="">Padrão GateKey</option>
                <option value="gatekey">GateKey (neon)</option>
                <option value="light">Claro (light)</option>
                <option value="dark">Escuro (dark)</option>
                <option value="system">Sistema (claro/escuro)</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="grid gap-1">
              <Label htmlFor="client-panel-bg">Fundo do painel</Label>
              <Input
                id="client-panel-bg"
                placeholder="#550910"
                value={value.panelBg}
                onChange={(e) => set("panelBg", e.target.value)}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="client-panel-fg">Texto do painel</Label>
              <Input
                id="client-panel-fg"
                placeholder="#f9f1dd"
                value={value.panelFg}
                onChange={(e) => set("panelFg", e.target.value)}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="client-panel-accent">Detalhe do painel</Label>
              <Input
                id="client-panel-accent"
                placeholder="#d2a350"
                value={value.panelAccent}
                onChange={(e) => set("panelAccent", e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div className="grid gap-1">
              <Label htmlFor="client-page-bg">Fundo da página</Label>
              <Input
                id="client-page-bg"
                placeholder="#f7f6f3"
                value={value.pageBg}
                onChange={(e) => set("pageBg", e.target.value)}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="client-card-bg">Fundo do card</Label>
              <Input
                id="client-card-bg"
                placeholder="#ffffff"
                value={value.cardBg}
                onChange={(e) => set("cardBg", e.target.value)}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="client-accent-color">Cor do botão</Label>
              <Input
                id="client-accent-color"
                placeholder="#550910"
                value={value.accentColor}
                onChange={(e) => set("accentColor", e.target.value)}
              />
            </div>
          </div>

          <div className="grid grid-cols-3 items-end gap-2">
            <div className="grid gap-1">
              <Label htmlFor="client-button-fg">Texto do botão</Label>
              <Input
                id="client-button-fg"
                placeholder="Automático"
                value={value.buttonFg}
                onChange={(e) => set("buttonFg", e.target.value)}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="client-secondary-button-fg">Texto dos botões secundários</Label>
              <Input
                id="client-secondary-button-fg"
                placeholder="Automático"
                value={value.secondaryButtonFg}
                onChange={(e) => set("secondaryButtonFg", e.target.value)}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="client-secondary-button-border">Borda dos botões secundários</Label>
              <Input
                id="client-secondary-button-border"
                placeholder="Automático"
                value={value.secondaryButtonBorder}
                onChange={(e) => set("secondaryButtonBorder", e.target.value)}
              />
            </div>
          </div>
          {warnings.length > 0 ? (
            <ul
              role="status"
              className="grid gap-1 rounded-md border border-amber-400/30 bg-amber-400/10 p-2.5 text-xs text-amber-300"
            >
              {warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1">
              <Label htmlFor="client-login-title">Título</Label>
              <Input
                id="client-login-title"
                placeholder="Entrar"
                value={value.title}
                onChange={(e) => set("title", e.target.value)}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="client-login-subtitle">Subtítulo</Label>
              <Input
                id="client-login-subtitle"
                placeholder="Gestão de ordens de serviço"
                value={value.subtitle}
                onChange={(e) => set("subtitle", e.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-1">
            <Label htmlFor="client-login-tagline">Slogan do painel lateral</Label>
            <Input
              id="client-login-tagline"
              placeholder="Mecânica, revisão e restauração..."
              value={value.tagline}
              onChange={(e) => set("tagline", e.target.value)}
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1">
              <Label htmlFor="client-notice-title">Título do aviso inferior</Label>
              <Input
                id="client-notice-title"
                placeholder="Primeiro acesso?"
                value={value.noticeTitle}
                onChange={(e) => set("noticeTitle", e.target.value)}
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="client-notice-body">Texto do aviso inferior</Label>
              <Input
                id="client-notice-body"
                placeholder="Use a senha temporária..."
                value={value.noticeBody}
                onChange={(e) => set("noticeBody", e.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-2 text-xs text-gk-fg">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={value.showPasskey}
                onChange={(e) => set("showPasskey", e.target.checked)}
              />
              Exibir botão de passkey
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={value.showResetPassword}
                onChange={(e) => set("showResetPassword", e.target.checked)}
              />
              Exibir link &quot;Esqueci a senha&quot;
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={value.showGateKeyBadge}
                onChange={(e) => set("showGateKeyBadge", e.target.checked)}
              />
              Exibir selo &quot;protegido por GateKey&quot;
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={value.showMmloFooter}
                onChange={(e) => set("showMmloFooter", e.target.checked)}
              />
              Exibir rodapé &quot;desenvolvido por mmlo&quot;
            </label>
            <div className="grid gap-1 pt-1">
              <Label htmlFor="client-show-signup">Link &quot;Criar conta&quot;</Label>
              <select
                id="client-show-signup"
                value={value.showSignupLink}
                onChange={(e) =>
                  set("showSignupLink", e.target.value as ClientLoginPageDraft["showSignupLink"])
                }
                className="h-9 rounded-md border border-white/15 bg-gk-surface px-2.5 text-xs text-gk-fg-strong"
              >
                <option value="">Automático (oculta quando modo for convite)</option>
                <option value="true">Sempre exibir</option>
                <option value="false">Sempre ocultar</option>
              </select>
            </div>
          </div>

          <div className="grid gap-3 border-t border-white/10 pt-3">
            <p className="text-xs font-medium text-gk-muted">
              Modo livre (CSS e HTML sanitizados — scripts são removidos automaticamente)
            </p>
            <div className="grid gap-1">
              <Label htmlFor="client-custom-css">CSS customizado</Label>
              <textarea
                id="client-custom-css"
                rows={4}
                placeholder='[data-gk-auth="panel"] { background: linear-gradient(...); }'
                value={value.customCss}
                onChange={(e) => set("customCss", e.target.value)}
                className="rounded-md border border-white/15 bg-gk-surface p-2.5 font-mono text-xs text-gk-fg-strong"
              />
            </div>
            <div className="grid gap-1">
              <Label htmlFor="client-custom-panel-html">HTML do painel lateral (modo split)</Label>
              <textarea
                id="client-custom-panel-html"
                rows={3}
                placeholder="<div class='hero'>...</div>"
                value={value.customPanelHtml}
                onChange={(e) => set("customPanelHtml", e.target.value)}
                className="rounded-md border border-white/15 bg-gk-surface p-2.5 font-mono text-xs text-gk-fg-strong"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1">
                <Label htmlFor="client-custom-header-html">HTML do cabeçalho</Label>
                <textarea
                  id="client-custom-header-html"
                  rows={2}
                  value={value.customHeaderHtml}
                  onChange={(e) => set("customHeaderHtml", e.target.value)}
                  className="rounded-md border border-white/15 bg-gk-surface p-2.5 font-mono text-xs text-gk-fg-strong"
                />
              </div>
              <div className="grid gap-1">
                <Label htmlFor="client-custom-footer-html">HTML do rodapé</Label>
                <textarea
                  id="client-custom-footer-html"
                  rows={2}
                  value={value.customFooterHtml}
                  onChange={(e) => set("customFooterHtml", e.target.value)}
                  className="rounded-md border border-white/15 bg-gk-surface p-2.5 font-mono text-xs text-gk-fg-strong"
                />
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
