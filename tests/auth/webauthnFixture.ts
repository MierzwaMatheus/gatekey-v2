/**
 * WebAuthn ES256 virtual authenticator fixture for convex-test.
 *
 * Uses Web Crypto API (available in edge-runtime and Node) to generate real
 * P-256 keypairs, CBOR-encoded attestation objects (`fmt: "none"`), and
 * ASN.1 DER ECDSA-SHA256 assertion signatures verified by `@simplewebauthn/server`
 * inside `@convex-dev/auth`'s `authPasskey` component.
 */

export const TEST_RP_ID = "localhost";
export const TEST_ORIGIN = "http://localhost:5173";

export type TestPasskeyCredential = {
  credentialId: Uint8Array;
  credentialIdB64: string;
  keyPair: CryptoKeyPair;
  cosePublicKey: Uint8Array;
  counter: number;
};

export function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function fromBase64Url(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function encodeCborUint(majorType: number, value: number): Uint8Array {
  const prefix = majorType << 5;
  if (value < 24) {
    return new Uint8Array([prefix | value]);
  }
  if (value < 0x100) {
    return new Uint8Array([prefix | 24, value]);
  }
  if (value < 0x10000) {
    return new Uint8Array([prefix | 25, (value >> 8) & 0xff, value & 0xff]);
  }
  return new Uint8Array([
    prefix | 26,
    (value >>> 24) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 8) & 0xff,
    value & 0xff,
  ]);
}

function encodeCborInt(value: number): Uint8Array {
  if (value >= 0) {
    return encodeCborUint(0, value);
  }
  return encodeCborUint(1, -1 - value);
}

function encodeCborBytes(bytes: Uint8Array): Uint8Array {
  return concatBytes(encodeCborUint(2, bytes.length), bytes);
}

function encodeCborText(text: string): Uint8Array {
  const bytes = new TextEncoder().encode(text);
  return concatBytes(encodeCborUint(3, bytes.length), bytes);
}

function encodeCborMap(entries: [Uint8Array, Uint8Array][]): Uint8Array {
  const parts: Uint8Array[] = [encodeCborUint(5, entries.length)];
  for (const [k, v] of entries) {
    parts.push(k, v);
  }
  return concatBytes(...parts);
}

/**
 * Convert WebCrypto's raw IEEE P1363 ECDSA signature (r || s, 64 bytes)
 * to ASN.1 DER format as required by WebAuthn.
 */
function p1363ToDer(signature: Uint8Array): Uint8Array {
  const encodeInteger = (raw: Uint8Array): Uint8Array => {
    let start = 0;
    while (start < raw.length - 1 && raw[start] === 0) {
      start++;
    }
    const trimmed = raw.slice(start);
    const needsPad = (trimmed[0]! & 0x80) !== 0;
    const content = needsPad
      ? concatBytes(new Uint8Array([0x00]), trimmed)
      : trimmed;
    return concatBytes(new Uint8Array([0x02, content.length]), content);
  };

  const r = encodeInteger(signature.slice(0, 32));
  const s = encodeInteger(signature.slice(32, 64));
  const body = concatBytes(r, s);
  return concatBytes(new Uint8Array([0x30, body.length]), body);
}

async function sha256(data: Uint8Array): Promise<Uint8Array> {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    data as BufferSource,
  );
  return new Uint8Array(buf);
}

export async function generateTestPasskey(): Promise<TestPasskeyCredential> {
  const keyPair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const jwk = await crypto.subtle.exportKey("jwk", keyPair.publicKey);
  if (typeof jwk.x !== "string" || typeof jwk.y !== "string") {
    throw new Error("Expected P-256 JWK with x and y coordinates");
  }
  const x = fromBase64Url(jwk.x);
  const y = fromBase64Url(jwk.y);

  // COSE_Key for ES256 (kty=2 EC2, alg=-7 ES256, crv=1 P-256, x, y)
  const cosePublicKey = encodeCborMap([
    [encodeCborInt(1), encodeCborInt(2)],
    [encodeCborInt(3), encodeCborInt(-7)],
    [encodeCborInt(-1), encodeCborInt(1)],
    [encodeCborInt(-2), encodeCborBytes(x)],
    [encodeCborInt(-3), encodeCborBytes(y)],
  ]);

  const credentialId = crypto.getRandomValues(new Uint8Array(32));
  return {
    credentialId,
    credentialIdB64: toBase64Url(credentialId),
    keyPair,
    cosePublicKey,
    counter: 0,
  };
}

