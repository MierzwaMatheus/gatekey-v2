// Criptografia pura do chaveiro: sem acesso ao banco, só WebCrypto via `jose`.
// Roda no runtime padrão do Convex (sem "use node"); por usar aleatoriedade e
// operações assíncronas do SubtleCrypto, é chamada apenas a partir de actions.
import {
  base64url,
  decodeProtectedHeader,
  errors,
  exportJWK,
  generateKeyPair,
  importJWK,
  jwtVerify,
  SignJWT,
  type JWK,
  type JWTPayload,
} from "jose";

export const SIGNING_ALG = "RS256" as const;
export type SigningAlg = typeof SIGNING_ALG | "ES256";

export const KEK_ENV = "GATEKEY_KEY_ENCRYPTION_KEY";

export type EncryptedPrivateKey = {
  /** Nonce de 96 bits do AES-GCM, base64url. */
  iv: string;
  /** JWK privado (JSON) cifrado com AES-256-GCM, base64url (inclui a tag). */
  ciphertext: string;
};

export type PublicJwk = {
  kty: string;
  kid: string;
  alg: string;
  use: "sig";
  n?: string;
  e?: string;
  crv?: string;
  x?: string;
  y?: string;
};

export type GeneratedSigningKey = {
  kid: string;
  alg: SigningAlg;
  publicJwk: PublicJwk;
  encryptedPrivateKey: EncryptedPrivateKey;
};

export type SignOptions = {
  payload: Record<string, unknown>;
  issuer: string;
  audience: string | string[];
  subject?: string;
  ttlSeconds: number;
  /** Header `typ`; padrão "JWT" (use "at+jwt" para access tokens, RFC 9068). */
  typ?: string;
};

export type VerifyOptions = {
  issuer: string;
  audience: string | string[];
  clockToleranceSeconds?: number;
};

export type VerifyFailure =
  "malformed" | "unknown_kid" | "bad_signature" | "expired" | "claim_invalid" | "invalid";

export type VerifyResult =
  | { valid: true; kid: string; payload: JWTPayload & Record<string, unknown> }
  | { valid: false; reason: VerifyFailure };

/** Claims que só o chaveiro define: o payload do chamador não as sobrescreve. */
const RESERVED_CLAIMS = ["iss", "sub", "aud", "exp", "iat", "nbf"] as const;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Lê a chave mestra (KEK) da env `GATEKEY_KEY_ENCRYPTION_KEY`: 32 bytes em
 * base64url (ou base64 padrão). Gere com `openssl rand -base64 32`.
 */
export async function loadKeyEncryptionKey(): Promise<CryptoKey> {
  const raw = process.env[KEK_ENV];
  if (!raw) {
    throw new Error(
      `${KEK_ENV} não configurada: defina 32 bytes aleatórios em base64 (openssl rand -base64 32).`,
    );
  }
  let bytes: Uint8Array;
  try {
    bytes = base64url.decode(raw.trim().replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""));
  } catch {
    throw new Error(`${KEK_ENV} inválida: não é base64.`);
  }
  if (bytes.length !== 32) {
    throw new Error(`${KEK_ENV} inválida: precisa ter 32 bytes (AES-256), tem ${bytes.length}.`);
  }
  return await crypto.subtle.importKey(
    "raw",
    bytes as Uint8Array<ArrayBuffer>,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"],
  );
}

async function encryptPrivateJwk(kid: string, privateJwk: JWK): Promise<EncryptedPrivateKey> {
  const kek = await loadKeyEncryptionKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv, additionalData: encoder.encode(kid) },
    kek,
    encoder.encode(JSON.stringify(privateJwk)),
  );
  return {
    iv: base64url.encode(iv),
    ciphertext: base64url.encode(new Uint8Array(ciphertext)),
  };
}

