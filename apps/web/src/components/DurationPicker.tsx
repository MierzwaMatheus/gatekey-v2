import { cn } from "@gatekey/ui";
import { TEMPORARY_OPTIONS } from "../lib/temporarySession";

type Value = number | null;

/** Escolha do tempo da sessão. `null` = "Meu computador" (sem prazo). */
export function DurationPicker({
  value,
  onChange,
  allowPermanent = false,
  disabled,
  label = "Por quanto tempo",
}: {
  value: Value;
  onChange: (value: Value) => void;
  allowPermanent?: boolean;
  disabled?: boolean;
  label?: string;
}) {
  const options: { minutes: Value; label: string }[] = [
    ...TEMPORARY_OPTIONS,
    ...(allowPermanent ? [{ minutes: null, label: "Meu computador" }] : []),
  ];
  return (
    <div role="radiogroup" aria-label={label} className="grid grid-cols-4 gap-2">
      {options.map((option) => (
        <button
          key={option.label}
          type="button"
          role="radio"
          aria-checked={value === option.minutes}
          disabled={disabled}
          onClick={() => onChange(option.minutes)}
          className={cn(
            "min-h-10 rounded-md border px-2 text-xs font-medium transition-colors disabled:opacity-50",
            option.minutes === null && "col-span-4",
            value === option.minutes
              ? "border-gk-accent bg-gk-accent/15 text-gk-fg-strong"
              : "border-[var(--gk-line)] text-gk-muted hover:text-gk-fg-strong",
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