export async function buildRegistrationResponse(args: {
  credential: TestPasskeyCredential;
  challenge: string;
  rpId?: string;
  origin?: string;
  transports?: string[];
}) {
  const rpId = args.rpId ?? TEST_RP_ID;
  const origin = args.origin ?? TEST_ORIGIN;
  const rpIdHash = await sha256(new TextEncoder().encode(rpId));

  // Flags: UP (0x01) | UV (0x04) | BE (0x08) | BS (0x10) | AT (0x40) = 0x5d
  const flags = new Uint8Array([0x5d]);
  const counterBytes = new Uint8Array(4);
  new DataView(counterBytes.buffer).setUint32(
    0,
    args.credential.counter,
    false,
  );
  const aaguid = new Uint8Array(16);
  const credIdLen = new Uint8Array(2);
  new DataView(credIdLen.buffer).setUint16(
    0,
    args.credential.credentialId.length,
    false,
  );

  const authData = concatBytes(
    rpIdHash,
    flags,
    counterBytes,
    aaguid,
    credIdLen,
    args.credential.credentialId,
    args.credential.cosePublicKey,
  );

  const attestationObject = encodeCborMap([
    [encodeCborText("fmt"), encodeCborText("none")],
    [encodeCborText("attStmt"), encodeCborMap([])],
    [encodeCborText("authData"), encodeCborBytes(authData)],
  ]);

  const clientDataJSON = new TextEncoder().encode(
    JSON.stringify({
      type: "webauthn.create",
      challenge: args.challenge,
      origin,
      crossOrigin: false,
    }),
  );

  return {
    id: args.credential.credentialIdB64,
    rawId: args.credential.credentialIdB64,
    response: {
      clientDataJSON: toBase64Url(clientDataJSON),
      attestationObject: toBase64Url(attestationObject),
      transports: args.transports ?? ["internal"],
    },
    clientExtensionResults: {},
    type: "public-key" as const,
  };
}

export async function buildAuthenticationResponse(args: {
  credential: TestPasskeyCredential;
  challenge: string;
  rpId?: string;
  origin?: string;
  userHandle?: string;
}) {
  const rpId = args.rpId ?? TEST_RP_ID;
  const origin = args.origin ?? TEST_ORIGIN;
  args.credential.counter += 1;

  const rpIdHash = await sha256(new TextEncoder().encode(rpId));
  // Flags: UP (0x01) | UV (0x04) | BE (0x08) | BS (0x10) = 0x1d
  const flags = new Uint8Array([0x1d]);
  const counterBytes = new Uint8Array(4);
  new DataView(counterBytes.buffer).setUint32(
    0,
    args.credential.counter,
    false,
  );
  const authenticatorData = concatBytes(rpIdHash, flags, counterBytes);

  const clientDataJSON = new TextEncoder().encode(
    JSON.stringify({
      type: "webauthn.get",
      challenge: args.challenge,
      origin,
      crossOrigin: false,
    }),
  );
  const clientDataHash = await sha256(clientDataJSON);
  const signedPayload = concatBytes(authenticatorData, clientDataHash);

  const rawSig = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      args.credential.keyPair.privateKey,
      signedPayload as BufferSource,
    ),
  );
  const derSig = p1363ToDer(rawSig);

  return {
    id: args.credential.credentialIdB64,
    rawId: args.credential.credentialIdB64,
    response: {
      clientDataJSON: toBase64Url(clientDataJSON),
      authenticatorData: toBase64Url(authenticatorData),
      signature: toBase64Url(derSig),
      ...(args.userHandle !== undefined ? { userHandle: args.userHandle } : {}),
    },
    clientExtensionResults: {},
    type: "public-key" as const,
  };
}
