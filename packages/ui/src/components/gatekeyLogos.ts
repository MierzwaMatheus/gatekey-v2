import lockupHorizontalBlack from "../../brand/svg/gatekey-lockup-horizontal-black.svg";
import lockupHorizontalColor from "../../brand/svg/gatekey-lockup-horizontal-color.svg";
import lockupHorizontalDuoDark from "../../brand/svg/gatekey-lockup-horizontal-duo-dark.svg";
import lockupHorizontalDuoInvert from "../../brand/svg/gatekey-lockup-horizontal-duo-invert.svg";
import lockupHorizontalDuoLight from "../../brand/svg/gatekey-lockup-horizontal-duo-light.svg";
import lockupHorizontalDuoLime from "../../brand/svg/gatekey-lockup-horizontal-duo-lime.svg";
import lockupHorizontalLight from "../../brand/svg/gatekey-lockup-horizontal-light.svg";
import lockupHorizontalLime from "../../brand/svg/gatekey-lockup-horizontal-lime.svg";
import lockupHorizontalPurple from "../../brand/svg/gatekey-lockup-horizontal-purple.svg";
import lockupHorizontalWhite from "../../brand/svg/gatekey-lockup-horizontal-white.svg";

import lockupStackedBlack from "../../brand/svg/gatekey-lockup-stacked-black.svg";
import lockupStackedColor from "../../brand/svg/gatekey-lockup-stacked-color.svg";
import lockupStackedDuoDark from "../../brand/svg/gatekey-lockup-stacked-duo-dark.svg";
import lockupStackedDuoInvert from "../../brand/svg/gatekey-lockup-stacked-duo-invert.svg";
import lockupStackedDuoLight from "../../brand/svg/gatekey-lockup-stacked-duo-light.svg";
import lockupStackedDuoLime from "../../brand/svg/gatekey-lockup-stacked-duo-lime.svg";
import lockupStackedLight from "../../brand/svg/gatekey-lockup-stacked-light.svg";
import lockupStackedLime from "../../brand/svg/gatekey-lockup-stacked-lime.svg";
import lockupStackedPurple from "../../brand/svg/gatekey-lockup-stacked-purple.svg";
import lockupStackedWhite from "../../brand/svg/gatekey-lockup-stacked-white.svg";

import symbolBlack from "../../brand/svg/gatekey-symbol-black.svg";
import symbolColor from "../../brand/svg/gatekey-symbol-color.svg";
import symbolDuoDark from "../../brand/svg/gatekey-symbol-duo-dark.svg";
import symbolDuoInvert from "../../brand/svg/gatekey-symbol-duo-invert.svg";
import symbolDuoLight from "../../brand/svg/gatekey-symbol-duo-light.svg";
import symbolDuoLime from "../../brand/svg/gatekey-symbol-duo-lime.svg";
import symbolLight from "../../brand/svg/gatekey-symbol-light.svg";
import symbolLime from "../../brand/svg/gatekey-symbol-lime.svg";
import symbolPurple from "../../brand/svg/gatekey-symbol-purple.svg";
import symbolSmall from "../../brand/svg/gatekey-symbol-small.svg";
import symbolWhite from "../../brand/svg/gatekey-symbol-white.svg";

import wordmarkBlack from "../../brand/svg/gatekey-wordmark-black.svg";
import wordmarkColor from "../../brand/svg/gatekey-wordmark-color.svg";
import wordmarkDuoDark from "../../brand/svg/gatekey-wordmark-duo-dark.svg";
import wordmarkDuoInvert from "../../brand/svg/gatekey-wordmark-duo-invert.svg";
import wordmarkDuoLight from "../../brand/svg/gatekey-wordmark-duo-light.svg";
import wordmarkDuoLime from "../../brand/svg/gatekey-wordmark-duo-lime.svg";
import wordmarkLight from "../../brand/svg/gatekey-wordmark-light.svg";
import wordmarkLime from "../../brand/svg/gatekey-wordmark-lime.svg";
import wordmarkPurple from "../../brand/svg/gatekey-wordmark-purple.svg";
import wordmarkWhite from "../../brand/svg/gatekey-wordmark-white.svg";

export type GateKeyLogoVariant =
  "symbol" | "symbol-small" | "wordmark" | "lockup-horizontal" | "lockup-stacked";

export type GateKeyLogoTone =
  | "color"
  | "duo-dark"
  | "duo-light"
  | "light"
  | "white"
  | "black"
  | "purple"
  | "lime"
  | "duo-lime"
  | "duo-invert";

const GATEKEY_LOGOS: Record<
  Exclude<GateKeyLogoVariant, "symbol-small">,
  Record<GateKeyLogoTone, string>
> = {
  symbol: {
    color: symbolColor,
    "duo-dark": symbolDuoDark,
    "duo-light": symbolDuoLight,
    light: symbolLight,
    white: symbolWhite,
    black: symbolBlack,
    purple: symbolPurple,
    lime: symbolLime,
    "duo-lime": symbolDuoLime,
    "duo-invert": symbolDuoInvert,
  },
  wordmark: {
    color: wordmarkColor,
    "duo-dark": wordmarkDuoDark,
    "duo-light": wordmarkDuoLight,
    light: wordmarkLight,
    white: wordmarkWhite,
    black: wordmarkBlack,
    purple: wordmarkPurple,
    lime: wordmarkLime,
    "duo-lime": wordmarkDuoLime,
    "duo-invert": wordmarkDuoInvert,
  },
  "lockup-horizontal": {
    color: lockupHorizontalColor,
    "duo-dark": lockupHorizontalDuoDark,
    "duo-light": lockupHorizontalDuoLight,
    light: lockupHorizontalLight,
    white: lockupHorizontalWhite,
    black: lockupHorizontalBlack,
    purple: lockupHorizontalPurple,
    lime: lockupHorizontalLime,
    "duo-lime": lockupHorizontalDuoLime,
    "duo-invert": lockupHorizontalDuoInvert,
  },
  "lockup-stacked": {
    color: lockupStackedColor,
    "duo-dark": lockupStackedDuoDark,
    "duo-light": lockupStackedDuoLight,
    light: lockupStackedLight,
    white: lockupStackedWhite,
    black: lockupStackedBlack,
    purple: lockupStackedPurple,
    lime: lockupStackedLime,
    "duo-lime": lockupStackedDuoLime,
    "duo-invert": lockupStackedDuoInvert,
  },
};

export function resolveGateKeyLogoSrc(variant: GateKeyLogoVariant, tone: GateKeyLogoTone): string {
  if (variant === "symbol-small") {
    return symbolSmall;
  }
  return GATEKEY_LOGOS[variant][tone];
}
