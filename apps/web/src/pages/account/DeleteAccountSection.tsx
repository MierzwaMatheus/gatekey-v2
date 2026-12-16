import { useAuthActions } from "@convex-dev/auth/react";
import { Button, HudPanel, Input, Label, SectionTitle } from "@gatekey/ui";
import { useAction, useMutation } from "convex/react";
import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";
import { api } from "../../lib/convexApi";
import { friendlyError } from "../../lib/friendlyErrors";

type Step = "closed" | "email" | "code";

/** Zona de perigo (#29): a pessoa exclui a própria conta com o código mandado ao e-mail dela. */
export function DeleteAccountSection() {
  const requestCode = useAction(api.account.deletion.requestCode);
  const confirm = useMutation(api.account.deletion.confirm);
  const { signOut } = useAuthActions();
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>("closed");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSendCode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await requestCode({ email });
      setStep("code");
    } catch (err) {
      setError(friendlyError(err, { fallback: "Não foi possível enviar o código." }).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setBusy(true);
    try {
      const result = await confirm({ code });
      if (result.status === "invalid") {
        setError(
          `Código errado. Restam ${result.attemptsLeft} ${result.attemptsLeft === 1 ? "tentativa" : "tentativas"}.`,
        );
        return;
      }
      if (result.status === "too_many_attempts") {
        setError("Muitos códigos errados. Peça um código novo.");
        setCode("");
        setStep("email");
        return;
      }
      // As sessões já caíram no servidor; o signOut só limpa o navegador.
      await signOut().catch(() => {});
      navigate("/login?conta=excluida", { replace: true });
    } catch (err) {
      setError(friendlyError(err, { fallback: "Não foi possível excluir a conta." }).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <HudPanel className="grid gap-4 border-red-500/40 p-6">
      <div className="grid gap-1">
        <SectionTitle>Zona de perigo</SectionTitle>
        <p className="text-xs text-gk-muted">
          Excluir a conta apaga seu login, e-mails, senha, passkeys, MFA e acessos, e encerra a
          sessão em todos os apps. Os dados que cada app guarda ficam no próprio app. Não tem
          volta.
        </p>
      </div>

      {step === "closed" ? (
        <div>
          <Button type="button" variant="outline" size="sm" onClick={() => setStep("email")}>
            Excluir minha conta
          </Button>
        </div>
      ) : null}

      {step === "email" ? (
        <form onSubmit={handleSendCode} className="grid gap-3">
          <div className="grid gap-1.5">
            <Label htmlFor="delete-account-email">E-mail da conta</Label>
            <Input
              id="delete-account-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy}
            />
          </div>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              Enviar código
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                setStep("closed");
                setError(null);
              }}
            >
              Cancelar
            </Button>
          </div>
        </form>
      ) : null}

      {step === "code" ? (
        <form onSubmit={handleConfirm} className="grid gap-3">
          <p className="text-sm text-gk-muted">
            Mandamos um código para <strong className="text-gk-fg-strong">{email}</strong>. Ele
            vale por 15 minutos.
          </p>
          <div className="grid gap-1.5">
            <Label htmlFor="delete-account-code">Código do e-mail</Label>
            <Input
              id="delete-account-code"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              disabled={busy}
            />
          </div>
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={busy}>
              Excluir conta para sempre
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                setStep("closed");
                setCode("");
                setError(null);
              }}
            >
              Cancelar
            </Button>
          </div>
        </form>
      ) : null}

      {error ? (
        <p
          role="alert"
          className="rounded border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-300"
        >
          {error}
        </p>
      ) : null}
    </HudPanel>
  );
}
