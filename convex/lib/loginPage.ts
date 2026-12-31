import { fail } from "./errors";
import type { LoginPageConfig } from "./validators";

const MAX_TEXT_LEN = 500;
const MAX_NOTICE_BODY_LEN = 1_000;
const MAX_COLOR_LEN = 64;
const MAX_CUSTOM_LEN = 20_000;

const URL_FIELDS = ["logoDarkUrl", "panelLogoUrl", "compactLogoUrl", "compactLogoDarkUrl"] as const;

const COLOR_FIELDS = [
  "pageBg",
  "cardBg",
  "accentColor",
  "buttonFg",
  "secondaryButtonFg",
  "secondaryButtonBorder",
  "panelBg",
  "panelFg",
  "panelAccent",
] as const;

const SHORT_TEXT_FIELDS = ["title", "subtitle", "tagline", "noticeTitle"] as const;

const CUSTOM_FIELDS = [
  "customCss",
  "customPanelHtml",
  "customHeaderHtml",
  "customFooterHtml",
] as const;

function assertSafeAssetUrl(field: string, raw: string) {
  const value = raw.trim();
  if (!value) return;
  if (value.length > 2_048) {
    fail("INVALID_LOGIN_PAGE", `${field} excede o limite de 2048 caracteres.`);
  }
  if (value.startsWith("/") && !value.startsWith("//")) return;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    fail("INVALID_LOGIN_PAGE", `${field} precisa ser uma URL http(s) válida ou caminho relativo.`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    fail("INVALID_LOGIN_PAGE", `${field} só aceita URLs http(s) ou caminhos relativos.`);
  }
}

function assertSafeColor(field: string, raw: string) {
  const value = raw.trim();
  if (!value) return;
  if (value.length > MAX_COLOR_LEN || /[;{}\r\n]/.test(value)) {
    fail("INVALID_LOGIN_PAGE", `${field} contém valor de cor inválido.`);
  }
}

export function assertLoginPageConfig(config: LoginPageConfig) {
  for (const field of URL_FIELDS) {
    const value = config[field];
    if (value !== undefined) assertSafeAssetUrl(field, value);
  }
  for (const field of COLOR_FIELDS) {
    const value = config[field];
    if (value !== undefined) assertSafeColor(field, value);
  }
  for (const field of SHORT_TEXT_FIELDS) {
    const value = config[field];
    if (value !== undefined && value.length > MAX_TEXT_LEN) {
      fail("INVALID_LOGIN_PAGE", `${field} excede o limite de ${MAX_TEXT_LEN} caracteres.`);
    }
  }
  if (config.noticeBody !== undefined && config.noticeBody.length > MAX_NOTICE_BODY_LEN) {
    fail("INVALID_LOGIN_PAGE", `noticeBody excede o limite de ${MAX_NOTICE_BODY_LEN} caracteres.`);
  }
  for (const field of CUSTOM_FIELDS) {
    const value = config[field];
    if (value !== undefined && value.length > MAX_CUSTOM_LEN) {
      fail("INVALID_LOGIN_PAGE", `${field} excede o limite de ${MAX_CUSTOM_LEN} caracteres.`);
    }
  }
}
