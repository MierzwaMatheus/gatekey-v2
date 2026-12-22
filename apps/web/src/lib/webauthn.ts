export type PasskeyCreationOptionsJSON = {
  rp: { id: string; name: string };
  user: { id: string; name: string; displayName: string };
  challenge: string;
  pubKeyCredParams: Array<{ alg: number; type: "public-key" }>;
  timeout: number;
  excludeCredentials: Array<{ id: string; type: "public-key"; transports?: string[] }>;
  authenticatorSelection: {
    authenticatorAttachment?: "platform";
    residentKey: "required" | "discouraged";
    requireResidentKey: boolean;
    userVerification: "required";
  };
  attestation: "none";
  extensions: Record<string, never>;
};

export type PasskeyRegistrationResponseJSON = {
  id: string;
  rawId: string;
  response: {
    clientDataJSON: string;
    attestationObject: string;
    transports?: string[];
  };
  clientExtensionResults: Record<string, never>;
  type: "public-key";
};

export function base64UrlToBuffer(value: string): ArrayBuffer {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export function bufferToBase64Url(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export async function registerPasskeyWithBrowser(
  options: PasskeyCreationOptionsJSON,
): Promise<PasskeyRegistrationResponseJSON> {
  if (typeof navigator === "undefined" || !navigator.credentials?.create) {
    throw new Error("Este navegador não suporta cadastro de passkeys (WebAuthn).");
  }

  const publicKey: PublicKeyCredentialCreationOptions = {
    rp: options.rp,
    user: {
      id: base64UrlToBuffer(options.user.id),
      name: options.user.name,
      displayName: options.user.displayName,
    },
    challenge: base64UrlToBuffer(options.challenge),
    pubKeyCredParams: options.pubKeyCredParams.map((p) => ({
      alg: p.alg,
      type: p.type,
    })),
    timeout: options.timeout,
    excludeCredentials: options.excludeCredentials.map((cred) => ({
      id: base64UrlToBuffer(cred.id),
      type: cred.type,
      ...(cred.transports ? { transports: cred.transports as AuthenticatorTransport[] } : {}),
    })),
    authenticatorSelection: options.authenticatorSelection,
    attestation: options.attestation,
  };

  const credential = (await navigator.credentials.create({
    publicKey,
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error("Cadastro de passkey cancelado.");
  }

  const attestationResponse = credential.response as AuthenticatorAttestationResponse & {
    getTransports?: () => string[];
  };
  const transports =
    typeof attestationResponse.getTransports === "function"
      ? attestationResponse.getTransports()
      : undefined;

  return {
    id: credential.id,
    rawId: bufferToBase64Url(credential.rawId),
    type: "public-key",
    response: {
      clientDataJSON: bufferToBase64Url(attestationResponse.clientDataJSON),
      attestationObject: bufferToBase64Url(attestationResponse.attestationObject),
      ...(transports && transports.length > 0 ? { transports } : {}),
    },
    clientExtensionResults: {},
  };
}

export type PasskeyRequestOptionsJSON = {
  challenge: string;
  timeout?: number;
  rpId?: string;
  allowCredentials?: Array<{ id: string; type: "public-key"; transports?: string[] }>;
  userVerification?: "required" | "preferred" | "discouraged";
};

export type PasskeyAuthenticationResponseJSON = {
  id: string;
  rawId: string;
  response: {
    clientDataJSON: string;
    authenticatorData: string;
    signature: string;
    userHandle?: string;
  };
  clientExtensionResults: Record<string, never>;
  type: "public-key";
};

export async function authenticatePasskeyWithBrowser(
  options: PasskeyRequestOptionsJSON,
): Promise<PasskeyAuthenticationResponseJSON> {
  if (typeof navigator === "undefined" || !navigator.credentials?.get) {
    throw new Error("Este navegador não suporta login com passkeys (WebAuthn).");
  }

  const publicKey: PublicKeyCredentialRequestOptions = {
    challenge: base64UrlToBuffer(options.challenge),
    ...(options.timeout !== undefined ? { timeout: options.timeout } : {}),
    ...(options.rpId !== undefined ? { rpId: options.rpId } : {}),
    ...(options.allowCredentials
      ? {
          allowCredentials: options.allowCredentials.map((cred) => ({
            id: base64UrlToBuffer(cred.id),
            type: cred.type,
            ...(cred.transports ? { transports: cred.transports as AuthenticatorTransport[] } : {}),
          })),
        }
      : {}),
    ...(options.userVerification !== undefined
      ? { userVerification: options.userVerification }
      : {}),
  };

  const credential = (await navigator.credentials.get({
    publicKey,
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error("Autenticação com passkey cancelada.");
  }

  const assertionResponse = credential.response as AuthenticatorAssertionResponse;

  return {
    id: credential.id,
    rawId: bufferToBase64Url(credential.rawId),
    type: "public-key",
    response: {
      clientDataJSON: bufferToBase64Url(assertionResponse.clientDataJSON),
      authenticatorData: bufferToBase64Url(assertionResponse.authenticatorData),
      signature: bufferToBase64Url(assertionResponse.signature),
      ...(assertionResponse.userHandle
        ? { userHandle: bufferToBase64Url(assertionResponse.userHandle) }
        : {}),
    },
    clientExtensionResults: {},
  };
}
