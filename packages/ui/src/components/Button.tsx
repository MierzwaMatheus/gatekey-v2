import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ButtonHTMLAttributes } from "react";
import { forwardRef } from "react";
import { cn } from "../lib/utils";

export const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md font-sans text-sm font-semibold transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--gk-brand-color,#b670f8)] focus-visible:ring-offset-2 focus-visible:ring-offset-gk-bg disabled:pointer-events-none disabled:opacity-50 cursor-pointer",
  {
    variants: {
      variant: {
        primary:
          "bg-[var(--gk-brand-color,#b670f8)] text-[color:var(--gk-auth-btn-fg,#0a0a0a)] hover:brightness-110 hover:shadow-[0_0_16px_color-mix(in_srgb,var(--gk-brand-color,#b670f8)_45%,transparent)]",
        secondary:
          "border border-white/15 bg-gk-subtle text-gk-fg-strong hover:border-[var(--gk-accent-2,#22d3ee)] hover:text-[var(--gk-accent-2,#22d3ee)]",
        outline:
          "border border-[color:var(--gk-auth-btn2-border,color-mix(in_srgb,var(--gk-brand-color,#b670f8)_45%,transparent))] bg-transparent text-[color:var(--gk-auth-btn2-fg,var(--color-gk-fg-strong))] hover:bg-[color-mix(in_srgb,var(--gk-brand-color,#b670f8)_12%,transparent)]",
        ghost: "text-gk-muted hover:bg-white/5 hover:text-gk-fg-strong",
        destructive:
          "bg-gk-danger text-white hover:brightness-110 hover:shadow-[0_0_14px_color-mix(in_srgb,#ef4444_45%,transparent)]",
        link: "text-[var(--gk-brand-color,#b670f8)] underline-offset-4 hover:underline",
      },
      size: {
        sm: "h-8 px-3 text-xs",
        md: "h-10 px-4 text-sm",
        lg: "h-11 px-6 text-base",
        icon: "h-10 w-10",
      },
    },
    defaultVariants: {
      variant: "primary",
      size: "md",
    },
  },
);

export interface ButtonProps
  extends ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp ref={ref} className={cn(buttonVariants({ variant, size, className }))} {...props} />
    );
  },
);
Button.displayName = "Button";
