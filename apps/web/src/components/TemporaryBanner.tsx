import { Clock } from "lucide-react";
import { formatUntil } from "../lib/temporarySession";

/** Aviso de sessão temporária (#31), com a hora em que ela termina. */
export function TemporaryBanner({ until }: { until: number }) {
  return (
    <p
      role="status"
      className="mb-4 flex items-center gap-2 rounded border border-gk-cyan/40 bg-gk-cyan/10 px-3 py-2 text-xs text-gk-cyan"
    >
      <Clock className="h-4 w-4 shrink-0" />
      <span>
        Sessão temporária: termina {formatUntil(until)}. Só o seu celular pode dar mais tempo.
      </span>
    </p>
  );
}
