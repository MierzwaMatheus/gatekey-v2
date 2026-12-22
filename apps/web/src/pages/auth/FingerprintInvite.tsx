import { Button } from "@gatekey/ui";
import { Fingerprint } from "lucide-react";
import { useState } from "react";
import { useRegisterPasskey } from "../../lib/useRegisterPasskey";

/** Convite para entrar com a digital da próxima vez (#31). */
export function FingerprintInvite({ onDone }: { onDone: () => void }) {
  const register = useRegisterPasskey();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleRegister() {
    setError(null);
    setPending(true);
    const message = await register("Celular");
    setPending(false);
    if (message) setError(message);
    else onDone();
  }

  return (
    <div className="grid gap-4">
      <p className="text-sm text-gk-fg">
        Da próxima vez, entre só com a digital ou o rosto. Você também poderá liberar o login em
        outros computadores por este celular.
      </p>
      {error ? (
        <p
          role="alert"
          className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
        >
          {error}
        </p>
      ) : null}
      <Button
        type="button"
        disabled={pending}
        onClick={() => void handleRegister()}
        className="w-full gap-2"
      >
        <Fingerprint className="h-4 w-4" />
        {pending ? "Aguardando a digital..." : "Cadastrar a digital"}
      </Button>
      <Button type="button" variant="ghost" disabled={pending} onClick={onDone} className="w-full">
        Agora não
      </Button>
    </div>
  );
}
