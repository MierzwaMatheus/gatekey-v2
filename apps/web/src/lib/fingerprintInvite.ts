// Convite para cadastrar a digital depois de entrar com senha no celular (#31).
const JUST_SIGNED_IN = "gk:password-login";
const DISMISSED = "gk:fingerprint-invite-dismissed";

/** Marca que a pessoa acabou de entrar com senha: o convite só aparece nessa hora. */
export function markPasswordLogin(): void {
  sessionStorage.setItem(JUST_SIGNED_IN, "1");
}

export function clearPasswordLogin(): void {
  sessionStorage.removeItem(JUST_SIGNED_IN);
}

export function dismissFingerprintInvite(userId: string): void {
  localStorage.setItem(`${DISMISSED}:${userId}`, "1");
  clearPasswordLogin();
}

export function isPhone(): boolean {
  return /Android|iPhone|iPad|iPod/.test(navigator.userAgent);
}

export function mayInviteFingerprint(userId: string): boolean {
  return (
    isPhone() &&
    sessionStorage.getItem(JUST_SIGNED_IN) === "1" &&
    localStorage.getItem(`${DISMISSED}:${userId}`) === null
  );
}

/** O aparelho tem digital, rosto ou PIN para guardar uma passkey. */
export async function hasPlatformAuthenticator(): Promise<boolean> {
  try {
    return (
      (await window.PublicKeyCredential?.isUserVerifyingPlatformAuthenticatorAvailable()) ?? false
    );
  } catch {
    return false;
  }
}
