// Digital presa ao aparelho no Android (#31).
//
// O Chrome manda passkeys comuns para o gerenciador de senhas escolhido no sistema (ex.:
// Bitwarden). As "não descobríveis" vão direto ao leitor do aparelho. Em troca, elas só são
// achadas quando o site diz de qual conta são: por isso o e-mail fica guardado neste aparelho.
import type { PasskeyCreationOptionsJSON } from "./webauthn";

const EMAIL = "gk:device-passkey-email";

export const isAndroid = (): boolean => /Android/.test(navigator.userAgent);

export function forThisDevice(options: PasskeyCreationOptionsJSON): PasskeyCreationOptionsJSON {
  if (!isAndroid()) return options;
  return {
    ...options,
    authenticatorSelection: {
      authenticatorAttachment: "platform",
      residentKey: "discouraged",
      requireResidentKey: false,
      userVerification: "required",
    },
  };
}

export function rememberDevicePasskey(email: string): void {
  if (isAndroid()) localStorage.setItem(EMAIL, email);
}

export const devicePasskeyEmail = (): string => localStorage.getItem(EMAIL) ?? "";

export function forgetDevicePasskey(): void {
  localStorage.removeItem(EMAIL);
}
