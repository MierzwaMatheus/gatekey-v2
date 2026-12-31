export const UI_VERSION = "0.0.0";

export { cn } from "./lib/utils";
export { loginPageColorWarnings, type LoginPageColors } from "./lib/contrast";

export { AuthShell, type AuthLoginPageConfig, type AuthShellProps } from "./components/AuthShell";
export { sanitizeCustomCss, sanitizeCustomHtml } from "./lib/sanitizeAuthCustom";
export { Avatar, AvatarFallback, AvatarImage } from "./components/Avatar";
export {
  GateKeyLogo,
  MmloLogo,
  TenantLogo,
  type GateKeyLogoProps,
  type LogoProps,
  type TenantLogoProps,
} from "./components/BrandLogo";
export type { GateKeyLogoTone, GateKeyLogoVariant } from "./components/gatekeyLogos";
export { Button, buttonVariants, type ButtonProps } from "./components/Button";
export {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  HudPanel,
  SectionTitle,
  type CardProps,
  type HudTone,
  type SectionTitleProps,
} from "./components/Card";
export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
  SheetContent,
} from "./components/Dialog";
export { Input, type InputProps } from "./components/Input";
export { Label } from "./components/Label";
export {
  Sidebar,
  type SidebarNavItem,
  type SidebarProps,
  type SidebarUser,
} from "./components/Sidebar";
export {
  TenantBrandSlot,
  hasCustomBrand,
  type TenantBrandSlotProps,
  type TenantBrandingConfig,
} from "./components/TenantBranding";
export {
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from "./components/Toast";