/** Decifra o JWK privado. O `kid` é o AAD: cifra de outra chave não abre. */
export async function decryptPrivateKey(kid: string, encrypted: EncryptedPrivateKey): Promise<JWK> {
  const kek = await loadKeyEncryptionKey();
  const plaintext = await crypto.subtle.decrypt(
    {
      name: "AES-GCM",
      iv: base64url.decode(encrypted.iv) as Uint8Array<ArrayBuffer>,
      additionalData: encoder.encode(kid),
    },
    kek,
    base64url.decode(encrypted.ciphertext) as Uint8Array<ArrayBuffer>,
  );
  return JSON.parse(decoder.decode(plaintext)) as JWK;
}

function newKid(): string {
  return base64url.encode(crypto.getRandomValues(new Uint8Array(16)));
}

/** Gera um par novo; a parte privada sai daqui já cifrada. */
export async function generateSigningKey(
  alg: SigningAlg = SIGNING_ALG,
): Promise<GeneratedSigningKey> {
  const { privateKey, publicKey } = await generateKeyPair(alg, {
    extractable: true,
    ...(alg === "RS256" ? { modulusLength: 2048 } : {}),
  });
  const kid = newKid();
  const exportedPublic = await exportJWK(publicKey);
  const publicJwk: PublicJwk = {
    kty: exportedPublic.kty!,
    kid,
    alg,
    use: "sig",
    ...(exportedPublic.n ? { n: exportedPublic.n } : {}),
    ...(exportedPublic.e ? { e: exportedPublic.e } : {}),
    ...(exportedPublic.crv ? { crv: exportedPublic.crv } : {}),
    ...(exportedPublic.x ? { x: exportedPublic.x } : {}),
    ...(exportedPublic.y ? { y: exportedPublic.y } : {}),
  };
  const encryptedPrivateKey = await encryptPrivateJwk(kid, await exportJWK(privateKey));
  return { kid, alg, publicJwk, encryptedPrivateKey };
}

export async function signWithPrivateKey(
  privateJwk: JWK,
  kid: string,
  alg: SigningAlg,
  options: SignOptions,
): Promise<string> {
  const key = await importJWK(privateJwk, alg);
  const claims: Record<string, unknown> = { ...options.payload };
  for (const claim of RESERVED_CLAIMS) delete claims[claim];

  const now = Math.floor(Date.now() / 1000);
  const jwt = new SignJWT(claims)
    .setProtectedHeader({ alg, kid, typ: options.typ ?? "JWT" })
    .setIssuer(options.issuer)
    .setAudience(options.audience)
    .setIssuedAt(now)
    .setExpirationTime(now + options.ttlSeconds);
  if (options.subject !== undefined) jwt.setSubject(options.subject);
  return await jwt.sign(key);
}

/**
 * Verifica um JWT escolhendo a chave pelo `kid` do header entre as chaves
 * públicas recebidas. Só aceita o algoritmo declarado na própria chave.
 */
export async function verifyWithPublicKeys(
  token: string,
  publicKeys: PublicJwk[],
  options: VerifyOptions,
): Promise<VerifyResult> {
  let kid: string | undefined;
  try {
    kid = decodeProtectedHeader(token).kid;
  } catch {
    return { valid: false, reason: "malformed" };
  }
  const jwk = kid ? publicKeys.find((k) => k.kid === kid) : undefined;
  if (!kid || !jwk) return { valid: false, reason: "unknown_kid" };

  try {
    const key = await importJWK(jwk as JWK, jwk.alg);
    const { payload } = await jwtVerify(token, key, {
      issuer: options.issuer,
      audience: options.audience,
      algorithms: [jwk.alg],
      clockTolerance: options.clockToleranceSeconds ?? 0,
    });
    return {
      valid: true,
      kid,
      payload: payload as JWTPayload & Record<string, unknown>,
    };
  } catch (error) {
    return { valid: false, reason: classify(error) };
  }
}

function classify(error: unknown): VerifyFailure {
  if (error instanceof errors.JWTExpired) return "expired";
  if (error instanceof errors.JWTClaimValidationFailed) return "claim_invalid";
  if (error instanceof errors.JWSSignatureVerificationFailed) return "bad_signature";
  if (
    error instanceof errors.JWSInvalid ||
    error instanceof errors.JWTInvalid ||
    error instanceof errors.JOSEAlgNotAllowed
  )
    return "malformed";
  return "invalid";
}
