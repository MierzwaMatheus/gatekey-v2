import { useAuthActions } from "@convex-dev/auth/react";
import { Button, Input, Label } from "@gatekey/ui";
import { useAction, useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api } from "../../lib/convexApi";
import { friendlyError } from "../../lib/friendlyErrors";

const EXPIRED = "O pedido venceu. Gere outro código no celular.";

/** Entrar com o celular (#31): digita o código e espera a aprovação. */
export function PhoneSignIn({ onCancel }: { onCancel: () => void }) {
  const claim = useAction(api.phoneLogin.claim);
  const finish = useMutation(api.auth.finishPhoneSignIn);
  const { setSession } = useAuthActions();
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [request, setRequest] = useState<{ browserSecret: string; expiresAt: number } | null>(null);
  const status = useQuery(
    api.phoneLogin.browserStatus,
    request ? { browserSecret: request.browserSecret } : "skip",
  );
  const finishing = useRef(false);
  // Concluir consome o pedido: o status pode virar null antes de a sessão abrir, e isso não é erro.
  const [completing, setCompleting] = useState(false);
  // Pedido encerrado pelo celular ou apagado: volta ao campo do código com o motivo.
  const closed =
    !request || completing
      ? null
      : status === "denied"
        ? "O login foi recusado no celular."
        : status === null
          ? EXPIRED
          : null;
  const shownError = error ?? closed;

  function restart(message: string) {
    finishing.current = false;
    setCompleting(false);
    setRequest(null);
    setCode("");
    setError(message);
  }

  useEffect(() => {
    if (!request || status !== "approved" || finishing.current) return;
    finishing.current = true;
    setCompleting(true);
    finish({ browserSecret: request.browserSecret })
      .then(async (result) => {
        if (result.status === "complete") await setSession(result.tokens);
        else restart(EXPIRED);
      })
      .catch((err: unknown) => restart(friendlyError(err).message));
  }, [request, status, finish, setSession]);

  useEffect(() => {
    if (!request) return;
    const timer = setTimeout(
      () => {
        if (!finishing.current) restart(EXPIRED);
      },
      Math.max(0, request.expiresAt - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [request]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setPending(true);
    try {
      setRequest(await claim({ code }));
    } catch (err) {
      setError(friendlyError(err).message);
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="grid gap-4">
      {request && !closed ? (
        <p role="status" className="text-sm text-gk-fg">
          Código aceito. Agora confirme no celular: ele mostra este aparelho e por quanto tempo
          liberar.
        </p>
      ) : (
        <form onSubmit={(e) => void handleSubmit(e)} className="grid gap-4">
          <p className="text-xs text-gk-muted">
            No celular, abra{" "}
            <strong className="text-gk-fg-strong">{window.location.host}/celular</strong>, toque em
            “Liberar login” e digite aqui o código que aparecer.
          </p>
          <div className="grid gap-1.5">
            <Label htmlFor="phone-code">Código do celular</Label>
            <Input
              id="phone-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              placeholder="0000 0000"
              required
              autoFocus
              maxLength={9}
              value={code}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, "").slice(0, 8);
                setCode(digits.length > 4 ? `${digits.slice(0, 4)} ${digits.slice(4)}` : digits);
              }}
              disabled={pending}
              className="text-center font-mono text-lg tracking-widest"
            />
          </div>
          <Button type="submit" disabled={pending || code.length < 9} className="w-full">
            {pending ? "Conferindo..." : "Continuar"}
          </Button>
        </form>
      )}
      {shownError ? (
        <p
          role="alert"
          className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
        >
          {shownError}
        </p>
      ) : null}
      <Button type="button" variant="ghost" onClick={onCancel} className="w-full">
        Entrar de outro jeito
      </Button>
    </div>
  );
}
