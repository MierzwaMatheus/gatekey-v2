import type { CSSProperties, HTMLAttributes } from "react";
import { forwardRef } from "react";
import { cn } from "../lib/utils";

export type HudTone = "purple" | "lime" | "cyan" | "neutral";

const TONE_VARS: Record<HudTone, string> = {
  purple: "var(--gk-brand-color, #b670f8)",
  lime: "var(--gk-lime, #bef264)",
  cyan: "var(--gk-cyan, #22d3ee)",
  neutral: "var(--gk-fg, #e6e6e6)",
};

export interface CardProps extends HTMLAttributes<HTMLDivElement> {
  hud?: boolean;
  tone?: HudTone;
}

export const Card = forwardRef<HTMLDivElement, CardProps>(
  ({ className, hud = true, tone = "purple", style, ...props }, ref) => {
    const toneColor = TONE_VARS[tone];
    const mergedStyle = {
      "--gk-hud-color": toneColor,
      ...style,
    } as CSSProperties;

    return (
      <div
        ref={ref}
        style={mergedStyle}
        className={cn(
          "rounded-xl border border-white/12 bg-gk-surface/90 text-gk-fg transition-shadow duration-200 hover:shadow-[0_0_22px_color-mix(in_srgb,var(--gk-hud-color)_12%,transparent)]",
          hud && "gk-hud",
          className,
        )}
        {...props}
      />
    );
  },
);
Card.displayName = "Card";

export const HudPanel = Card;

export const CardHeader = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn("flex flex-col gap-1.5 p-6 pb-3", className)} {...props} />
  ),
);
CardHeader.displayName = "CardHeader";

export const CardTitle = forwardRef<
  HTMLHeadingElement,
  HTMLAttributes<HTMLHeadingElement> & { comment?: boolean }
>(({ className, comment = false, ...props }, ref) => (
  <h3
    ref={ref}
    className={cn(
      "font-mono text-lg font-bold tracking-tight text-gk-fg-strong",
      comment && "gk-title-comment",
      className,
    )}
    {...props}
  />
));
CardTitle.displayName = "CardTitle";

export const CardDescription = forwardRef<
  HTMLParagraphElement,
  HTMLAttributes<HTMLParagraphElement>
>(({ className, ...props }, ref) => (
  <p ref={ref} className={cn("text-sm text-gk-muted", className)} {...props} />
));
CardDescription.displayName = "CardDescription";

export const CardContent = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn("p-6 pt-2", className)} {...props} />
  ),
);
CardContent.displayName = "CardContent";

export const CardFooter = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  ({ className, ...props }, ref) => (
    <div ref={ref} className={cn("flex items-center gap-3 p-6 pt-0", className)} {...props} />
  ),
);
CardFooter.displayName = "CardFooter";

export interface SectionTitleProps extends HTMLAttributes<HTMLHeadingElement> {
  as?: "h1" | "h2" | "h3";
}

export function SectionTitle({ as: Tag = "h2", className, ...props }: SectionTitleProps) {
  return (
    <Tag
      className={cn(
        "gk-title-comment font-mono text-xl font-bold tracking-tight text-gk-fg-strong",
        className,
      )}
      {...props}
    />
  );
}
