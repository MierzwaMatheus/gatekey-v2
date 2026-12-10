import type { InputHTMLAttributes } from "react";
import { forwardRef } from "react";
import { cn } from "../lib/utils";

export type InputProps = InputHTMLAttributes<HTMLInputElement>;

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, type = "text", ...props }, ref) => {
    return (
      <input
        ref={ref}
        type={type}
        className={cn(
          "flex h-10 w-full rounded-md border border-white/15 bg-gk-surface px-3 py-2 font-sans text-sm text-gk-fg-strong placeholder:text-gk-muted/70 transition-colors focus-visible:border-[var(--gk-brand-color,#b670f8)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color-mix(in_srgb,var(--gk-brand-color,#b670f8)_35%,transparent)] disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
        {...props}
      />
    );
  },
);
Input.displayName = "Input";
