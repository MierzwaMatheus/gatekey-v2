import { useMutation } from "convex/react";
import { formatAuthError } from "./authErrors";
import { api } from "./convexApi";
import { friendlyError } from "./friendlyErrors";
import { registerPasskeyWithBrowser, type PasskeyCreationOptionsJSON } from "./webauthn";

/** Cadastra a digital deste aparelho. Devolve a mensagem de erro, ou `null` se deu certo. */
export function useRegisterPasskey(): (name?: string) => Promise<string | null> {
  const start = useMutation(api.auth.startPasskeyRegistration);
  const finish = useMutation(api.auth.finishPasskeyRegistration);
  return async (name) => {
    try {
      const started = await start({});
      if (!started.success) return formatAuthError(started.userError);
      const response = await registerPasskeyWithBrowser(
        started.options as PasskeyCreationOptionsJSON,
      );
      const finished = await finish({ response, ...(name ? { name } : {}) });
      return finished.success ? null : formatAuthError(finished.userError);
    } catch (err) {
      // O aparelho já tem uma passkey desta conta: nada a fazer.
      if (err instanceof DOMException && err.name === "InvalidStateError") return null;
      return friendlyError(err, { fallback: "Não foi possível cadastrar a digital." }).message;
    }
  };
}
